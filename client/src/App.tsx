import UpdateStatus from './UpdateStatus';
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type DragEvent, type PointerEvent } from 'react';
import { History, AlertCircle, AlertTriangle, BookOpen, Check, ChevronDown, ChevronRight, ChevronsUpDown, CircleDot, Download, Ellipsis, File, FileCode, FilePlus2, Folder, FolderOpen, FolderPlus, Image, Layers, Moon, PanelLeftClose, PanelLeftOpen, Plus, Play, Search, Settings2, Sun, Upload, X } from 'lucide-react';
import { LanguageContext, initialLanguage, translate, type Language } from './i18n';
const EditorPane = lazy(()=>import('./EditorPane'));
const HistoryDialog = lazy(()=>import('./HistoryDialog'));
import PdfPane from './PdfPane';
const NewProjectDialog = lazy(()=>import('./NewProjectDialog'));
import { ProjectSearch, ProjectOutline } from './ProjectNavigation';
import { autoCompileDelays, setAutoCompileDelay, importProject, exportProject, supportsFolderExport } from './store';
import { add, base, close, compile, deleteProject, edit, fileUrl, flatten, isImage, isText, load, move, open, remove, report, select, updateProject, upload, useWorkspace, type LogMode, type FileNode, type Project } from './store';

const nameOf = (path: string) => path.split('/').pop() || path;
const join = (dir: string,name:string) => dir ? dir+'/'+name : name;
const run = (action: Promise<unknown>) => void action.catch(report);

function FileIcon({path}:{path:string}) {
  if(isImage(path)) return <Image size={15} className="file-image"/>;
  if(/\.(tex|sty|cls|bib)$/i.test(path)) return <FileCode size={15} className="file-tex"/>;
  return <File size={15}/>;
}

const engineNames: Record<Project['engine'], string> = {xelatex:'XeLaTeX', pdflatex:'pdfLaTeX', lualatex:'LuaLaTeX', latex:'LaTeX (DVI→PDF)'};

function savedSize(key:string, fallback:number, min:number, max:number) {
  const raw = localStorage.getItem(key);
  const size = Number(raw);
  return raw?.trim() && Number.isFinite(size) ? Math.max(min,Math.min(max,size)) : fallback;
}

export default function App() {
  const [language,setLanguage] = useState<Language>(initialLanguage);
  const t = (message: string) => translate(language,message);
  useEffect(()=>{document.documentElement.lang=language;localStorage.setItem('latex.language',language)},[language]);
  const {projects,project,tree,tabs,active,result,autoCompileDelay,logMode,logOpen,diagnosticsCurrent,revision,compiling,saving,unsaved,error,jump} = useWorkspace();
  const [theme,setTheme] = useState<'light'|'dark'>(()=>localStorage.getItem('latex.theme')==='dark'?'dark':'light');
  const [projectMenu,setProjectMenu] = useState(false);
  const projectWrap = useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(!projectMenu)return;
    const closeOutside=(event: MouseEvent)=>{
      if(event.target instanceof Node && !projectWrap.current?.contains(event.target))setProjectMenu(false);
    };
    document.addEventListener('click',closeOutside,true);
    return ()=>document.removeEventListener('click',closeOutside,true);
  },[projectMenu]);
  const [historyOpen,setHistoryOpen] = useState(false);
  const [settings,setSettings] = useState(false);
  const [modal,setModal] = useState(false);
  const [expanded,setExpanded] = useState<Set<string>>(new Set());
  const [context,setContext] = useState<{x:number;y:number;node?:FileNode}|null>(null);
  const [input,setInput] = useState<{title:string;value:string;action:(value:string)=>Promise<unknown>}|null>(null);
  const editorColumn = useRef<HTMLElement>(null);
  const [logHeight,setLogHeight] = useState(()=>savedSize('latex.logHeight',165,80,window.innerHeight));
  const [maxHeight,setMaxHeight] = useState(165);
  const height = Math.min(maxHeight,logHeight);
  const resizeLogs = (size:number)=>setLogHeight(Math.max(80,Math.min(maxHeight,Math.round(size))));
  useEffect(()=>{
    if(!editorColumn.current)return;
    const observer = new ResizeObserver(([entry])=>setMaxHeight(Math.max(80,Math.floor(entry.contentRect.height-180))));
    observer.observe(editorColumn.current);
    return ()=>observer.disconnect();
  },[project?.id]);
  useEffect(()=>{localStorage.setItem('latex.logHeight',String(logHeight))},[logHeight]);
  const [rawLog,setRawLog] = useState(false);
  const [left,setLeft] = useState(()=>savedSize('latex.explorerWidth',242,160,400));
  const [explorerOpen,setExplorerOpen] = useState(()=>localStorage.getItem('latex.explorerOpen')!=='false');
  const [editorZoom,setEditorZoom] = useState(()=>Math.max(9,Math.min(32,Number(localStorage.getItem('latex.editorZoom'))||13)));
  useEffect(()=>{localStorage.setItem('latex.explorerOpen',String(explorerOpen))},[explorerOpen]);
  useEffect(()=>{localStorage.setItem('latex.editorZoom',String(editorZoom))},[editorZoom]);
  const explorerWidth = explorerOpen ? left : 36;
  const [split,setSplit] = useState(()=>savedSize('latex.editorSplit',50,25,75));
  useEffect(()=>{localStorage.setItem('latex.explorerWidth',String(left))},[left]);
  useEffect(()=>{localStorage.setItem('latex.editorSplit',String(split))},[split]);
  const [pdfJump,setPdfJump] = useState<{path:string;line:number;column:number;revision:number;projectId:string}>();
  const [busy,setBusy] = useState(false);
  const [resources,setResources] = useState<Record<string,string>>({});
  const [loadingResources,setLoadingResources] = useState(false);
  const [searchOpen,setSearchOpen] = useState(false);
  const [searchFocus,setSearchFocus] = useState(0);
  const projectFiles = useMemo(() => flatten(tree).filter(n=>n.type==='file'), [tree]);
  const sources = useMemo(() => {
    const openFiles = new Map(tabs.map(tab=>[tab.path,tab.content]));
    return projectFiles.map(n=>({
      path:n.path, content:openFiles.get(n.path)??resources[n.path]
    }));
  },[projectFiles,tabs,resources]);
  const textSources = useMemo(() => sources.filter(source=>isText(source.path)),[sources]);
  function showSearch() { setExplorerOpen(true); setSearchOpen(true); setSearchFocus(value=>value+1); }
  const uploadInput = useRef<HTMLInputElement>(null);
  const zipInput = useRef<HTMLInputElement>(null);
  const [exporting,setExporting] = useState(false);
  const [exported,setExported] = useState('');
  const importButton = <button className={projectMenu?'':'secondary'} onClick={()=>{setProjectMenu(false);zipInput.current?.click()}}><Upload size={16}/>{t('Import from Overleaf (ZIP)')}</button>;
  async function saveProject(folder:boolean) {
    if(!project || exporting)return;
    setProjectMenu(false);
    setExported('');
    setExporting(true);
    try { setExported(await exportProject(project,folder)||''); }
    finally { setExporting(false); }
  }
  const uploadDir = useRef('');
  const layout = useRef<HTMLDivElement>(null);
  const editorTab = tabs.find(t=>t.path===active);
  const automaticEngine = project?.autoEngine !== false;
  const engineLabel = project && (automaticEngine ? t('Auto') : engineNames[project.engine]);
  const lastCompiler = automaticEngine && result?.engine ? t('Last compiler') + ' ' + engineNames[result.engine] : '';
  const hasCompiled = Boolean(result && (result.success || result.log || result.diagnostics.length || result.pdfAvailable));
  const errors = result?.diagnostics.filter(d=>d.severity==='error').length || 0;
  const warnings = result?.diagnostics.filter(d=>d.severity==='warning').length || 0;

  useEffect(()=>{ run(load()); },[]);
  useEffect(()=>{document.documentElement.dataset.theme=theme; localStorage.setItem('latex.theme',theme)},[theme]);
  useEffect(()=>{setExpanded(new Set());setSettings(false)},[project?.id]);
  useEffect(()=>{
    if(!project)return;
    const controller=new AbortController();
    setResources({});
    const files=projectFiles.filter(n=>isText(n.path));
    setLoadingResources(Boolean(files.length));
    Promise.all(files.map(async node=>{
      try {
        const response=await fetch(fileUrl(project.id,node.path),{signal:controller.signal});
        if(response.ok)return [node.path,await response.text()] as const;
      } catch {}
      return undefined;
    })).then(entries=>{
      if(controller.signal.aborted)return;
      setResources(old=>({...Object.fromEntries(entries.filter(entry=>entry!==undefined)),...old}));
      setLoadingResources(false);
    });
    return ()=>controller.abort();
  },[projectFiles,project?.id]);
  useEffect(()=>{
    const keydown=(event: KeyboardEvent)=>{
      if(document.querySelector("dialog[open]")) return;
      if((event.ctrlKey||event.metaKey)&&event.shiftKey&&event.key.toLowerCase()==='f'&&!modal){
        event.preventDefault();event.stopPropagation(); if(!event.repeat)showSearch();
      }
      if((event.ctrlKey||event.metaKey)&&event.key==='Enter'){
        event.preventDefault();event.stopPropagation();
        if(!event.repeat&&!modal) run(compile(event.shiftKey));
      }
      if(event.key==='Escape'&&!modal){setContext(null);setProjectMenu(false);setSettings(false);setInput(null)}
    };
    window.addEventListener('keydown',keydown,true);
    return ()=>window.removeEventListener('keydown',keydown,true);
  },[modal]);

  function toggle(path:string) {
    setExpanded(old=>{const next=new Set(old); next.has(path)?next.delete(path):next.add(path);return next});
  }
  function showCreate(folder:boolean,dir='') {
    setContext(null);
    setInput({title:folder?t('New folder'):t('New file'),value:folder?'':'untitled.tex',action:async value=>{
      await add(join(dir,value),folder);
      if(dir) setExpanded(old=>new Set([...old,dir]));
    }});
  }
  function showUpload(dir='') {
    setContext(null);uploadDir.current=dir;uploadInput.current?.click();
  }
  function drop(event:DragEvent,dir='') {
    event.preventDefault();event.stopPropagation();
    if(event.dataTransfer.files.length){run(upload(event.dataTransfer.files,dir));return}
    const path=event.dataTransfer.getData('application/x-latex-path');
    if(path && path!==dir && !dir.startsWith(path+'/')) run(move(path,join(dir,nameOf(path))));
  }
  function dragResize(event:PointerEvent<HTMLDivElement>,side:'left'|'split'|'logs') {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const el = event.currentTarget;
    const rect=layout.current?.getBoundingClientRect();
    if(!rect)return;
    const onMove=(e:globalThis.PointerEvent)=>{
      if(side==='logs')resizeLogs(height+event.clientY-e.clientY);
      else if(side==='left')setLeft(Math.max(160,Math.min(400,e.clientX-rect.left)));
      else setSplit(Math.max(25,Math.min(75,(e.clientX-rect.left-explorerWidth)/(rect.width-explorerWidth)*100)));
    };
    const cleanup=()=>{el.removeEventListener('pointermove',onMove);el.removeEventListener('pointerup',cleanup);el.removeEventListener('pointercancel',cleanup)};
    el.addEventListener('pointermove',onMove);el.addEventListener('pointerup',cleanup);el.addEventListener('pointercancel',cleanup);
  }
  function openContext(event:React.MouseEvent,node?:FileNode) {
    event.preventDefault();event.stopPropagation();
    setContext({x:Math.min(event.clientX,window.innerWidth-196),y:Math.min(event.clientY,window.innerHeight-252),node});
  }
  function renderTree(nodes:FileNode[],depth=0) {
    return nodes.map(node=>{
      const dir=node.type==='directory'; const unfolded=expanded.has(node.path);
      return <div key={node.path}>
        <button className={'tree-row '+(active===node.path?'selected':'')} style={{paddingLeft:14+depth*15}}
          onClick={()=>dir?toggle(node.path):run(open(node.path))}
          onContextMenu={e=>openContext(e,node)}
          draggable onDragStart={e=>{e.dataTransfer.setData('application/x-latex-path',node.path);e.dataTransfer.effectAllowed='move'}}
          onDragOver={dir?e=>{e.preventDefault();e.stopPropagation()}:undefined} onDrop={dir?e=>drop(e,node.path):undefined}>
          {dir?(unfolded?<ChevronDown size={13}/>:<ChevronRight size={13}/>):<span className="tree-indent"/>}
          {dir?(unfolded?<FolderOpen size={15}/>:<Folder size={15}/>):<FileIcon path={node.path}/>}
          <span className="ellipsis">{node.name}</span>
          {project?.mainFile===node.path&&<CircleDot size={11} className="main-dot"/>}
        </button>
        {dir&&unfolded&&renderTree(node.children||[],depth+1)}
      </div>
    });
  }
  async function submit(action:()=>Promise<unknown>,done:()=>void) {
    setBusy(true);try{await action();done()}catch(e){report(e)}finally{setBusy(false)}
  }
  return <LanguageContext.Provider value={language}><div className="app" onClick={()=>{if(context)setContext(null)}}>
    <header className="topbar">
      <div className="brand"><div className="brand-icon"><BookOpen size={21}/></div><div>LaTeX<span>Studio</span></div></div>
      <div className="header-divider"/>
      <div className="project-wrap" ref={projectWrap}>
        <button className="project-switch" onClick={()=>setProjectMenu(!projectMenu)} aria-expanded={projectMenu} title={t('Switch project')}><Layers size={17}/><span className="ellipsis">{project?.name||t('Projects')}</span><ChevronsUpDown size={14}/></button>
        {projectMenu&&<div className="popover project-popover"><div className="popover-label">{t('YOUR PROJECTS')}</div>
          {projects.map(p=><button key={p.id} onClick={()=>{setProjectMenu(false);run(select(p))}}><Layers size={15}/><span className="ellipsis">{p.name}</span>{p.id===project?.id&&<Check size={15} className="accent"/>}</button>)}
          <div className="menu-divider"/><button onClick={()=>{setProjectMenu(false);setModal(true)}}><Plus size={16}/>{t('New project')}</button>
          {importButton}
          {project&&<>
            <button onClick={()=>{setProjectMenu(false);showUpload()}}><FilePlus2 size={16}/>{t('Upload files')}</button>
            <div className="menu-divider"/>
            {supportsFolderExport&&<button disabled={exporting} onClick={()=>run(saveProject(true))}><FolderOpen size={16}/>{t('Export to folder…')}</button>}
            <button disabled={exporting} onClick={()=>run(saveProject(false))}><Download size={16}/>{t('Download project (ZIP)')}</button>
          </>}
        </div>}
      </div>
      <div className="header-spacer"/>
      {project&&<><span className="save-status">{saving?t('Saving…'):unsaved?t('Unsaved changes'):t('Saved locally')}</span>
        <button className="icon-btn settings-toggle" title={t('Project settings')} onClick={()=>setSettings(!settings)} aria-expanded={settings}><Settings2 size={18}/></button>
        {settings&&<div className="popover settings-popover"><h3>{t('Project settings')}</h3>
          
          <label>{t('Main document')}<select value={project.mainFile} onChange={e=>run(updateProject({mainFile:e.target.value}))}>{!projectFiles.some(n=>n.path===project.mainFile)&&<option>{project.mainFile}</option>}{projectFiles.filter(n=>n.path.endsWith('.tex')).map(n=><option key={n.path}>{n.path}</option>)}</select></label>
          <label className="toggle-label"><span>{t('Auto compile')}</span><input type="checkbox" checked={project.autoCompile} onChange={e=>run(updateProject({autoCompile:e.target.checked}))}/></label>
          {project.autoCompile && <label>{t('Auto compile delay')}<select value={autoCompileDelay} onChange={event=>setAutoCompileDelay(Number(event.target.value))}>
            {autoCompileDelays.map(delay=><option key={delay} value={delay}>{delay} {t('ms')}</option>)}
          </select></label>}
          <label>{t('Open log')}<select value={logMode} onChange={event=>{
            const mode = event.target.value as LogMode;
            localStorage.setItem('latex.logMode',mode);
            useWorkspace.setState({logMode:mode});
          }}><option value="errors">{t('On failure')}</option><option value="warnings">{t('On failure or warnings')}</option><option value="manual">{t('Manually')}</option></select></label>
          <button disabled={compiling} onClick={()=>{setSettings(false);run(compile(true))}}>{t('Compile from scratch')}</button>
          <div className="menu-divider"/><button onClick={()=>{setSettings(false);setInput({title:t('Rename project'),value:project.name,action:v=>updateProject({name:v})})}}>{t('Rename project')}</button>
          <button className="danger" onClick={()=>{if(window.confirm(t('Delete this project and all its files?')))run(deleteProject())}}>{t('Delete project')}</button>
        </div>}</>}
      <select className="language-select" aria-label={t('Interface language')} title={t('Interface language')} value={language} onChange={e=>setLanguage(e.target.value as Language)}><option value="en">EN</option><option value="ru">RU</option></select>
      <button className="icon-btn theme-toggle" title={theme==='light'?t('Use dark theme'):t('Use light theme')} onClick={()=>setTheme(theme==='light'?'dark':'light')}>{theme==='light'?<Moon size={18}/>:<Sun size={18}/>}</button>
    </header>
    {project?<div className="workspace" ref={layout}>
      <aside className={'sidebar'+(explorerOpen?'':' collapsed')} style={{width:explorerWidth}} onDragOver={e=>e.preventDefault()} onDrop={e=>drop(e)}>
        <div className="pane-head">{explorerOpen&&<span>{t('Explorer')}</span>}<button className="icon-btn" title={t('Search project (Ctrl/Cmd + Shift + F)')} aria-label={t('Search project')} aria-pressed={searchOpen} onClick={()=>{if(searchOpen) setSearchOpen(false); else showSearch()}}><Search size={16}/></button><button className="icon-btn" title={t(explorerOpen?'Collapse explorer':'Expand explorer')} aria-label={t(explorerOpen?'Collapse explorer':'Expand explorer')} aria-expanded={explorerOpen} onClick={()=>setExplorerOpen(value=>!value)}>{explorerOpen?<PanelLeftClose size={17}/>:<PanelLeftOpen size={17}/>}</button>{explorerOpen&&<button className="icon-btn" title={t('More file actions')} onClick={e=>openContext(e)}><Ellipsis size={18}/></button>}</div>
        {explorerOpen&&<>{!searchOpen&&<div className="file-toolbar"><span>{t('FILES')}</span><div><button className="icon-btn" title={t('New file')} onClick={()=>showCreate(false)}><FilePlus2 size={17}/></button><button className="icon-btn" title={t('New folder')} onClick={()=>showCreate(true)}><FolderPlus size={17}/></button><button className="icon-btn" title={t('Upload files')} onClick={()=>showUpload()}><Upload size={16}/></button></div></div>}
        {searchOpen?<ProjectSearch key={'search:'+project.id} sources={textSources} focus={searchFocus} loading={loadingResources} onClose={()=>setSearchOpen(false)}/>:<div className="tree" onContextMenu={e=>openContext(e)}>{renderTree(tree)}{!tree.length&&<p>{t('No files yet')}</p>}</div>}
        <ProjectOutline key={'outline:'+project.id} sources={textSources} mainFile={project.mainFile} loading={loadingResources}/>
        <div className="sidebar-bottom"><CircleDot size={12}/><span>{engineLabel}</span><span className="side-tag">{project.autoCompile?t('Auto compile'):t('Manual compile')}</span></div></>}
      </aside>
      {explorerOpen&&<div className="resizer" role="separator" aria-label={t('Resize file explorer')} onPointerDown={e=>dragResize(e,'left')}/>}
      <section ref={editorColumn} className="editor-column" style={{flex:split+' 1 0'}}>
        <div className="editor-header">
        <div className="tabs" role="tablist">{tabs.map(tab=><div key={tab.path} className={'tab '+(tab.path===active?'active':'')}><button role="tab" aria-selected={tab.path===active} title={tab.path} onClick={()=>run(open(tab.path))}><FileIcon path={tab.path}/><span className="ellipsis">{nameOf(tab.path)}</span></button><button className="tab-close" title={t('Close tab')} onClick={()=>close(tab.path)}><X size={14}/></button></div>)}</div>
        <div className="breadcrumb" title={active}>{active?active.split('/').map((part,i)=><span key={i}>{i>0&&<ChevronRight size={12}/>} {part}</span>):t('Source editor')}</div>
        {editorTab?.content!==undefined&&<button className="icon-btn history-btn" title={t('Version history')} aria-label={t('Version history')} onClick={()=>setHistoryOpen(true)}><History size={16}/></button>}
        </div>
        <div className="editor-body">{editorTab?isText(active)?<Suspense fallback={null}><EditorPane key={project.id+":"+active} path={active} value={editorTab.content||''} onChange={v=>{edit(active,v);setResources(old=>({...old,[active]:v}))}} theme={theme} fontSize={editorZoom} setFontSize={setEditorZoom} resources={sources} onPdf={(line,column)=>setPdfJump({path:active,line,column,revision,projectId:project.id})} diagnostics={diagnosticsCurrent ? result?.diagnostics : undefined} jump={jump}/></Suspense>:<div className="asset-preview">{isImage(active)&&<img alt={nameOf(active)} src={fileUrl(project.id,active)}/>}<File size={24}/><span>{nameOf(active)}</span><a className="secondary" download={nameOf(active)} href={fileUrl(project.id,active)}><Download size={15}/>{t('Download file')}</a></div>:<div className="empty-editor"><FileCode size={32}/><p>{t('Select a file to begin editing')}</p></div>}</div>
        {logOpen&&<div className="resizer logs-resizer" role="separator" aria-orientation="horizontal" tabIndex={0}
          aria-label={t('Resize problems and logs')} aria-valuemin={80} aria-valuemax={maxHeight} aria-valuenow={height}
          onPointerDown={e=>dragResize(e,'logs')} onKeyDown={e=>{
            if(e.key==='ArrowUp'||e.key==='ArrowDown'){e.preventDefault();resizeLogs(height+(e.key==='ArrowUp'?16:-16))}
          }}/>}
        <div className="logs"><button className="logs-head" onClick={()=>useWorkspace.setState({logOpen:!logOpen})} aria-expanded={logOpen}><span>{logOpen?<ChevronDown size={15}/>:<ChevronRight size={15}/>} {t('Problems & logs')}</span>{result?.durationMs!==undefined&&<span className="build-stats" title={t('Last build time and cache hits since server start')}>{result.durationMs} {t('ms')} · {t('Cache')} {result.hits}/{result.builds}</span>}<span className="log-count error-count"><AlertCircle size={14}/>{errors}</span><span className="log-count warning-count"><AlertTriangle size={14}/>{warnings}</span></button>
          {logOpen&&<div className="logs-content" style={{height}}><div className="log-tabs"><button className={!rawLog?'active':''} onClick={()=>setRawLog(false)}>{t('Problems')}</button><button className={rawLog?'active':''} onClick={()=>setRawLog(true)}>{t('Output')}</button>{rawLog&&result?.logAvailable&&<a className="log-download" href={base(project.id)+'/log/raw'} download="compilation.log"><Download size={14}/>{t('Download full log')}</a>}</div>
          {rawLog?<>{result?.logTruncated&&<p className="log-note">{t('Showing the end of the log. Download the full log for all output.')}</p>}<pre>{result?.log||t('No compilation output.')}</pre></>:result?.diagnostics.length?result.diagnostics.map((d,i)=><button key={i} className="diagnostic" onClick={()=>{if(d.file)run(open(d.file,d.line))}}>{d.severity==='error'?<AlertCircle size={16} className="error-count"/>:<AlertTriangle size={16} className="warning-count"/>}<span>{d.message}<small>{d.file}{d.line?':'+d.line:''}</small></span></button>):<div className="log-empty">{hasCompiled?<><Check size={15}/> {t('No problems')}</>:t('Compile to check for problems.')}</div>}</div>}
        </div>
      </section>
      <div className="resizer" role="separator" aria-label={t('Resize editor and preview')} onPointerDown={e=>dragResize(e,'split')}/>
      <section className="preview-column" style={{flex:(100-split)+' 1 0'}}><PdfPane jump={pdfJump} url={result?.pdfAvailable?base(project.id)+'/pdf':null} revision={revision} projectId={project.id} theme={theme} compileControls={<div className="compile-group">
        <button className="primary compile-btn" title={t('Compile (Ctrl/Cmd + Enter; Shift for full rebuild)')} onClick={event=>run(compile(event.shiftKey))} disabled={compiling}><Play size={15} fill="currentColor"/>{t(compiling?'Compiling…':'Compile')}</button>
        <select className="engine-select" aria-label={t('Compiler')} title={t('Compiler')} value={automaticEngine ? 'auto' : project.engine} disabled={compiling} onChange={e=>run(updateProject(e.target.value==='auto'?{autoEngine:true}:{engine:e.target.value as Project['engine'],autoEngine:false}))}><option value="auto">{t('Auto')}</option>{Object.entries(engineNames).map(([engine,label])=><option key={engine} value={engine}>{label}</option>)}</select>
      </div>}/></section>
    </div>:<div className="welcome"><div className="brand-icon big"><BookOpen size={32}/></div><h1>{t('Your LaTeX workspace')}</h1><p>{t('Create a project and start writing.')}</p><button className="primary" onClick={()=>{setModal(true)}}><Plus size={17}/>{t('New project')}</button>{importButton}</div>}
    <footer><span><span className="status-dot"/> {t('Local workspace')} <UpdateStatus/></span><span>{compiling?t('Compiling…'):hasCompiled?result?.success?t(result.cacheHit?'Compilation successful (cached)':'Compilation successful'):t('Compilation failed'):t('Ready')}{engineLabel&&' · '+engineLabel}{lastCompiler&&' · '+lastCompiler}</span></footer>
    <input type="file" accept=".zip,application/zip" hidden ref={zipInput} onChange={e=>{
      const file=e.target.files?.[0];
      e.target.value='';
      if(file)setInput({title:t('Import from Overleaf (ZIP)'),value:file.name.replace(/\.zip$/i,''),action:name=>importProject(name,file)});
    }}/>
    {(exporting||exported)&&<div role="status" className="toast export-status">{exporting?t('Exporting…'):<><Check size={16}/><span>{t('Saved to folder')} {exported}</span><button className="icon-btn" title={t('Close')} onClick={()=>setExported('')}><X size={16}/></button></>}</div>}
    <input type="file" multiple ref={uploadInput} hidden onChange={e=>{if(e.target.files)run(upload(e.target.files,uploadDir.current));e.target.value=''}}/>
    {context&&<div className="popover context-menu" style={{left:context.x,top:context.y}} onClick={e=>e.stopPropagation()}>{(()=>{const n=context.node; const dir=n?.type==='directory'?n.path:'';return <>
      <button onClick={()=>showCreate(false,dir)}><FilePlus2 size={15}/>{t('New file')}</button><button onClick={()=>showCreate(true,dir)}><FolderPlus size={15}/>{t('New folder')}</button><button onClick={()=>showUpload(dir)}><Upload size={15}/>{t('Upload files')}</button>
      {n&&<><div className="menu-divider"/><button onClick={()=>{setContext(null);setInput({title:t('Rename')+' '+n.name,value:n.name,action:v=>move(n.path,join(n.path.split('/').slice(0,-1).join('/'),v))})}}>{t('Rename')}</button>
      <button onClick={()=>{setContext(null);setInput({title:t('Move')+' '+n.name,value:n.path,action:v=>move(n.path,v)})}}>{t('Move to…')}</button>
      {n.type==='file'&&n.path.endsWith('.tex')&&<button onClick={()=>{setContext(null);run(updateProject({mainFile:n.path}))}}>{t('Set as main document')}</button>}
      <button className="danger" onClick={()=>{setContext(null);if(window.confirm(t('Delete')+' '+n.path+'?'))run(remove(n.path))}}>{t('Delete')}</button></>}</>})()}</div>}
    <Suspense fallback={null}>
      {historyOpen&&project&&editorTab?.content!==undefined&&<HistoryDialog key={project.id+':'+active} id={project.id} path={active} current={editorTab.content} onClose={()=>setHistoryOpen(false)} onRestore={text=>{edit(active,text,true);setResources(old=>({...old,[active]:text}))}}/>}
      {modal&&<NewProjectDialog onClose={()=>setModal(false)} theme={theme} fontSize={editorZoom} setFontSize={setEditorZoom}/>}
    </Suspense>
    {input&&<div className="overlay" onClick={()=>setInput(null)}><form className="modal small-modal" onClick={e=>e.stopPropagation()} onSubmit={e=>{e.preventDefault();void submit(()=>input.action(input.value.trim()),()=>setInput(null))}}><div className="modal-head"><h2>{input.title}</h2><button type="button" className="icon-btn" title={t('Close')} onClick={()=>setInput(null)}><X size={20}/></button></div><input autoFocus required value={input.value} onChange={e=>setInput({...input,value:e.target.value})}/><div className="modal-actions"><button type="button" className="secondary" onClick={()=>setInput(null)}>{t('Cancel')}</button><button className="primary" disabled={busy||!input.value.trim()}>{t('Save')}</button></div></form></div>}
    {error&&<div className="toast"><AlertCircle size={18}/><span>{t(error)}</span><button className="icon-btn" title={t('Dismiss error')} onClick={()=>useWorkspace.setState({error:''})}><X size={16}/></button></div>}
  </div></LanguageContext.Provider>;
}
