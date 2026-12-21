import { initialLanguage, translate } from './i18n';
import { create } from 'zustand';

export type Engine = 'xelatex' | 'pdflatex' | 'lualatex' | 'latex';
export type Project = { id: string; name: string; mainFile: string; engine: Engine; autoEngine: boolean; autoCompile: boolean };
export type FileNode = { name: string; path: string; type: 'file' | 'directory'; children?: FileNode[] };
export type Diagnostic = { severity: 'error' | 'warning'; message: string; file?: string; line?: number };
export type CompileResult = { success: boolean; diagnostics: Diagnostic[]; log: string; logAvailable: boolean; logTruncated: boolean; pdfAvailable: boolean; cacheHit?: boolean; durationMs?: number; builds?: number; hits?: number; engine?: Engine };
type Tab = { path: string; content?: string };
export type LogMode = 'errors' | 'warnings' | 'manual';
const savedMode = localStorage.getItem('latex.logMode');
export const autoCompileDelays = [500, 1000, 1400, 2000];
const savedDelay = Number(localStorage.getItem('latex.autoCompileDelay'));
type State = { autoCompileDelay: number; logMode: LogMode; logOpen: boolean; projects: Project[]; project: Project | null; tree: FileNode[]; tabs: Tab[]; active: string; result: CompileResult | null; diagnosticsCurrent: boolean; revision: number; compiling: boolean; saving: number; unsaved:boolean; error: string; jump?: {line:number;column?:number;length?:number;token:number} };

export const useWorkspace = create<State>(() => ({
  autoCompileDelay: autoCompileDelays.includes(savedDelay) ? savedDelay : autoCompileDelays[0],
  logMode: savedMode === 'warnings' || savedMode === 'manual' ? savedMode : 'errors',
  logOpen: false, projects: [], project: null, tree: [], tabs: [], active: '', result: null, diagnosticsCurrent: false, revision: 0, compiling: false, saving: 0, unsaved:false, error: '',
}));

const state = useWorkspace.getState;
const set = useWorkspace.setState;
export const base = (id: string) => '/api/projects/' + encodeURIComponent(id);
export const fileUrl = (id: string, path: string) => base(id) + '/file?path=' + encodeURIComponent(path);
export async function request(url: string, options?: RequestInit) {
  const response = await fetch(url, options);
  if (!response.ok) {
    const message = await response.text();
    try { throw new Error(JSON.parse(message).error || message); }
    catch (error) { if (error instanceof SyntaxError) throw new Error(message || response.statusText); throw error; }
  }
  return response;
}
export async function json<T>(url: string, options?: RequestInit): Promise<T> {
  return (await request(url, options)).json();
}
export const body = (method: string, data: unknown): RequestInit => ({method, headers: {'Content-Type':'application/json'}, body: JSON.stringify(data)});
export const isText = (path: string) => /\.(tex|bib|sty|cls|txt|md|log|csv|json|xml|cfg|def|bst|tikz|dat|latex|ltx|svg)$/i.test(path);
export const isImage = (path: string) => /\.(png|jpe?g|gif|webp|svg|bmp|ico)$/i.test(path);
export const flatten = (nodes: FileNode[]): FileNode[] => nodes.flatMap(n => [n, ...flatten(n.children || [])]);
export const report = (error: unknown) => set({error: error instanceof Error ? error.message : String(error)});

type Pending = { id: string; path: string; content: string; timer?: number };
const pending = new Map<string, Pending>();
let saveChain = Promise.resolve();
let autoTimer: number | undefined;
let sourceVersion = 0;
const staleProjects = new Set<string>();
function invalidateDiagnostics() {
  sourceVersion++;
  const id = state().project?.id;
  if(id) staleProjects.add(id);
  set({diagnosticsCurrent:false});
}
const key = (id: string, path: string) => id + '\0' + path;

export async function flush(id?: string) {
  const writes = [...pending.entries()].filter(([, p]) => !id || p.id === id);
  writes.forEach(([k,p]) => { window.clearTimeout(p.timer); pending.delete(k); });
  const task = saveChain.then(async () => {
    for (let index = 0; index < writes.length; index++) {
      const [k,p] = writes[index];
      try { await request(fileUrl(p.id,p.path), {method:'PUT',body:p.content,headers:{'Content-Type':'text/plain; charset=utf-8'}}); }
      catch (error) { for (const [retryKey,retry] of writes.slice(index)) if(!pending.has(retryKey)) pending.set(retryKey,retry); report(error); throw error; }
    }
  });
  saveChain = task.catch(() => {});
  set(s => ({saving: s.saving + writes.length}));
  try { await task; }
  finally { set(s => ({saving: s.saving - writes.length,unsaved:pending.size>0})); }
}
export function edit(path: string, content: string, saved = false) {
  const id = state().project?.id;
  if (!id) return;
  invalidateDiagnostics();
  set(s => ({tabs: s.tabs.map(t => t.path === path ? {...t,content} : t),unsaved:!saved || pending.size>0}));
  if (!saved) {
    const k = key(id,path);
    window.clearTimeout(pending.get(k)?.timer);
    pending.set(k, {id,path,content,timer:window.setTimeout(() => {void flush(id).catch(report)}, 500)});
  }
  scheduleAutoCompile();
}
function cancelAutoCompile() {
  window.clearTimeout(autoTimer);
  autoTimer = undefined;
}
function scheduleAutoCompile() {
  cancelAutoCompile();
  const {project, autoCompileDelay} = state();
  if (!project?.autoCompile) return;
  const auto = () => {
    autoTimer = undefined;
    if (state().project?.id !== project.id || !state().project?.autoCompile) return;
    if (state().compiling) autoTimer = window.setTimeout(auto,500);
    else void compile(false, true);
  };
  autoTimer = window.setTimeout(auto,autoCompileDelay);
}
export function setAutoCompileDelay(delay: number) {
  if (!autoCompileDelays.includes(delay)) return;
  localStorage.setItem('latex.autoCompileDelay',String(delay));
  set({autoCompileDelay:delay});
  if (autoTimer !== undefined) scheduleAutoCompile();
}
export async function open(path: string, line?: number, column?: number, stillCurrent = () => true, length?: number) {
  const id = state().project?.id;
  if (!id || !stillCurrent()) return;
  if (state().tabs.some(t => t.path === path)) {
    set({active:path, jump: line ? {line,column,length,token:Date.now()} : undefined});
    return;
  }
  await flush(id);
  const content = isText(path) ? await (await request(fileUrl(id,path))).text() : undefined;
  if (state().project?.id === id && stillCurrent()) set(s => ({
    tabs: s.tabs.some(t=>t.path===path) ? s.tabs : [...s.tabs,{path,content}], active:path,
    jump: line ? {line,column,length,token:Date.now()} : undefined,
  }));
}
export function close(path: string) {
  const {tabs,active} = state();
  const index = tabs.findIndex(t=>t.path===path);
  const next = tabs.filter(t=>t.path!==path);
  set({tabs:next,active:active===path ? next[Math.max(0,index-1)]?.path || '' : active, jump: active===path ? undefined : state().jump});
}
let selection = 0;
export async function select(project: Project) {
  const ticket = ++selection;
  cancelAutoCompile();
  await flush(state().project?.id);
  if (ticket !== selection) return;
  set({project,logOpen:false,tree:[],tabs:[],active:'',result:null,diagnosticsCurrent:false,jump:undefined,compiling:false});
  localStorage.setItem('latex.project',project.id);
  const [tree,result] = await Promise.all([
    json<FileNode[]>(base(project.id)+'/tree'),
    json<CompileResult>(base(project.id)+'/log').catch(()=>null),
  ]);
  if (ticket !== selection) return;
  set({tree,result,diagnosticsCurrent:!staleProjects.has(project.id),revision:Date.now()});
  if (flatten(tree).some(n=>n.path===project.mainFile)) await open(project.mainFile);
}
export async function load() {
  const projects = await json<Project[]>('/api/projects');
  set({projects});
  const project = projects.find(p=>p.id===localStorage.getItem('latex.project')) || projects[0];
  if(project) await select(project);
}
export async function createProject(name: string, template: string) {
  const project = await json<Project>('/api/projects',body('POST',{name,template}));
  set(s=>({projects:[...s.projects,project]}));
  await select(project);
}
export async function importProject(name: string, file: File) {
  const project = await json<Project>('/api/projects/import?name='+encodeURIComponent(name), {method:'POST',body:file});
  set(s=>({projects:[...s.projects,project]}));
  await select(project);
}

const pickDirectory = (window as Window & {
  showDirectoryPicker?: (options:{mode:'readwrite'})=>Promise<FileSystemDirectoryHandle>
}).showDirectoryPicker?.bind(window);
export const supportsFolderExport = !!pickDirectory;

async function ensureAbsent(parent:FileSystemDirectoryHandle, name:string) {
  try { await parent.getFileHandle(name); }
  catch(error) {
    if(error instanceof DOMException && error.name==='NotFoundError') return;
    if(!(error instanceof DOMException && error.name==='TypeMismatchError')) throw error;
  }
  throw new Error('Такое имя уже занято');
}

export async function exportProject(project:Project, toFolder=false) {
  let parent:FileSystemDirectoryHandle|undefined;
  if(toFolder && pickDirectory) {
    try { parent = await pickDirectory({mode:'readwrite'}); }
    catch(error) {
      if(error instanceof DOMException && error.name==='AbortError') return;
      throw error;
    }
  }
  await flush(project.id);
  if([...pending.values()].some(p=>p.id===project.id)) await flush(project.id);
  if(!parent) {
    const link = document.createElement('a');
    link.href = base(project.id)+'/archive';
    link.download = project.name+'.zip';
    link.click();
    return;
  }
  async function copy(dir:FileSystemDirectoryHandle, nodes:FileNode[]) {
    for(const node of nodes) {
      await ensureAbsent(dir,node.name);
      if(node.type==='directory') {
        await copy(await dir.getDirectoryHandle(node.name,{create:true}),node.children||[]);
      } else {
        const {body} = await request(fileUrl(project.id,node.path));
        if(!body) throw new Error('Не удалось выполнить операцию');
        const file = await dir.getFileHandle(node.name,{create:true});
        await body.pipeTo(await file.createWritable());
      }
    }
  }
  const nodes = await json<FileNode[]>(base(project.id)+'/tree');
  await ensureAbsent(parent,project.name);
  const folder = await parent.getDirectoryHandle(project.name,{create:true});
  try { await copy(folder,nodes); }
  catch(error) {
    throw new Error('Экспорт прерван. В созданной папке могут быть не все файлы.', {cause:error});
  }
  return project.name;
}
export async function updateProject(update: Partial<Project>) {
  const id = state().project?.id;
  if (!id) return;
  if(update.name !== undefined) await flush(id);
  const project = await json<Project>(base(id),body('PATCH',update));
  if (state().project?.id === id && !project.autoCompile) cancelAutoCompile();
  if(state().project?.id===id && (update.engine !== undefined || update.autoEngine !== undefined || update.mainFile !== undefined)) {
    invalidateDiagnostics();
  }
  if(state().project?.id===id) localStorage.setItem('latex.project',project.id);
  set(s=>({project:s.project?.id===id?project:s.project,projects:s.projects.map(p=>p.id===id?project:p),compiling:project.id!==id&&s.project?.id===id?false:s.compiling}));
}
export async function deleteProject() {
  const id = state().project?.id;
  if (!id) return;
  await flush(id);
  await request(base(id),{method:'DELETE'});
  const projects = state().projects.filter(p=>p.id!==id);
  set({projects,project:null,tabs:[],tree:[],active:'',result:null,diagnosticsCurrent:false});
  if(projects[0]) await select(projects[0]);
}
async function refresh(id: string) {
  const tree = await json<FileNode[]>(base(id)+'/tree');
  if(state().project?.id===id) set({tree});
}
export async function add(path: string, folder: boolean) {
  const id = state().project?.id;
  if(!id) return;
  if(folder) await request(base(id)+'/folder',body('POST',{path}));
  else {
    if(flatten(state().tree).some(n=>n.path===path)) throw new Error('A file with that name already exists.');
    await request(fileUrl(id,path),{method:'PUT',body:''});
  }
  if(state().project?.id===id) invalidateDiagnostics();
  await refresh(id);
  if(!folder) await open(path);
}
export async function move(path: string,newPath: string) {
  const id = state().project?.id;
  if(!id || path===newPath) return;
  await flush(id);
  await request(base(id)+'/entry',body('PATCH',{path,newPath}));
  if(state().project?.id===id) invalidateDiagnostics();
  const rename = (p:string) => p===path || p.startsWith(path+'/') ? newPath+p.slice(path.length) : p;
  if(state().project?.id===id) set(s=>({tabs:s.tabs.map(t=>({...t,path:rename(t.path)})),active:rename(s.active)}));
  const projects = await json<Project[]>('/api/projects');
  set(s=>({projects,project:projects.find(p=>p.id===s.project?.id)||null}));
  await refresh(id);
}
export async function remove(path: string) {
  const id=state().project?.id;
  if(!id) return;
  await flush(id);
  await request(base(id)+'/entry?path='+encodeURIComponent(path),{method:'DELETE'});
  if(state().project?.id===id) {
    invalidateDiagnostics();
    for(const t of state().tabs) if(t.path===path || t.path.startsWith(path+'/')) close(t.path);
  }
  const projects=await json<Project[]>('/api/projects');
  set(s=>({projects,project:projects.find(p=>p.id===s.project?.id)||null}));
  await refresh(id);
}
export async function upload(files: FileList | File[],directory='') {
  const id=state().project?.id;
  if(!id) return;
  await flush(id);
  for(const file of Array.from(files)) {
    const path=(directory ? directory+'/' : '')+file.name;
    if(flatten(state().tree).some(n=>n.path===path) && !window.confirm(translate(initialLanguage(),'Replace')+' '+path+'?')) continue;
    await request(fileUrl(id,path),{method:'PUT',body:file,headers:{'Content-Type':'application/octet-stream'}});
    if(state().project?.id===id) invalidateDiagnostics();
  }
  await refresh(id);
}
export async function compile(force = false, automatic = false) {
  const id = state().project?.id;
  if(!id || state().compiling) return;
  cancelAutoCompile();
  const version = sourceVersion;
  const ticket = selection;
  set({compiling:true,error:'',diagnosticsCurrent:false});
  try {
    await flush(id);
    if (ticket !== selection || state().project?.id !== id) return;
    if (automatic && (version !== sourceVersion || !state().project?.autoCompile)) return;
    // A concurrent autosave can put failed writes back in the queue while flush waits.
    if (version === sourceVersion && [...pending.values()].some(p => p.id === id)) return;
    const result = await json<CompileResult>(base(id)+'/compile'+(force?'?force=1':''),{method:'POST'});
    if(state().project?.id===id && ticket===selection) {
      const diagnosticsCurrent = version===sourceVersion;
      if(diagnosticsCurrent) staleProjects.delete(id);
      set(s=>({
        result, diagnosticsCurrent,
        logOpen: s.logOpen || (diagnosticsCurrent && s.logMode !== 'manual' &&
          (!result.success || (s.logMode === 'warnings' && result.diagnostics.some(d=>d.severity==='warning')))),
        revision: result.success && (!result.cacheHit || !s.result?.pdfAvailable) ? Date.now() : s.revision,
      }));
    }
  } catch(error) { report(error); }
  finally { if(state().project?.id===id && ticket===selection) set({compiling:false}); }
}
window.addEventListener('beforeunload',event=>{
  if(pending.size || state().saving) { event.preventDefault(); event.returnValue=''; }
});
