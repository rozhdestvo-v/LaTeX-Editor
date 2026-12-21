import { fork } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { newer, version } from './release.js'

const base = fileURLToPath(new URL('../../', import.meta.url))
const releases = path.join(base,'releases')
const marker = path.join(releases,'active')
const saved = fs.existsSync(marker) ? fs.readFileSync(marker,'utf8').trim() : ''
let current = newer(saved) ? saved : version
let stopping = false
let child = launch(current)

function launch(target:string, failed = false) {
  const cwd = target === version ? base : path.join(releases,target)
  const worker = fork(path.join(cwd,'server/dist/index.js'), [], {
    cwd, env:{...process.env, STATIC_DIR:path.join(cwd,'client/dist'), RELEASES_DIR:releases,
      UPDATE_FAILED:failed ? '1' : '0'}
  })
  let ready = false
  let next = ''
  const timeout = setTimeout(() => worker.kill('SIGKILL'),30_000)
  worker.on('message', message => {
    const data = message as {ready?:string,activate?:string}
    if (!ready && data.ready === target) {
      clearTimeout(timeout)
      if (target !== current) {
        try {
          fs.writeFileSync(marker + '.tmp',target)
          fs.renameSync(marker + '.tmp',marker)
        } catch (error) {
          console.error(error)
          worker.kill()
          return
        }
        if (current !== version) fs.rmSync(path.join(releases,current),{recursive:true,force:true})
        current = target
      }
      ready = true
    } else if (ready && data.activate && newer(data.activate,current)) {
      next = data.activate
      worker.send('shutdown')
    }
  })
  worker.on('exit', code => {
    clearTimeout(timeout)
    if (stopping) return
    if (next) child = launch(next)
    else if (!ready && target !== version) {
      if (target === current) {
        fs.rmSync(marker,{force:true})
        current = version
      }
      fs.rmSync(path.join(releases,target),{recursive:true,force:true})
      child = launch(current,true)
    } else process.exit(code || 1)
  })
  return worker
}

for (const signal of ['SIGTERM','SIGINT'] as const) {
  process.on(signal, () => { stopping = true; child.kill(signal) })
}
