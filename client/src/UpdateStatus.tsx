import { useEffect, useRef, useState } from 'react'
import { useTranslate } from './i18n'
import { flush, json, request, useWorkspace } from './store'

const stages = {
  check:'Checking for updates…', download:'Downloading…', extract:'Unpacking…',
  dependencies:'Installing dependencies…', build:'Building editor…', restart:'Restarting…'
}
type Status = {
  version:string, latest:string, enabled:boolean, available:boolean, failed:boolean,
  progress?:{stage:keyof typeof stages, bytes?:number, total?:number}
}
const url = '/api/update'

export default function UpdateStatus() {
  const t = useTranslate()
  const [status,setStatus] = useState<Status>()
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const compiling = useWorkspace(s=>s.compiling)

  useEffect(()=>{
    let stopped = false, timer = 0, failures = 0
    async function poll() {
      let delay = 15 * 60_000
      try {
        const data = await json<Status>(url,{signal:AbortSignal.timeout(10_000)})
        if (stopped) return
        failures = 0
        if (busy && data.version !== status?.version) {
          const state = useWorkspace.getState()
          if (!state.unsaved && !state.saving) return location.reload()
          setError(true)
          setBusy(false)
        } else if (data.progress) {
          delay = 750
          setBusy(true)
        } else if (busy) {
          setBusy(false)
          setError(true)
        } else if (!data.latest) delay = 60_000
        setStatus(data)
      } catch {
        if (stopped) return
        delay = busy ? 1000 : 60_000
        if (busy && ++failures >= 30) { setBusy(false); setError(true) }
      }
      timer = window.setTimeout(poll,delay)
    }
    void poll()
    return ()=>{stopped = true; clearTimeout(timer)}
  },[busy,status?.version])

  async function update() {
    setError(false)
    dialog.current?.showModal()
    try {
      await flush()
      if (useWorkspace.getState().unsaved) throw Error()
      await request(url,{method:'POST',headers:{'X-Editor-Update':'1'},signal:AbortSignal.timeout(10_000)})
      setBusy(true)
    } catch { dialog.current?.close(); setError(true) }
  }
  useEffect(()=>{
    if (busy) dialog.current?.showModal()
    else dialog.current?.close()
  },[busy])

  if (!status) return null
  const {version,latest,available,enabled,progress} = status
  const {stage,bytes,total} = progress || {stage:'check'}
  return <span className="update-status">
    <span title={!latest?t('Unable to check for updates'):available?t('New version')+' '+latest:t('Up to date')}>v{version}</span>
    {available && (enabled ?
      <button disabled={busy || compiling} onClick={update}>{t('Update')} · {latest}</button> :
      <a href="https://github.com/rozhdestvo-v/LaTeX-Editor/releases/latest" target="_blank" rel="noreferrer">{t('New version')} {latest}</a>)}
    {(error || status.failed) && <span role="alert">{t('Update failed')}</span>}
    <dialog ref={dialog} onCancel={e=>e.preventDefault()} aria-label={t('Update')}>
      <strong>LaTeX Studio · {latest}</strong>
      <p role="status">{t(stages[stage])} {bytes ? total ? Math.floor(bytes*100/total)+'%' : Math.ceil(bytes/1024)+' KiB' : ''}</p>
      <progress aria-label={t(stages[stage])} value={total ? bytes : undefined} max={total}/>
    </dialog>
  </span>
}
