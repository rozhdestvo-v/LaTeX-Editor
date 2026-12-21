import { useEffect, useMemo, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { useTranslate } from './i18n'
import { base, body, flush, json } from './store'

type History = { versions: string[], current?: string, token?: string }
type Version = { text: string }
const date = (key: string) => new Date(Number(key.slice(0,13))).toLocaleString()

export function diff(before: string, after: string) {
  if (before.length+after.length > 100_000 && (before.match(/\n/g)?.length ?? 0)+(after.match(/\n/g)?.length ?? 0)>50_000) {
    return ['- '+before.replaceAll('\n','\n- '), '+ '+after.replaceAll('\n','\n+ ')]
  }
  const a = before.split('\n'), b = after.split('\n')
  let start = 0, end = a.length, next = b.length
  while (start < end && a[start] === b[start]) start++
  while (end > start && next > start && a[end-1] === b[next-1]) { end--; next-- }
  // Bound memory for large replacements. Shared prefix and suffix still align.
  const width = next-start+1
  const cells = (end-start+1)*width
  const lengths = cells <= 1_000_000 ? new Uint32Array(cells) : null
  const at = (i:number,j:number) => (i-start)*width+j-start
  if (lengths) for (let i=end-1;i>=start;i--) for (let j=next-1;j>=start;j--) {
    lengths[at(i,j)] = a[i]===b[j] ? lengths[at(i+1,j+1)]+1 : Math.max(lengths[at(i+1,j)],lengths[at(i,j+1)])
  }
  const lines = a.slice(0,start).map(line=>'  '+line)
  let i=start, j=start
  while (i<end || j<next) {
    if (i<end && j<next && a[i]===b[j]) { lines.push('  '+a[i++]); j++ }
    else if (j===next || (i<end && (!lengths || lengths[at(i+1,j)]>=lengths[at(i,j+1)]))) lines.push('- '+a[i++])
    else lines.push('+ '+b[j++])
  }
  return lines.concat(a.slice(end).map(line=>'  '+line))
}

export default function HistoryDialog({id,path,current,onClose,onRestore}: {
  id:string, path:string, current:string, onClose:()=>void, onRestore:(text:string)=>void
}) {
  const t = useTranslate()
  const ref = useRef<HTMLDialogElement>(null)
  const url = base(id)+'/history?path='+encodeURIComponent(path)
  const [history,setHistory] = useState<History>()
  const [left,setLeft] = useState('')
  const [right,setRight] = useState('')
  const [pair,setPair] = useState<[string,string]>()
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  const lines = useMemo(()=>pair ? diff(...pair) : [],[pair])
  useEffect(()=>{
    const dialog = ref.current!
    dialog.showModal()
    let active = true
    flush(id).then(()=>json<History>(url)).then(data=>{
      if (!active) return
      setHistory(data)
      setLeft(data.versions[0] || '')
    }).catch(e=>{if(active)setError(e.message)})
    return ()=>{active=false;dialog.close()}
  },[url,id])
  useEffect(()=>{
    if (!left) return
    let active = true
    const load = (key:string)=>key ? json<Version>(url+'&version='+key).then(v=>v.text) : Promise.resolve(current)
    setPair(undefined)
    Promise.all([load(left),load(right)]).then(values=>{if(active)setPair(values)})
      .catch(e=>{if(active)setError(e.message)})
    return ()=>{active=false}
  },[url,left,right,current])
  async function restore() {
    if (!window.confirm(t('Restore this version? The current file will be saved in history.'))) return
    setBusy(true)
    try {
      const result = await json<Version>(url,body('POST',{version:left,token:history?.token}))
      onRestore(result.text)
      onClose()
    } catch(e) { setError((e as Error).message); setBusy(false) }
  }
  const choices = history?.versions.map((key,i)=><option key={key} value={key}>{date(key)} · #{history.versions.length-i}</option>)
  const changed = history?.current!==undefined && history.current!==current
  return <dialog ref={ref} className="modal history-dialog" aria-labelledby="history-title" onCancel={e=>{e.preventDefault();if(!busy)onClose()}}>
    <div className="modal-head"><h2 id="history-title">{t('Version history')}</h2><button className="icon-btn" title={t('Close')} disabled={busy} onClick={onClose}><X size={18}/></button></div>
    <strong>{path}</strong>
    <p>{t('Last 30 saves · UTF-8 files up to 2 MB')}</p>
    {left && <div className="history-select">
      <select aria-label={t('Restore version')} value={left} disabled={busy} onChange={e=>setLeft(e.target.value)}>{choices}</select>
      <label>{t('Compare with')} <select value={right} disabled={busy} onChange={e=>setRight(e.target.value)}><option value="">{t('Current file')}</option>{choices}</select></label>
    </div>}
    {(error||changed)&&<p role="alert">{t(error||'File changed. Reopen history.')}</p>}
    {history&&!left&&<p>{t('No previous versions')}</p>}
    {pair && <pre className="history-diff">{lines.length>5000 ? lines.join('\n') : lines.map((line,i)=><span key={i} className={line[0]==='+'?'added':line[0]==='-'?'removed':''}>{line+'\n'}</span>)}</pre>}
    {left&&<div className="modal-actions"><button className="primary" disabled={busy||!!error||changed||!pair||pair[0]===current} onClick={restore}>{t('Restore version')}</button></div>}
  </dialog>
}
