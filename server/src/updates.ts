import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import fs from 'node:fs'
import path from 'node:path'
import { Router } from 'express'
import { extract } from './archive.js'
import { newer, stable, version } from './release.js'

const repo = 'rozhdestvo-v/LaTeX-Editor'
const directory = process.env.RELEASES_DIR
const enabled = Boolean(directory && process.send)
let progress: {stage:string, bytes?:number, total?:number} | undefined
let failed = process.env.UPDATE_FAILED === '1'
let cached: Promise<string> | undefined
let expires = 0

async function latest() {
  const response = await fetch('https://api.github.com/repos/' + repo + '/releases/latest',
    {redirect:'error', signal:AbortSignal.timeout(6000)})
  if (!response.ok) throw Error('GitHub ' + response.status)
  const release = await response.json() as {tag_name:string, prerelease:boolean, draft:boolean}
  if (release.draft || release.prerelease || !stable.test(release.tag_name.replace(/^v/, ''))) throw Error('Invalid release')
  return release.tag_name
}

function checkRelease() {
  if (!cached || Date.now() >= expires) {
    expires = Date.now() + 15 * 60_000
    cached = latest().catch(() => { expires = Date.now() + 30_000; return '' })
  }
  return cached
}

async function install(tag:string, target:string) {
  const staged = fs.mkdtempSync(path.join(directory!, 'stage-'))
  try {
    const response = await fetch('https://codeload.github.com/' + repo + '/zip/refs/tags/' + tag,
      {redirect:'error', signal:AbortSignal.timeout(120_000)})
    if (!response.ok || !response.body) throw Error('Download failed')
    const archive = path.join(staged, 'release.zip')
    const file = await fs.promises.open(archive, 'wx')
    try {
      let bytes = 0
      const total = Number(response.headers.get('content-length')) || undefined
      for await (const chunk of response.body) {
        bytes += chunk.length
        if (bytes > 64 * 1024 ** 2) throw Error('Release too large')
        await file.writeFile(chunk)
        progress = {stage:'download', bytes, total}
      }
    } finally { await file.close() }
    progress = {stage:'extract'}
    await extract(archive, staged, true)
    fs.unlinkSync(archive)
    if (fs.readFileSync(path.join(staged,'server/VERSION'),'utf8').trim() !== target) throw Error('Version mismatch')
    for (const part of ['client','server']) {
      const cwd = path.join(staged, part)
      const npm = (...args:string[]) => promisify(execFile)('npm', args, {cwd, timeout:600_000})
      progress = {stage:'dependencies'}
      await npm('ci','--include=dev','--ignore-scripts','--no-audit','--no-fund')
      progress = {stage:'build'}
      await npm('run','build')
      if (part === 'client') fs.rmSync(path.join(cwd,'node_modules'), {recursive:true})
    }
    // A previous installation may have been interrupted before activation.
    const destination = path.join(directory!,target)
    fs.rmSync(destination,{recursive:true,force:true})
    fs.renameSync(staged,destination)
    progress = {stage:'restart'}
    process.send!({activate:target})
  } finally { fs.rmSync(staged, {recursive:true,force:true}) }
}

export const updates = Router()
updates.get('/', async (_req,res) => {
  const tag = await checkRelease()
  res.json({version, latest:tag.replace(/^v/,''), available:newer(tag.replace(/^v/,'')), enabled, progress, failed})
})
updates.post('/', async (req,res) => {
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(req.get('host') || '') ||
      req.get('origin') !== 'http://' + req.get('host') || req.get('x-editor-update') !== '1') {
    return res.sendStatus(403)
  }
  if (!enabled || progress) return res.sendStatus(409)
  progress = {stage:'check'}
  failed = false
  try {
    const tag = await latest()
    const target = tag.replace(/^v/,'')
    cached = Promise.resolve(tag)
    expires = Date.now() + 15 * 60_000
    if (!newer(target)) { progress = undefined; return res.sendStatus(409) }
    res.sendStatus(202)
    progress = {stage:'download'}
    await install(tag,target)
  } catch (error) {
    console.error('Update failed',error)
    failed = true
    progress = undefined
    if (!res.headersSent) res.sendStatus(502)
  }
})
