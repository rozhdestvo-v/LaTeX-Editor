import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { isUtf8 } from 'node:buffer'
import { check, HttpError, resolveEntry, unused, writeFile } from './projects.js'

const limit = 2 * 1024 * 1024
const versionName = /^\d{13}-[a-f0-9-]{36}$/
const digest = (data: Buffer) => createHash('sha256').update(data).digest('hex')

function directory(file: string) {
  const dir = path.join(path.dirname(file), '.history')
  const stat = fs.lstatSync(dir, {throwIfNoEntry:false})
  check(!stat || stat.isDirectory())
  return resolveEntry(dir, path.basename(file))
}

export function moveHistory(file: string, dest: string) {
  const dir = directory(file)
  if (!fs.existsSync(dir)) return
  const target = directory(dest)
  unused(target)
  fs.mkdirSync(path.dirname(target), {recursive:true})
  fs.renameSync(dir, target)
}

export function removeHistory(file: string) {
  const dir = directory(file)
  for (const key of versions(dir)) fs.unlinkSync(resolveEntry(dir, key))
  if (fs.existsSync(dir) && !fs.readdirSync(dir).length) fs.rmdirSync(dir)
}

function versions(dir: string) {
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter(name => versionName.test(name)).sort().reverse() : []
}

function source(file: string) {
  const stat = fs.statSync(file, {throwIfNoEntry:false})
  if (!stat?.isFile() || stat.size > limit || !/\.(tex|bib|sty|cls|txt|md|log|csv|json|xml|cfg|def|bst|tikz|dat|latex|ltx|svg)$/i.test(file)) return
  const data = fs.readFileSync(file)
  if (isUtf8(data) && !data.includes(0)) return data
}

export function snapshot(file: string, next: string | Buffer) {
  const data = source(file)
  if (!data || (typeof next === 'string'
    ? fs.statSync(next).size === data.length && data.equals(fs.readFileSync(next))
    : data.equals(next))) return
  const dir = directory(file)
  writeFile(path.join(dir, Date.now() + '-' + randomUUID()), data)
  for (const old of versions(dir).slice(30)) fs.unlinkSync(resolveEntry(dir, old))
}

function readVersion(file: string, name: unknown) {
  check(typeof name === 'string' && versionName.test(name))
  const entry = resolveEntry(directory(file), name)
  check(fs.statSync(entry).size <= limit)
  return fs.readFileSync(entry)
}

export function history(file: string, name: unknown) {
  if (name !== undefined) return {text: readVersion(file, name).toString()}
  const data = source(file)
  return data ? {versions: versions(directory(file)), current: data.toString(), token: digest(data)} : {versions: []}
}

export function restore(file: string, name: unknown, token: unknown) {
  const data = source(file)
  if (!data || digest(data) !== token) throw new HttpError(409, 'Файл изменился. Откройте историю заново.')
  const next = readVersion(file, name)
  snapshot(file, next)
  writeFile(file, next)
  return {text: next.toString()}
}
