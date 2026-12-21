import fs from 'node:fs'
import path from 'node:path'
import { Transform, type Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { Response } from 'express'
import { openPromise } from 'yauzl'
import { ZipFile } from 'yazl'
import { crc32 } from 'node:zlib'
import { check, HttpError, projectFolder, publishImport, resolveEntry, root, tree, unused, validate, type Project } from './projects.js'

const invalid = 'Некорректный ZIP-архив'
const limit = 'Превышен лимит ZIP-архива'

export async function extract(file: string, staged: string, release = false) {
  const zip = await openPromise(file, {strictFileNames:true, autoClose:false})
  const paths = new Map<string,string>()
  const entries = new Set<string>()
  let total = 0, main = '', score = 0
  try {
    check(zip.entryCount <= 10_000, limit)
    for await (const entry of zip.eachEntry()) {
      const directory = entry.fileName.endsWith('/')
      let relative = directory ? entry.fileName.slice(0,-1) : entry.fileName
      if (release) {
        // GitHub wraps the repository in one directory. Never install user projects.
        const match = /^[^/]+\/((?:client|server)\/.+)$/.exec(relative)
        if (!match) continue
        relative = match[1]
      }
      validate(relative)
      const kind = (entry.externalFileAttributes >>> 16) & 0xf000
      check(!entry.isEncrypted() && (!kind || kind === (directory ? 0x4000 : 0x8000)), invalid)
      check(relative.length <= 1024 && relative.split('/').length <= 32, limit)
      check(!entries.has(relative), invalid)
      entries.add(relative)
      // Include implied parents so that Img/a and img/b cannot merge on Windows.
      let prefix = ''
      for (const part of relative.split('/')) {
        prefix = prefix ? prefix + '/' + part : part
        const key = prefix.normalize().toLowerCase()
        check(!paths.has(key) || paths.get(key) === prefix, invalid)
        paths.set(key, prefix)
      }
      const target = path.join(staged, relative)
      if (directory) {
        check(entry.uncompressedSize === 0, invalid)
        fs.mkdirSync(target, {recursive:true})
        continue
      }
      total += entry.uncompressedSize
      check(total <= (release ? 128 * 1024 ** 2 : 1024 ** 3), limit)
      fs.mkdirSync(path.dirname(target), {recursive:true})
      let checksum = 0, header = ''
      const tex = /\.tex$/i.test(relative)
      const verify = new Transform({transform(chunk, _, done) {
        checksum = crc32(chunk, checksum)
        if (tex && header.length < 65536) header += chunk.toString('latin1')
        done(null, chunk)
      }})
      await pipeline(await zip.openReadStreamPromise(entry), verify, fs.createWriteStream(target, {flags:'wx'}))
      check(checksum === entry.crc32, invalid)
      if (tex) {
        const rank = relative === 'main.tex' ? 8 :
          1 + Number(!relative.includes('/')) + 2 * Number(/(^|\/)main\.tex$/i.test(relative)) +
          4 * Number(/^[ \t]*\\documentclass\b/m.test(header))
        if (rank > score) { main = relative; score = rank }
      }
    }
    if (!release) check(main, 'Главный файл не найден')
    return main
  } finally { zip.close() }
}

export async function importProject(name: string, input: Readable) {
  unused(projectFolder(name))
  const temp = fs.mkdtempSync(path.join(root, '.import-'))
  const file = path.join(temp, 'source.zip')
  const staged = path.join(temp, 'source')
  try {
    let size = 0
    await pipeline(input, new Transform({transform(chunk, _, done) {
      size += chunk.length
      done(size > 512 * 1024 ** 2 ? new HttpError(413, limit) : null, chunk)
    }}), fs.createWriteStream(file))
    fs.mkdirSync(staged)
    const main = await extract(file, staged).catch(error => {
      if (error instanceof HttpError || error.code === 'ENOSPC') throw error
      throw new HttpError(400, invalid)
    })
    return publishImport(name, staged, main)
  } finally { fs.rmSync(temp, {recursive:true, force:true, maxRetries:3}) }
}

export async function downloadArchive(project: Project, res: Response) {
  const folder = projectFolder(project.name)
  const zip = new ZipFile()
  function append(nodes: ReturnType<typeof tree>) {
    for (const node of nodes) {
      if (node.type === 'directory') {
        zip.addEmptyDirectory(node.path)
        append(node.children || [])
      } else {
        zip.addReadStreamLazy(node.path, callback => {
          try {
            const stream = fs.createReadStream(resolveEntry(folder,node.path))
            stream.on('error', error => res.destroy(error))
            callback(null, stream)
          } catch (error) { res.destroy(error as Error) }
        })
      }
    }
  }
  zip.on('error', error => res.destroy(error))
  append(tree(folder))
  res.attachment(project.name + '.zip')
  zip.end()
  await pipeline(zip.outputStream, res)
}
