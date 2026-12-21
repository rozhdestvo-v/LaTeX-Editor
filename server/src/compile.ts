import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { createInterface } from 'node:readline'
import os from 'node:os'
import path from 'node:path'
import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { engineArgs, HttpError, root, tree, resolveEntry, type Project } from './projects.js'
import { detectEngine } from './engine.js'

type Diagnostic = {severity: 'error'|'warning', message: string, file?: string, line?: number}
type Result = {engine: Project['engine'], success: boolean, cacheHit: boolean, diagnostics: Diagnostic[], log: string, logAvailable: boolean, logTruncated: boolean, pdfAvailable: boolean, durationMs: number, builds: number, hits: number}

function parser(main: string) {
  const result: Diagnostic[] = []
  const seen = new Set<string>()
  const contexts = [main]
  let warnings = 0
  function add(raw: string) {
    const line = raw.trim().replace(/^\[\d+\].*?>\s+(?=(?:WARN|ERROR) - )/, '')
    // TeX encloses each loaded file in parentheses, including nested inputs.
    for (const token of line.matchAll(/\((?:"?(?:\.\/)?([^/()"\s][^()"]*?\.tex)\b)?|\)/g)) {
      if (token[0] === ')') {
        if (contexts.length > 1) contexts.pop()
      } else {
        contexts.push(token[1] || contexts.at(-1)!)
      }
    }
    const location = line.match(/^(?:\.\/)?(.+?\.(?:tex|sty|cls|bib|bbl|aux)):(\d+):\s*(.+)$/i)
    const missing = line.startsWith('Missing character:')
    const warning = missing || /(?:LaTeX|Package .+?|Class .+?|Font|pdfTeX) Warning:|^(?:Under|Over)full \\[hv]box|^(?:WARN -|Warning--)/i.test(line)
    let item: Diagnostic
    if (location) {
      item = {severity: warning ? 'warning' : 'error', file: location[1], line: Number(location[2]), message: location[3]}
    } else if (line.startsWith('! ') || line.startsWith('ERROR -') || warning) {
      const match = line.match(/(?:lines?|input line) (\d+)/)
      item = {severity: warning ? 'warning' : 'error', file: contexts.at(-1), line: match ? Number(match[1]) : undefined, message: line.replace(/^! /, '')}
    } else {
      const number = line.match(/^l\.(\d+)/)
      const last = result.at(-1)
      if (number && last?.severity === 'error' && !last.line) last.line = Number(number[1])
      return
    }
    // Reserve room for errors reported after a flood of warnings.
    if (result.length >= 500 || (warning && warnings >= 450)) return
    // Keep one example per font even when every glyph on a page is missing.
    const key = missing ? 'font:' + (line.split(' in font ')[1] || '') : JSON.stringify(item)
    if (seen.has(key)) return
    result.push(item)
    if (warning) warnings++
    seen.add(key)
  }
  return {result, add}
}

export function diagnostics(log: string, main: string) {
  const {result, add} = parser(main)
  for (const line of log.split(/\r?\n/)) add(line)
  return result
}

async function parseFiles(files: string[], main: string) {
  const {result, add} = parser(main)
  for (const file of files) {
    const input = fs.createReadStream(file)
    try {
      for await (const line of createInterface({input, crlfDelay: Infinity})) add(line)
    } finally {
      input.destroy()
    }
  }
  return result
}

function preview(file: string) {
  const size = fs.statSync(file).size
  const start = Math.max(0, size - 256 * 1024)
  const data = Buffer.alloc(size - start)
  const fd = fs.openSync(file, 'r')
  try {
    const count = fs.readSync(fd, data, 0, data.length, start)
    let offset = 0
    while (start && (data[offset] & 0xc0) === 0x80) offset++
    return {log: data.toString('utf8', offset, count), logTruncated: start > 0}
  } finally {
    fs.closeSync(fd)
  }
}

const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'editor-'))
process.on('exit', () => fs.rmSync(cache, {recursive: true, force: true}))
const logs = new Map<string, Result>()
type Build = {temp: string, out: string, engine: Project['engine'], mainFile: string, inputs: Map<string, string>}
const builds = new Map<string, Build>()
function discard(id: string) {
  const build = builds.get(id)
  builds.delete(id)
  if (build) fs.rmSync(build.temp, {recursive: true, force: true})
}
const running = new Set<string>()
const snapshots = new Map<string, {temp: string, sources: Set<string>}>()
const syncFile = (id: string) => path.join(cache, id + '.synctex.gz')
export const pdf = (id: string) => path.join(cache, id + '.pdf')
export const rawLog = (id: string) => path.join(cache, id + '.log')
export const log = (id: string) => logs.get(id) || {success: false, diagnostics: [], log: '', logAvailable: false, logTruncated: false, pdfAvailable: false}
export function idle(id: string) {
  if (running.has(id)) throw new HttpError(409, 'Сборка уже выполняется')
}
export function clear(id: string) {
  discard(id)
  logs.delete(id)
  snapshots.delete(id)
  fs.rmSync(syncFile(id), {force: true})
  fs.rmSync(rawLog(id), {force: true})
  fs.rmSync(pdf(id), {force: true})
}

async function digest(file: string) {
  const hash = createHash('sha256')
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

async function inputsOf(base: string) {
  const inputs = new Map<string, string>()
  async function visit(entries: ReturnType<typeof tree>) {
    for (const entry of entries) {
      if (entry.children) {
        inputs.set(entry.path, '')
        await visit(entry.children)
      } else {
        inputs.set(entry.path, await digest(resolveEntry(base, entry.path)))
      }
    }
  }
  await visit(tree(base))
  return inputs
}

// Retain only regular latexmk artifacts. TeX can create files that shadow inputs.
function cleanGenerated(build: Build, dir = build.temp, kind: 'source' | 'output' | 'fonts' = 'source') {
  const job = path.parse(build.mainFile).name
  for (const name of fs.readdirSync(dir)) {
    const file = path.join(dir, name)
    const stat = fs.lstatSync(file)
    const regular = stat.isFile() && stat.nlink === 1
    if (kind === 'fonts') {
      if (regular) continue
      if (stat.isDirectory()) {
        cleanGenerated(build, file, kind)
        continue
      }
    } else if (kind === 'output') {
      const relative = sourcePath(build.out, file)
      if (stat.isDirectory() && build.inputs.get(relative) === '') {
        cleanGenerated(build, file, kind)
        continue
      }
      if (regular && relative.endsWith('.aux') && build.inputs.has(relative.slice(0, -4) + '.tex')) continue
      if (regular && relative.startsWith(job + '.') && /^(aux|log|fls|fdb_latexmk|bbl|bcf|blg|run\.xml|idx|ind|ilg|toc|lof|lot|out|nav|snm|vrb)$/.test(relative.slice(job.length + 1))) continue
    } else {
      if (stat.isDirectory() && (file === build.out || file === path.join(build.temp, '.tex-cache'))) {
        cleanGenerated(build, file, file === build.out ? 'output' : 'fonts')
        continue
      }
      const input = build.inputs.get(sourcePath(build.temp, file))
      if (input && regular) continue
      if (input === '' && stat.isDirectory()) {
        cleanGenerated(build, file)
        continue
      }
    }
    fs.rmSync(file, {recursive: true, force: true})
  }
}

async function prepare(project: Project, base: string) {
  const {id, mainFile} = project
  const inputs = await inputsOf(base)
  let remaining = 4 * 1024 * 1024
  const engine = project.autoEngine ? detectEngine(mainFile, file => {
    if (!inputs.get(file)) return
    const source = resolveEntry(base, file)
    const size = fs.statSync(source).size
    if (size > remaining) return
    remaining -= size
    return fs.readFileSync(source, 'utf8')
  }, project.engine) : project.engine
  let build = builds.get(id)
  const previous = build?.inputs
  // New files can affect conditional inputs that aren't in latexmk's database.
  if (build && previous && (build.engine !== engine || build.mainFile !== mainFile ||
      previous.size !== inputs.size || [...inputs].some(([file, hash]) => !previous.has(file) || !!hash !== !!previous.get(file)))) {
    discard(id)
    build = undefined
  }
  if (build) {
    if ([...inputs].every(([file, hash]) => hash === previous?.get(file))) return
    cleanGenerated(build)
  } else {
    const temp = fs.mkdtempSync(path.join(cache, 'latex-'))
    build = {temp, out: fs.mkdtempSync(path.join(temp, 'output-')), engine, mainFile, inputs: new Map()}
    builds.set(id, build)
  }
  fs.mkdirSync(build.out, {recursive: true})
  fs.mkdirSync(path.join(build.temp, '.tex-cache'), {recursive: true})
  for (const [file, hash] of inputs) {
    const dest = path.join(build.temp, file)
    if (!hash) {
      fs.mkdirSync(dest, {recursive: true})
      continue
    }
    const old = fs.statSync(dest, {throwIfNoEntry: false})
    // Lua can modify the private source copy during a previous build.
    if (old && hash === build.inputs.get(file) && hash === await digest(dest)) continue
    fs.copyFileSync(resolveEntry(base, file), dest)
    // latexmk compares timestamps at one-second resolution.
    if (old && Math.floor(old.mtimeMs / 1000) === Math.floor(fs.statSync(dest).mtimeMs / 1000)) {
      fs.utimesSync(dest, new Date(), new Date(old.mtimeMs - 2000))
    }
    inputs.set(file, await digest(dest))
  }
  build.inputs = inputs
  return build
}

function sourcePath(temp: string, input: string) {
  return path.relative(temp, path.resolve(temp, input)).split(path.sep).join('/')
}

async function syncTeX(args: string[]) {
  const result = await promisify(execFile)('synctex', args, {
    timeout: 5000, windowsHide: true, maxBuffer: 256 * 1024,
    env: {PATH: process.env.PATH, SystemRoot: process.env.SystemRoot}
  }).catch(() => undefined)
  return result?.stdout
}

export function pdfLocation(output: string) {
  for (const match of output.matchAll(/^Page:(\d+)\r?\nx:(-?\d+(?:\.\d+)?)\r?\ny:(-?\d+(?:\.\d+)?)\r?$/gm)) {
    const [page, x, y] = match.slice(1).map(Number)
    if (page > 0 && [page, x, y].every(n => n >= 0 && n <= 1_000_000)) return {page, x, y}
  }
}

export async function forwardSearch(project: Project, file: string, line: number, column: number) {
  const {id} = project
  const current = resolveEntry(path.join(root, project.name), file)
  const snapshot = snapshots.get(id)
  if (!snapshot?.sources.has(file) || !fs.statSync(current, {throwIfNoEntry: false})?.isFile()) return
  // The build directory may have been discarded. Its name still identifies the input in the saved SyncTeX map.
  const input = path.join(snapshot.temp, file)
  const output = await syncTeX(['view', '-i', [line, column, input].join(':'), '-o', pdf(id)])
  if (output && snapshots.get(id) === snapshot) return pdfLocation(output)
}

export async function inverseSearch(project: Project, page: number, x: number, y: number) {
  const {id} = project
  const snapshot = snapshots.get(id)
  if (!snapshot) return
  const result = await syncTeX(['edit', '-o', [page, x, y, pdf(id)].join(':')])
  if (!result || snapshots.get(id) !== snapshot) return
  for (const match of result.matchAll(/^Input:([^\r\n]+)\r?\nLine:(\d+)\r?$/gm)) {
    const file = sourcePath(snapshot.temp, match[1])
    const line = Number(match[2])
    if (!snapshot.sources.has(file) || !Number.isSafeInteger(line) || line < 1) continue
    const current = resolveEntry(path.join(root, project.name), file)
    if (fs.statSync(current, {throwIfNoEntry: false})?.isFile()) return {path: file, line}
  }
}

function run(project: Project, cwd: string, out: string, fd: number) {
  return new Promise<{success: boolean, failure: string}>((resolve) => {
    // Force TeX even for dependencies absent from .fls (e.g. Lua reads), without forcing Biber.
    const args = ['-norc', '-gt', ...engineArgs[project.engine], '-synctex=1',
      '-no-shell-escape', '-interaction=nonstopmode', '-file-line-error', '-halt-on-error',
      '-outdir=' + out, './' + project.mainFile]
    const windows = process.platform === 'win32'
    const lua = project.engine === 'lualatex'
    if (lua && process.platform !== 'linux') {
      return resolve({success: false, failure: 'Для LuaLaTeX требуется Linux с Landlock. Запустите редактор через Docker.'})
    }
    if (lua) args.unshift('-I', fileURLToPath(new URL('../lua-landlock.py', import.meta.url)))
    const child = spawn(lua ? 'python3' : 'latexmk', args, {
      cwd, detached: !windows, windowsHide: true, stdio: ['ignore', fd, fd],
      env: {PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, LANG: 'C.UTF-8',
        TEXMFVAR: path.join(cwd, '.tex-cache'), TEXMFCACHE: path.join(cwd, '.tex-cache'),
        HOME: cwd, TMPDIR: cwd, TEMP: cwd, TMP: cwd, openin_any: 'p', openout_any: 'p', shell_escape: 'f'}
    })
    let failure = ''
    function stop(reason: string) {
      if (failure || !child.pid) return
      failure = reason
      if (windows) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {windowsHide: true})
      else {
        try { process.kill(-child.pid, 'SIGKILL') } catch { /* Already exited. */ }
      }
    }
    const timeout = Number(process.env.COMPILE_TIMEOUT_MS)
    const timer = setTimeout(() => stop('Превышено время сборки'),
      Number.isInteger(timeout) && timeout > 0 && timeout <= 2147483647 ? timeout : 600000)
    child.on('error', error => { failure = 'Не удалось запустить latexmk. ' + error.message })
    child.on('close', code => {
      clearTimeout(timer)
      resolve({success: code === 0 && !failure, failure})
    })
  })
}

export async function compile(project: Project, force = false): Promise<Result> {
  const start = performance.now()
  function record(result: Omit<Result, 'durationMs' | 'builds' | 'hits'>) {
    const previous = logs.get(project.id)
    const measured = {...result, durationMs: Math.round(performance.now() - start),
      builds: (previous?.builds ?? 0) + 1, hits: (previous?.hits ?? 0) + Number(result.cacheHit)}
    logs.set(project.id, measured)
    return measured
  }
  const {id, mainFile} = project
  idle(id)
  if (force) discard(id)
  const base = path.join(root, project.name)
  let engine = project.engine
  let temp = ''
  let reusable = false
  const pending = rawLog(id) + '.tmp'
  running.add(id)
  try {
    let success = false
    let failure = ''
    let files = [pending]
    const sources = new Set<string>()
    if (!fs.statSync(resolveEntry(base, mainFile), {throwIfNoEntry: false})?.isFile()) {
      failure = 'Главный файл не найден: ' + mainFile
    } else {
      const build = await prepare(project, base)
      if (!build) {
        reusable = true
        return record({...logs.get(id)!, cacheHit: true})
      }
      temp = build.temp
      engine = build.engine
      const {out, inputs} = build
      for (const [file, hash] of inputs) if (hash) sources.add(file)
      const fd = fs.openSync(pending, 'w')
      try {
        const output = await run({...project, engine}, temp, path.basename(out), fd)
        success = output.success
        failure = output.failure
      } finally {
        fs.closeSync(fd)
      }
      const job = path.join(out, path.parse(mainFile).name)
      const built = job + '.pdf'
      const stat = fs.lstatSync(out, {throwIfNoEntry: false})?.isDirectory() && fs.lstatSync(built, {throwIfNoEntry: false})
      if (success && stat && stat.isFile() && stat.size) {
        // Earlier latexmk passes can report citations that Biber later resolves.
        const finalLogs = ['.log', '.blg'].map(ext => job + ext).filter(file => {
          const info = fs.lstatSync(file, {throwIfNoEntry: false})
          return info?.isFile() && info.size
        })
        if (finalLogs[0] === job + '.log') files = finalLogs
        const sync = job + '.synctex.gz'
        const info = fs.lstatSync(sync, {throwIfNoEntry: false})
        fs.copyFileSync(built, pdf(id) + '.tmp')
        if (info?.isFile() && info.size) fs.copyFileSync(sync, syncFile(id) + '.tmp')
        fs.renameSync(pdf(id) + '.tmp', pdf(id))
        snapshots.delete(id)
        if (info?.isFile() && info.size) {
          fs.renameSync(syncFile(id) + '.tmp', syncFile(id))
          snapshots.set(id, {temp, sources})
        } else {
          fs.rmSync(syncFile(id), {force: true})
        }
      } else if (success) {
        success = false
        failure = 'PDF отсутствует'
      }
    }
    if (failure) fs.appendFileSync(pending, '\n! ' + failure)
    const items = await parseFiles(files, mainFile)
    for (const item of items) {
      if (!item.file) continue
      const relative = sourcePath(temp, item.file)
      if (sources.has(relative)) item.file = relative
      else delete item.file
    }
    if (failure && !items.some(item => item.message === failure)) {
      items.unshift({severity: 'error', message: failure})
    } else if (!success && !items.some(item => item.severity === 'error')) {
      items.unshift({severity: 'error', message: 'Сборка завершилась с ошибкой. См. журнал.'})
    }
    const result = {engine, success, cacheHit: false, ...preview(pending), logAvailable: true, diagnostics: items, pdfAvailable: fs.existsSync(pdf(id))}
    fs.renameSync(pending, rawLog(id))
    reusable = success
    return record(result)
  } finally {
    running.delete(id)
    fs.rmSync(pending, {force: true})
    fs.rmSync(pdf(id) + '.tmp', {force: true})
    fs.rmSync(syncFile(id) + '.tmp', {force: true})
    if (!reusable) discard(id)
  }
}
