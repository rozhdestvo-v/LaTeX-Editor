import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { bibliography, templates } from './templates.js'

export const root = path.resolve(process.env.PROJECTS_DIR || fileURLToPath(new URL('../../projects', import.meta.url)))
fs.mkdirSync(root, { recursive: true })
const metadata = '.editor.json'

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message) }
}

export function check(value: unknown, message = 'Некорректный путь'): asserts value {
  if (!value) throw new HttpError(400, message)
}

function validName(name: string) {
  return !!name && !/^[.]|[ .]$|[<>:"/\\|?*\x00-\x1f]|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)
}

export function validate(relative: unknown): asserts relative is string {
  check(typeof relative === 'string' && relative.split('/').every(validName))
}

export function resolveEntry(base: string, relative: unknown) {
  validate(relative)
  let current = base
  for (const part of relative.split('/')) {
    current = path.join(current, part)
    const stat = fs.lstatSync(current, { throwIfNoEntry: false })
    check(!stat || stat.isDirectory() || (stat.isFile() && stat.nlink === 1), 'Недопустимый тип файла')
  }
  return current
}

type FileNode = {name: string, path: string, type: 'file' | 'directory', children?: FileNode[]}

export function tree(base: string, prefix = ''): FileNode[] {
  const result: FileNode[] = []
  for (const entry of fs.readdirSync(path.join(base, prefix), { withFileTypes: true })) {
    const name = entry.name
    if (!validName(name)) continue
    const relative = prefix + name
    if (entry.isDirectory()) {
      result.push({name, path: relative, type: 'directory', children: tree(base, relative + '/')})
    } else if (entry.isFile() && fs.lstatSync(path.join(base, relative)).nlink === 1) {
      result.push({name, path: relative, type: 'file'})
    }
  }
  return result.sort((a,b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name, 'ru', { numeric: true }))
}

export function writeFile(file: string, data: Buffer | string) {
  const dir = path.dirname(file)
  fs.mkdirSync(dir, {recursive: true})
  const temp = path.join(dir, '.' + randomUUID())
  try {
    fs.writeFileSync(temp, data, {flag: 'wx'})
    fs.renameSync(temp, file)
  } finally {
    fs.rmSync(temp, {force: true})
  }
}

export const engineArgs = {
  pdflatex: ['-pdf'],
  xelatex: ['-xelatex'],
  lualatex: ['-lualatex', '-pdflualatex=lualatex --nosocket %O %S'],
  latex: ['-pdfdvi'],
}
type Settings = {engine: keyof typeof engineArgs, autoEngine: boolean, mainFile: string, autoCompile: boolean}
export type Project = Settings & {name: string, id: string}
const defaults: Settings = {engine: 'xelatex', autoEngine: true, mainFile: 'main.tex', autoCompile: false}
const encode = (name: string) => Buffer.from(name).toString('base64url')

function settings(data: Settings): Settings {
  const { engine, autoEngine, mainFile, autoCompile } = data
  validate(mainFile)
  check(/^[\p{L}\p{M}\d_ ./-]+\.tex$/iu.test(mainFile) && !mainFile.startsWith('-'), 'Недопустимое имя главного файла')
  check(typeof engine === 'string' && Object.hasOwn(engineArgs, engine) && typeof autoCompile === 'boolean', 'Некорректные настройки')
  check(typeof autoEngine === 'boolean', 'Некорректные настройки')
  return {engine, autoEngine, mainFile, autoCompile}
}

export function project(id: string | string[]): Project {
  check(typeof id === 'string')
  const name = Buffer.from(id, 'base64url').toString()
  check(encode(name) === id && validName(name))
  const folder = resolveEntry(root, name)
  if (!fs.statSync(folder).isDirectory()) throw new HttpError(404, 'Проект не найден')
  const file = path.join(folder, metadata)
  let config = defaults
  const stat = fs.lstatSync(file, { throwIfNoEntry: false })
  if (stat) {
    check(stat.isFile() && stat.nlink === 1 && stat.size < 16384, 'Повреждены настройки проекта')
    config = settings({...defaults, ...JSON.parse(fs.readFileSync(file, 'utf8'))})
  }
  return {id, name, ...config}
}

export function listProjects() {
  const result: Project[] = []
  for (const entry of fs.readdirSync(root, {withFileTypes: true})) {
    if (!entry.isDirectory() || !validName(entry.name)) continue
    try { result.push(project(encode(entry.name))) }
    catch (error) { console.error('Ошибка чтения проекта', entry.name, error) }
  }
  return result
}

export function unused(target: string) {
  if (fs.lstatSync(target, {throwIfNoEntry: false})) throw new HttpError(409, 'Такое имя уже занято')
}

function projectFolder(name: unknown) {
  check(typeof name === 'string' && validName(name), 'Недопустимое имя проекта')
  return resolveEntry(root, name)
}

export function create(name: string, template: string = 'blank') {
  const folder = projectFolder(name)
  check(typeof template === 'string' && Object.hasOwn(templates, template), 'Неизвестный шаблон')
  unused(folder)
  fs.mkdirSync(folder)
  try {
    writeFile(path.join(folder, 'main.tex'), templates[template as keyof typeof templates])
    if (template === 'russian') writeFile(path.join(folder, 'references.bib'), bibliography)
    writeFile(path.join(folder, metadata), JSON.stringify(defaults))
    return project(encode(name))
  } catch (error) {
    fs.rmSync(folder, {recursive: true, force: true})
    throw error
  }
}

export function update(current: Project, patch: Partial<Project>) {
  const next = {...current, ...patch}
  if (patch?.engine !== undefined && patch.autoEngine === undefined) next.autoEngine = false
  const config = settings(next)
  const folder = projectFolder(current.name)
  const target = projectFolder(next.name)
  if (next.mainFile !== current.mainFile) {
    check(fs.statSync(resolveEntry(folder, next.mainFile)).isFile(), 'Главный файл не найден')
  }
  if (target !== folder) unused(target)
  writeFile(path.join(folder, metadata), JSON.stringify(config))
  if (target !== folder) fs.renameSync(folder, target)
  return project(encode(next.name))
}
