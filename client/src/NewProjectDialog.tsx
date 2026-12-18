import {useEffect, useState, type Dispatch, type SetStateAction} from 'react';
import {Check, FileCode, Pencil, Plus, X} from 'lucide-react';
import EditorPane from './EditorPane';
import {useTranslate} from './i18n';
import {body, createProject, json, report} from './store';

type Template = {mainFile:string; id:string; name:string|null; description:string|null; files:{path:string; content:string}[]};
const defaults: Record<string,[string,string]> = {
  blank:['Blank','Start with a minimal LaTeX document.'],
  article:['Article','Academic papers and short documents.'],
  report:['Report','Chapters, sections and longer documents.'],
  beamer:['Presentation','Slide decks with Beamer.'],
  russian:['Russian document','Cyrillic and XeLaTeX configuration.'],
  thesis:['Thesis','Structure for a dissertation or thesis.'],
};

type Props = {onClose:()=>void; theme:'light'|'dark'; fontSize:number; setFontSize:Dispatch<SetStateAction<number>>};
export default function NewProjectDialog({onClose,theme,fontSize,setFontSize}:Props) {
  const t = useTranslate();
  const [templates,setTemplates] = useState<Template[]>([]);
  const [selected,setSelected] = useState('article');
  const [name,setName] = useState('');
  const [draft,setDraft] = useState<Template|null>(null);
  const [active,setActive] = useState('main.tex');
  const [fileName,setFileName] = useState('');
  const [rename,setRename] = useState<string|null>(null);
  const [busy,setBusy] = useState(false);
  useEffect(()=>{json<Template[]>('/api/templates').then(setTemplates).catch(report)},[]);
  const close = () => {if(!busy){if(draft)setDraft(null);else onClose()}};
  useEffect(()=>{
    const escape = (event:KeyboardEvent) => {if(event.key==='Escape'&&!event.defaultPrevented)close()};
    window.addEventListener('keydown',escape);
    return ()=>window.removeEventListener('keydown',escape);
  },[draft,busy,onClose]);
  const title = (template:Template) => template.name ?? t(defaults[template.id]?.[0] ?? template.id);
  const description = (template:Template) => template.description ?? t(defaults[template.id]?.[1] ?? '');
  const current = templates.find(item=>item.id===selected);
  const file = draft?.files.find(item=>item.path===active);
  function start(template?:Template) {
    const blank = templates.find(item=>item.id==='blank');
    const content = blank?.files.find(item=>item.path===blank.mainFile)?.content ?? '';
    setDraft(template ?? {id:'',name:'',description:null,mainFile:'main.tex',files:[{path:'main.tex',content}]});
    setActive(template?.mainFile ?? 'main.tex');setFileName('');setRename(null);
  }
  function renameFile() {
    const path = rename?.trim();
    if(!draft || !path)return;
    const key = path.toLowerCase();
    if(draft.files.some(item=>{
      if(item.path===active)return false;
      const other = item.path.toLowerCase();
      return key===other || key.startsWith(other+'/') || other.startsWith(key+'/');
    }))return report(new Error(t('A file with that name already exists.')));
    setDraft({...draft,mainFile:draft.mainFile===active?path:draft.mainFile,
      files:draft.files.map(item=>item.path===active?{...item,path}:item)});
    setActive(path);setRename(null);
  }
  async function submit(action:()=>Promise<void>) {
    if(busy)return;
    setBusy(true);
    try {await action()} catch(error) {report(error)} finally {setBusy(false)}
  }
  function save() {
    if(!draft)return;
    void submit(async()=>{
      const saved = await json<Template>('/api/templates'+(draft.id?'/'+encodeURIComponent(draft.id):''),body(draft.id?'PUT':'POST',draft));
      setTemplates(old=>old.some(item=>item.id===saved.id)?old.map(item=>item.id===saved.id?saved:item):[...old,saved]);
      setSelected(saved.id);setDraft(null);
    });
  }
  return <div className="overlay" onClick={close}>
    {draft?<form className="modal template-editor-modal" onClick={e=>e.stopPropagation()} onSubmit={e=>{e.preventDefault();if(rename!==null)renameFile();else save()}}>
      <div className="modal-head"><h2>{t(draft.id?'Edit template':'New template')}</h2><button type="button" className="icon-btn" title={t('Close')} disabled={busy} onClick={()=>setDraft(null)}><X size={20}/></button></div>
      <label>{t('Template name')}<input autoFocus required={!defaults[draft.id]} maxLength={120} value={draft.name??''} placeholder={title(draft)} onChange={e=>setDraft({...draft,name:e.target.value||null})}/></label>
      <label>{t('Description')}<textarea className="template-description" maxLength={280} rows={2} value={description(draft)} onChange={e=>setDraft({...draft,description:e.target.value})}/></label>
      <div className="template-file-controls">{rename!==null?<><input autoFocus aria-label={t('Rename')} value={rename} onChange={e=>setRename(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();renameFile()}else if(e.key==='Escape'){e.preventDefault();setRename(null)}}}/>
        <button type="button" className="secondary" disabled={!rename.trim()} onClick={renameFile}>{t('Rename')}</button>
        <button type="button" className="secondary" onClick={()=>setRename(null)}>{t('Cancel')}</button></>:<>
        <select aria-label={t('Template file')} value={active} onChange={e=>setActive(e.target.value)}>{draft.files.map(item=><option key={item.path}>{item.path}</option>)}</select>
        <button type="button" className="secondary" onClick={()=>setRename(active)}>{t('Rename')}</button>
        <button type="button" className="secondary" disabled={active===draft.mainFile} onClick={()=>{setDraft({...draft,files:draft.files.filter(item=>item.path!==active)});setActive(draft.mainFile)}}>{t('Remove file')}</button></>}</div>
      <div className="template-source"><EditorPane key={active} path={active} value={file?.content??''} onChange={content=>setDraft(old=>old?{...old,files:old.files.map(item=>item.path===active?{...item,content}:item)}:old)} theme={theme} fontSize={fontSize} setFontSize={setFontSize} resources={draft.files}/></div>
      <div className="template-file-controls"><input aria-label={t('New file')} value={fileName} placeholder="chapters/intro.tex" onChange={e=>setFileName(e.target.value)}/><button type="button" className="secondary" disabled={rename!==null||!fileName.trim()||draft.files.some(item=>item.path===fileName.trim())} onClick={()=>{const path=fileName.trim();setDraft({...draft,files:[...draft.files,{path,content:''}]});setActive(path);setFileName('')}}><Plus size={16}/>{t('New file')}</button></div>
      <div className="modal-actions"><button type="button" className="secondary" disabled={busy} onClick={()=>setDraft(null)}>{t('Cancel')}</button><button className="primary" disabled={rename!==null||busy||(!defaults[draft.id]&&!draft.name?.trim())}>{t('Save')}</button></div>
    </form>:<form className="modal" onClick={e=>e.stopPropagation()} onSubmit={e=>{e.preventDefault();void submit(async()=>{await createProject(name.trim(),selected);onClose()})}}>
      <div className="modal-head"><h2>{t('New project')}</h2><button type="button" className="icon-btn" title={t('Close')} disabled={busy} onClick={onClose}><X size={20}/></button></div>
      <label>{t('Project name')}<input autoFocus required value={name} onChange={e=>setName(e.target.value)} placeholder={t('My document')}/></label>
      <label>{t('Template')}</label>
      <div className="templates">{templates.map(item=><button type="button" className={'template '+(selected===item.id?'active':'')} key={item.id} onClick={()=>setSelected(item.id)}><FileCode size={19}/><strong>{title(item)}</strong>{description(item)&&<small>{description(item)}</small>}{selected===item.id&&<Check size={16} className="template-check"/>}</button>)}</div>
      <div className="template-actions"><button type="button" className="secondary" disabled={busy||!current} onClick={()=>start(current)}><Pencil size={16}/>{t('Edit template')}</button><button type="button" className="secondary" disabled={busy||!templates.length} onClick={()=>start()}><Plus size={16}/>{t('New template')}</button></div>
      <div className="modal-actions"><button type="button" className="secondary" disabled={busy} onClick={onClose}>{t('Cancel')}</button><button className="primary" disabled={busy||!current||!name.trim()}>{t('Create project')}</button></div>
    </form>}
  </div>;
}
