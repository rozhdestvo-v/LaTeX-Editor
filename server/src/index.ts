import { updates } from './updates.js'
import { version } from './release.js'
import express, { type ErrorRequestHandler } from 'express'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { pipeline } from 'node:stream/promises'
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { check, create, HttpError, listProjects, listTemplates, project, resolveEntry, root, saveTemplate, tree, unused, update } from './projects.js'
import { clear, compile, forwardSearch, idle, inverseSearch, log, pdf, rawLog } from './compile.js'
import { importProject, downloadArchive } from './archive.js'
import { history, moveHistory, removeHistory, restore, snapshot } from './history.js'

const app = express()
app.disable('x-powered-by')
app.use('/api', (req, res, next) => {
  const origin = req.get('origin')
  if ((origin && origin !== req.protocol + '://' + req.get('host')) || req.get('sec-fetch-site') === 'cross-site') {
    throw new HttpError(403, 'Запрос с другого сайта запрещён')
  }
  res.set({'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'})
  next()
})

app.use('/api/update', updates)
const route = '/api/projects/:id'
app.put(route + '/file', async (req, res) => {
  const target = () => resolveEntry(folder(req.params.id), req.query.path)
  target()
  const encoding = req.get('content-encoding')?.toLowerCase() || 'identity'
  const decoder = encoding === 'gzip' ? createGunzip() : encoding === 'deflate' ? createInflate() :
    encoding === 'br' ? createBrotliDecompress() : undefined
  if (!decoder && encoding !== 'identity') throw new HttpError(415, 'Неизвестная кодировка файла')
  // Keep the staging file on the same volume, outside projects that may move during upload.
  const temp = path.join(root, '.' + randomUUID())
  try {
    const output = fs.createWriteStream(temp, {flags: 'wx'})
    if (decoder) await pipeline(req, decoder, output)
    else await pipeline(req, output)
    const file = target()
    fs.mkdirSync(path.dirname(file), {recursive: true})
    snapshot(file, temp)
    fs.renameSync(temp, file)
  } finally {
    fs.rmSync(temp, {force: true})
  }
  res.sendStatus(204)
})

app.get('/api/templates', (_req, res) => res.json(listTemplates()))
app.post('/api/templates', express.json({limit:'4mb'}), (req,res) => res.status(201).json(saveTemplate(req.body)))
app.put('/api/templates/:id', express.json({limit:'4mb'}), (req,res) => res.json(saveTemplate(req.body, req.params.id)))
app.post('/api/projects/import', async (req, res) => {
  check(typeof req.query.name === 'string')
  res.status(201).json(await importProject(req.query.name, req))
})
app.get(route + '/archive', (req, res) => downloadArchive(project(req.params.id), res))
app.use(express.json())
app.get('/api/projects', (_req, res) => res.json(listProjects()))
app.post('/api/projects', (req, res) => res.status(201).json(create(req.body?.name, req.body?.template)))
app.patch(route, (req, res) => {
  const p = project(req.params.id)
  idle(p.id)
  const next = update(p, req.body)
  if (next.id !== p.id) clear(p.id)
  res.json(next)
})
app.delete(route, (req, res) => {
  const p = project(req.params.id)
  idle(p.id)
  fs.rmSync(path.join(root, p.name), {recursive: true})
  clear(p.id)
  res.sendStatus(204)
})

function folder(id: string | string[]) {
  return path.join(root, project(id).name)
}

app.get(route + '/tree', (req, res) => res.json(tree(folder(req.params.id))))
app.get(route + '/history', (req, res) => {
  res.json(history(resolveEntry(folder(req.params.id), req.query.path), req.query.version))
})
app.post(route + '/history', (req, res) => {
  res.json(restore(resolveEntry(folder(req.params.id), req.query.path), req.body?.version, req.body?.token))
})
app.get(route + '/file', (req, res) => {
  const file = resolveEntry(folder(req.params.id), req.query.path)
  check(fs.statSync(file).isFile())
  res.set('Content-Security-Policy', "default-src 'none'; sandbox")
  res.type('application/octet-stream').sendFile(file)
})
app.post(route + '/folder', (req, res) => {
  const target = resolveEntry(folder(req.params.id), req.body?.path)
  unused(target)
  fs.mkdirSync(target, {recursive: true})
  res.sendStatus(201)
})
app.patch(route + '/entry', (req, res) => {
  const p = project(req.params.id)
  const base = path.join(root, p.name)
  const source = resolveEntry(base, req.body?.path)
  const dest = resolveEntry(base, req.body?.newPath)
  unused(dest)
  const {path: old, newPath} = req.body
  const affectsMain = p.mainFile === old || p.mainFile.startsWith(old + '/')
  const isFile = fs.statSync(source).isFile()
  fs.renameSync(source, dest)
  if (isFile) {
    try { moveHistory(source, dest) }
    catch (error) { fs.renameSync(dest, source); throw error }
  }
  if (affectsMain) {
    try { update(p, {mainFile: newPath + p.mainFile.slice(old.length)}) }
    catch (error) {
      fs.renameSync(dest, source)
      if (isFile) moveHistory(dest, source)
      throw error
    }
  }
  res.sendStatus(204)
})
app.delete(route + '/entry', (req, res) => {
  const file = resolveEntry(folder(req.params.id), req.query.path)
  if (fs.statSync(file).isFile()) removeHistory(file)
  fs.rmSync(file, {recursive: true})
  res.sendStatus(204)
})
app.post(route + '/compile', async (req, res) => res.json(await compile(project(req.params.id), req.query.force === '1')))
app.get(route + '/log', (req, res) => res.json(log(project(req.params.id).id)))
app.get(route + '/log/raw', (req, res) => {
  res.type('text/plain').sendFile(rawLog(project(req.params.id).id))
})
app.get(route + '/pdf', (req, res) => {
  const p = project(req.params.id)
  res.type('pdf').sendFile(pdf(p.id))
})
app.get(route + '/synctex/view', async (req, res) => {
  const {path: file, line, column = '1'} = req.query
  const position = (value: unknown) => typeof value === 'string' && /^[1-9]\d{0,7}$/.test(value)
  check(typeof file === 'string' && position(line) && position(column), 'Некорректная позиция в исходном файле')
  const location = await forwardSearch(project(req.params.id), file, Number(line), Number(column))
  if (!location) throw new HttpError(404, 'Не удалось найти позицию в PDF')
  res.json(location)
})
app.get(route + '/synctex', async (req, res) => {
  const {page, x, y} = req.query
  const coordinate = (value: unknown) => typeof value === 'string' && value.trim() !== '' &&
    Number(value) >= 0 && Number(value) <= 1_000_000
  check(coordinate(page) && Number.isInteger(Number(page)) && Number(page) > 0 &&
    coordinate(x) && coordinate(y), 'Некорректная страница или координаты')
  const location = await inverseSearch(project(req.params.id), Number(page), Number(x), Number(y))
  if (!location) throw new HttpError(404, 'Не удалось найти исходную строку в SyncTeX')
  res.json(location)
})
app.use('/api', (_req, res) => res.status(404).json({error: 'Маршрут не найден'}))
app.use(express.static(process.env.STATIC_DIR || fileURLToPath(new URL('../../client/dist', import.meta.url))))

const onError: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) return next(error)
  if (error instanceof HttpError) return res.status(error.status).json({error: error.message})
  const status = error.status || ({ENOENT: 404, EEXIST: 409, ENOTDIR: 400, EISDIR: 400, EINVAL: 400, ENAMETOOLONG: 400} as Record<string,number>)[error.code] || 500
  if (status === 500) console.error(error)
  res.status(status).json({error: status === 404 ? 'Файл не найден' : status === 413 ? 'Файл слишком большой' : 'Не удалось выполнить операцию'})
}
app.use(onError)
export default app

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 3000
  const server = app.listen(port, process.env.HOST || '127.0.0.1', () => console.log('LaTeX Editor, порт ' + port))
  server.requestTimeout = 0
  if (process.send) {
    server.on('listening', () => process.send!({ready:version}))
    process.on('message', message => {
      if (message === 'shutdown') server.close(() => process.exit(0))
    })
  }
}
