import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

test('only a current failed build opens logs and only new output refreshes the PDF', async t => {
  const vite = await createServer({
    root: fileURLToPath(new URL('../', import.meta.url)), configFile: false,
    server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  globalThis.window = { addEventListener() {}, clearTimeout, setTimeout }
  globalThis.localStorage = { getItem() {}, setItem() {} }
  const { compile, edit, select, useWorkspace } = await vite.ssrLoadModule('/src/store.ts')
  const { getState, setState } = useWorkspace
  const failed = { success: false, pdfAvailable: true, diagnostics: [{ severity: 'error' }] }
  let result = failed
  globalThis.fetch = async url => Response.json(url.endsWith('/tree') ? [] : result)
  await select({ id: 'example', mainFile: 'main.tex' })
  assert.equal(getState().logOpen, false)
  setState({ revision: 1 })
  result = { success: true, pdfAvailable: true, diagnostics: [{ severity: 'warning' }] }
  await compile()
  assert.equal(getState().logOpen, false)
  assert.notEqual(getState().revision, 1)
  setState({logMode:'warnings'})
  await compile()
  assert.equal(getState().logOpen,true)
  setState({logOpen:false,logMode:'manual'})
  const warning = result
  result = failed
  await compile()
  assert.equal(getState().logOpen,false)
  setState({logMode:'errors'})
  result = warning
  setState({ revision: 2 })
  result = { ...result, cacheHit: true }
  await compile()
  assert.equal(getState().revision, 2)
  result = failed
  const pending = compile()
  edit('main.tex', 'changed')
  await pending
  assert.equal(getState().logOpen, false)
  await compile()
  assert.equal(getState().logOpen, true)
  assert.equal(getState().revision, 2)
  result = { success: true, pdfAvailable: true, diagnostics: [] }
  await compile()
  assert.equal(getState().logOpen, true)
})

test('auto compile debounces edits, respects delay and never builds after a failed save', async t => {
  const vite = await createServer({
    root: fileURLToPath(new URL('../', import.meta.url)), configFile: false,
    server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const timers = new Map()
  globalThis.window = {
    addEventListener() {},
    setTimeout(fn, ms) { timers.set(fn, ms); return fn },
    clearTimeout(fn) { timers.delete(fn) },
  }
  const storage = new Map([['latex.autoCompileDelay', 'invalid']])
  globalThis.localStorage = { getItem: key => storage.get(key), setItem: (key,value) => storage.set(key,value) }
  const { compile, edit, setAutoCompileDelay, useWorkspace } = await vite.ssrLoadModule('/src/store.ts')
  useWorkspace.setState({project:{id:'example', autoCompile:true}})
  const calls = []
  let fail = true
  globalThis.fetch = async (url, options) => {
    calls.push(options.method)
    if (fail && options.method === 'PUT') throw new Error('save failed')
    return Response.json({success:true, diagnostics:[]})
  }
  edit('main.tex','a')
  edit('main.tex','ab')
  assert.deepEqual([...timers.values()], [500,500])
  for (const fn of timers.keys()) { timers.delete(fn); fn() }
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(calls,['PUT'])
  assert.equal(useWorkspace.getState().unsaved,true)
  fail = false
  edit('main.tex','abc')
  setAutoCompileDelay(1400)
  assert.equal(storage.get('latex.autoCompileDelay'),'1400')
  assert.deepEqual([...timers.values()], [500,1400])
  await compile(true)
  assert.equal(timers.size,0)
  assert.deepEqual(calls,['PUT','PUT','POST'])
  edit('main.tex','abcd')
  for (const fn of timers.keys()) { timers.delete(fn); fn() }
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(calls,['PUT','PUT','POST','PUT','POST'])
  edit('main.tex','saving')
  for (const fn of timers.keys()) { timers.delete(fn); fn() }
  edit('main.tex','newer')
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(calls.slice(5),['PUT'])
  for (const fn of timers.keys()) { timers.delete(fn); fn() }
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(calls.slice(5),['PUT','PUT','POST'])
})

test('line comparison, bibliography fields, keys and references', async t => {
  const vite = await createServer({
    root: fileURLToPath(new URL('../', import.meta.url)), configFile: false,
    server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  globalThis.window = { addEventListener() {}, clearTimeout, setTimeout }
  globalThis.localStorage = { getItem() {} }
  const { diff } = await vite.ssrLoadModule('/src/HistoryDialog.tsx')
  assert.deepEqual(diff('A\nB\nC','A\nX\nC'),['  A','- B','+ X','  C'])
  assert.deepEqual(diff('A\nB','A\nC\nB'),['  A','+ C','  B'])
  const { completionSource } = await vite.ssrLoadModule('/src/EditorPane.tsx')
  const { CompletionContext } = await import('@codemirror/autocomplete')
  const { EditorState } = await import('@codemirror/state')
  const resources = [
    {path:'chapter.tex',content:'\\label{first}\n% \\label{hidden}\n\\bibitem{manual}'},
    {path:'library.bib',content:'@article{key,\n% @book{hidden,\n@comment{ignore,}'},
  ]
  function complete(doc,path='main.tex') {
    const context = new CompletionContext(EditorState.create({doc}),doc.length,false)
    const result = completionSource(resources,context,path)
    return {from:result.from,labels:result.options.map(item=>item.label)}
  }
  assert.ok(complete('@ar','library.bib').labels.includes('@article'))
  assert.ok(complete('  aut','library.bib').labels.includes('author'))
  assert.deepEqual(complete('\\Cref{').labels,['first'])
  const doc = '\\parencite[a][b]{manual, ke'
  assert.deepEqual(complete(doc),{from:doc.length-2,labels:['key']})
  assert.deepEqual(complete('\\bibliography{').labels,['library'])
})
