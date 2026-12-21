import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { once } from 'node:events'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'editor-test-'))
process.env.PROJECTS_DIR = dir
const { default: app } = await import('../dist/index.js')
const { diagnostics, pdfLocation } = await import('../dist/compile.js')
const server = app.listen(0, '127.0.0.1')
await once(server, 'listening')
const addr = server.address()
assert.ok(addr && typeof addr !== 'string')
const base = 'http://127.0.0.1:' + addr.port + '/api/projects'
after(() => {
  server.close()
  fs.rmSync(dir, {recursive: true, force: true})
})

function request(url, method, data) {
  return fetch(base + url, {method, headers: {'Content-Type': 'application/json'}, body: JSON.stringify(data)})
}

test('project lifecycle, binary data and path confinement', async () => {
  const response = await request('', 'POST', {name:'Тест', template:'russian'})
  assert.equal(response.status, 201)
  const p = await response.json()
  const url = '/' + p.id
  assert.equal(p.engine, 'xelatex')
  assert.equal((await request('', 'POST', {name: 'Тест'})).status, 409)
  assert.equal((await request('', 'POST', {name:'../outside'})).status, 400)
  const main = await (await fetch(base + url + '/file?path=main.tex')).text()
  assert.match(main, /Теорема Пифагора/)
  assert.match(main, /backend=biber/)
  assert.equal((await request(url + '/folder', 'POST', {path:'img'})).status, 201)
  const bytes = Buffer.from([0,255,42])
  const file = base + url + '/file?path=img/fig.png'
  assert.equal((await fetch(file, {method:'PUT',body:bytes})).status, 204)
  assert.deepEqual(Buffer.from(await (await fetch(file)).arrayBuffer()), bytes)
  for (const bad of ['../test', 'img/../../a', '.editor.json', '.git/config', 'C:\\abc', '/etc/passwd']) {
    assert.equal((await fetch(base + url + '/file?path=' + encodeURIComponent(bad), {method:'PUT', body:'bad'})).status, 400)
  }
  fs.symlinkSync(dir, path.join(dir,'Тест','link'), 'junction')
  assert.equal((await fetch(base + url + '/file?path=link/test')).status,400)
  const files = await (await fetch(base + url + '/tree')).json()
  assert.deepEqual(files.map((item) => item.path), ['img','main.tex','references.bib'])
  assert.equal((await request(url + '/entry','PATCH',{path:'main.tex',newPath:'doc.tex'})).status,204)
  const renamed = await (await request(url,'PATCH',{name:'New',engine:'pdflatex'})).json()
  assert.equal(renamed.mainFile,'doc.tex')
  assert.equal(renamed.engine,'pdflatex')
  for (const engine of ['latex', 'lualatex']) {
    assert.equal((await request('/'+renamed.id,'PATCH',{engine})).status,200)
    assert.equal((await (await fetch(base)).json())[0].engine,engine)
  }
  for (const engine of ['toString', ['latex'], '-shell-escape']) {
    assert.equal((await request('/'+renamed.id,'PATCH',{engine})).status,400)
  }
  assert.equal((await request('/'+renamed.id,'DELETE')).status,204)
  assert.deepEqual(await (await fetch(base)).json(), [])
})

test('stream uploads over 50 MiB and replace with an empty file', async () => {
  const p = await (await request('', 'POST', {name:'Upload'})).json()
  const url = '/' + p.id
  const file = base + url + '/file?path=sub/data.bin'
  async function* chunks() {
    const chunk = Buffer.alloc(1024 * 1024, 42)
    for (let i = 0; i < 51; i++) yield chunk
  }
  assert.equal((await fetch(file, {method:'PUT', body: chunks(), duplex:'half'})).status, 204)
  const saved = path.join(dir, p.name, 'sub/data.bin')
  assert.equal(fs.statSync(saved).size, 51 * 1024 * 1024)
  assert.equal((await fetch(file, {method:'PUT'})).status, 204)
  assert.equal(fs.statSync(saved).size, 0)
  await request(url, 'DELETE')
})

test('custom and edited templates persist and copy files into new projects', async t => {
  const url = base.replace('/projects', '/templates')
  const save = (suffix, method, data) => fetch(url + suffix, {method, headers:{'Content-Type':'application/json'}, body:JSON.stringify(data)})
  t.after(() => fs.rmSync(path.join(dir,'.templates','russian.json'),{force:true}))
  const templates = await (await fetch(url)).json()
  assert.equal(templates.length, 6)
  const russian = templates.find(item=>item.id==='russian')
  assert.ok(russian.files.some(file=>file.path==='references.bib'))
  assert.equal(russian.description,null)
  const original = await (await request('', 'POST', {name:'Before edit',template:'russian'})).json()
  const {description: _description, mainFile: _mainFile, ...legacyRussian} = russian
  fs.mkdirSync(path.join(dir,'.templates'),{recursive:true})
  fs.writeFileSync(path.join(dir,'.templates','russian.json'),JSON.stringify(legacyRussian))
  assert.equal((await (await fetch(url)).json()).find(item=>item.id==='russian').description,null)
  assert.equal((await (await fetch(url)).json()).find(item=>item.id==='russian').mainFile,'main.tex')
  const edited = {...russian,description:'Описание шаблона',files:russian.files.map(file=>file.path==='main.tex'?{...file,content:'changed'}:file)}
  assert.equal((await (await save('/russian', 'PUT', edited)).json()).description,edited.description)
  assert.equal((await (await fetch(url)).json()).find(item=>item.id==='russian').description,edited.description)
  const custom = {name:'My template',description:'My description',files:[{path:'main.tex',content:'custom'},{path:'chapters/intro.tex',content:'intro'}]}
  const response = await save('', 'POST', custom)
  assert.equal(response.status,201)
  const {id,description} = await response.json()
  assert.equal(description,custom.description)
  t.after(() => fs.rmSync(path.join(dir,'.templates',id+'.json'),{force:true}))
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir,'.templates',id+'.json'),'utf8')).files,custom.files)
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'.templates',id+'.json'),'utf8')).description,custom.description)
  assert.deepEqual((await (await fetch(url)).json()).find(item=>item.id===id).files,custom.files)
  for (const [name,template] of [['After edit','russian'],['Custom copy',id]]) {
    assert.equal((await request('', 'POST', {name,template})).status,201)
  }
  assert.equal(fs.readFileSync(path.join(dir,'After edit','main.tex'),'utf8'),'changed')
  assert.equal(fs.readFileSync(path.join(dir,'After edit','references.bib'),'utf8'),russian.files[1].content)
  assert.equal(fs.readFileSync(path.join(dir,'Custom copy','chapters','intro.tex'),'utf8'),'intro')
  const updated = {...custom,name:'Renamed template',description:'Updated description',files:custom.files.map(file=>file.path==='main.tex'?{...file,content:'updated'}:file)}
  assert.equal((await save('/'+id,'PUT',updated)).status,200)
  assert.equal((await (await fetch(url)).json()).find(item=>item.id===id).description,updated.description)
  assert.equal((await save('/russian','PUT',{...edited,description:''})).status,200)
  assert.equal((await (await fetch(url)).json()).find(item=>item.id==='russian').description,'')
  assert.equal((await request('', 'POST', {name:'Updated copy',template:id})).status,201)
  assert.equal(fs.readFileSync(path.join(dir,'Updated copy','main.tex'),'utf8'),'updated')
  assert.equal(fs.readFileSync(path.join(dir,'Custom copy','main.tex'),'utf8'),'custom')
  assert.notEqual(fs.readFileSync(path.join(dir,original.name,'main.tex'),'utf8'),'changed')
  assert.equal((await (await fetch(base)).json()).length,4)
  const renamed = {...custom, mainFile:'текст/работа.tex', files:[
    {...custom.files[0],path:'текст/работа.tex'}, {...custom.files[1],path:'части/введение.tex'}
  ]}
  assert.equal((await save('/'+id,'PUT',renamed)).status,200)
  for (const mainFile of ['missing.tex','../escape.tex','invalid.bib',null]) {
    assert.equal((await save('/'+id,'PUT',{...renamed,mainFile})).status,400)
  }
  const copy = await (await request('', 'POST', {name:'Renamed files',template:id})).json()
  assert.equal(copy.mainFile,renamed.mainFile)
  for (const file of renamed.files) assert.equal(fs.readFileSync(path.join(dir,copy.name,file.path),'utf8'),file.content)
  assert.equal(fs.existsSync(path.join(dir,copy.name,'main.tex')),false)
  for (const file of ['../escape.tex','.editor.json','main.tex/child','MAIN.TEX']) {
    assert.equal((await save('', 'POST', {...custom,files:[...custom.files,{path:file,content:''}]})).status,400)
  }
  assert.equal((await save('', 'POST', {...custom,files:custom.files.slice(1)})).status,400)
  for (const description of [42, 'x'.repeat(281)]) {
    assert.equal((await save('', 'POST', {...custom,description})).status,400)
  }
  assert.equal((await save('/missing', 'PUT', custom)).status,400)
  for (const project of await (await fetch(base)).json()) await request('/'+project.id,'DELETE')
})

test('diagnostics preserve source path, line and severity', () => {
  const messages = diagnostics('./part/a.tex:14: Undefined control sequence.\nLaTeX Warning: Label missing on input line 3.\n! Error\nl.5 foo', 'main.tex')
  assert.deepEqual(messages.map(x=>[x.file,x.line,x.severity]), [['part/a.tex',14,'error'],['main.tex',3,'warning'],['main.tex',5,'error']])
})

test('warning floods leave room for late errors', () => {
  const warnings = Array.from({length: 1000}, (_, i) => 'LaTeX Warning: item ' + i)
  const items = diagnostics([...warnings, '! Failed', 'l.42 bad'].join('\n'), 'main.tex')
  assert.ok(items.length <= 500)
  assert.deepEqual(items.at(-1), {file:'main.tex', severity:'error', message:'Failed', line:42})
})

test('missing glyphs show one warning per font', () => {
  const messages = diagnostics('Missing character: There is no А in font larm1200!\nMissing character: There is no Б in font larm1200!\nMissing character: There is no А in font larm1000!', 'main.tex')
  assert.deepEqual(messages.map(x => x.severity), ['warning', 'warning'])
})

test('final logs restore parent source locations and parse bibliography warnings', () => {
  const messages = diagnostics('(./main.tex (./part/a.tex\nLaTeX Warning: Label missing on input line 7.\n)\nLaTeX Warning: Label missing on input line 11.\n)\n[320] Biber.pm:42> WARN - missing author\nWarning--empty year', 'main.tex')
  assert.deepEqual(messages.map(x => [x.file, x.line]), [['part/a.tex',7], ['main.tex',11], ['main.tex',undefined], ['main.tex',undefined]])
})

test('forward search accepts only complete bounded SyncTeX positions', () => {
  assert.deepEqual(pdfLocation('Page:0\nx:0\ny:0\nPage:2\r\nx:12.25\r\ny:46\r\nh:20'), {page:2,x:12.25,y:46})
  for (const bad of ['Page:1\nx:0\nPage:2\ny:3', 'Page:1\nx:NaN\ny:0', 'Page:3\nx:4\ny:-5', 'Page:3\nx:4\ny:1000001']) {
    assert.equal(pdfLocation(bad), undefined)
  }
})

test('forward search validates paths and positions before lookup', async () => {
  const p = await (await request('', 'POST', {name:'Forward'})).json()
  const url = base + '/' + p.id + '/synctex/view?'
  for (const query of ['path=../main.tex&line=1', 'path=/main.tex&line=2', 'path=a&line=0', 'path=a&line=1&column=-1', 'path=a&line=1&line=2', 'path=a&line=2:3']) {
    assert.equal((await fetch(url + query)).status, 400)
  }
  assert.equal((await fetch(url + 'path=main.tex&line=1')).status, 404)
})

test('inverse search rejects invalid page and coordinates', async () => {
  const p = await (await request('', 'POST', {name:'Coordinates'})).json()
  const url = base + '/' + p.id + '/synctex?'
  for (const query of ['page=0', 'page=1.5', 'page=1&x=3', 'page=1e9']) {
    assert.equal((await fetch(url + query + '&x=0&y=0')).status, 400)
  }
  for (const x of ['', '-1', 'Infinity', '1e10', '1:other.pdf']) {
    assert.equal((await fetch(url + 'page=1&y=0&x=' + x)).status, 400)
  }
  assert.equal((await fetch(url + 'page=1&y=0&x=0')).status, 404)
})

for (const engine of ['pdflatex', 'latex', 'lualatex', 'xelatex']) {
  test('compile with ' + engine, {skip: !process.env.TEST_LATEX}, async () => {
    const p = await (await request('', 'POST', {name:engine, template:'blank'})).json()
    const url = '/' + p.id
    await request(url, 'PATCH', {engine})
    if (engine === 'lualatex') {
      const body = String.raw`\documentclass{article}
\usepackage{fontspec}\setmainfont{DejaVu Serif}
\begin{document}
\directlua{assert(not io.open("/app/server/package.json", "r"))}
Привет
\end{document}`
      await fetch(base + url + '/file?path=main.tex', {method:'PUT',body})
    }
    const result = await (await request(url + '/compile','POST')).json()
    if (engine === 'lualatex' && process.platform !== 'linux') {
      assert.equal(result.success, false)
      assert.match(result.log, /Landlock/)
      return
    }
    assert.ok(result.success, result.log)
    assert.match(result.log, {pdflatex:/Running 'pdflatex /, latex:/Running 'dvipdf/, lualatex:/Running 'lualatex --nosocket /, xelatex:/Running 'xelatex /}[engine])
    assert.equal(Buffer.from(await (await fetch(base + url + '/pdf')).arrayBuffer()).subarray(0,4).toString(), '%PDF')
    const location = await (await fetch(base + url + '/synctex?page=1&x=155.5&y=135')).json()
    assert.equal(location.path, 'main.tex', JSON.stringify(location))
    assert.ok(location.line > 0)
  })
}

test('inverse search retains nested input after failed rebuild and clears on rename', {skip: !process.env.TEST_LATEX}, async () => {
  const p = await (await request('', 'POST', {name:'Nested', template:'blank'})).json()
  const url = '/' + p.id
  await request(url, 'PATCH', {engine:'pdflatex'})
  const main = base + url + '/file?path=main.tex'
  const lookup = base + url + '/synctex?page=1&x=160&y=135'
  await fetch(main, {method:'PUT',body:'\\documentclass{article}\n\\begin{document}\n\\input{parts/text}\n\\end{document}'})
  await fetch(base + url + '/file?path=parts/text.tex', {method:'PUT',body:'% comment\n\nNested text here.\\par\n'})
  const result = await (await request(url + '/compile','POST')).json()
  assert.ok(result.success, result.log)
  const expected = {path:'parts/text.tex', line:3}
  const forward = base + url + '/synctex/view?path=parts/text.tex&line=3&column=2'
  const target = await (await fetch(forward)).json()
  assert.ok(target.page === 1 && target.x > 0 && target.y > 0, JSON.stringify(target))
  assert.deepEqual(await (await fetch(lookup)).json(), expected)
  await fetch(main, {method:'PUT',body:'\\badcommand'})
  assert.equal((await (await request(url + '/compile','POST')).json()).success, false)
  assert.deepEqual(await (await fetch(forward)).json(), target)
  assert.deepEqual(await (await fetch(lookup)).json(), expected)
  await request(url, 'PATCH', {name:'Renamed'})
  await request('', 'POST', {name:p.name})
  assert.equal((await fetch(lookup)).status, 404)
  assert.equal((await fetch(forward)).status, 404)
})

test('incremental compilation checks disk contents, dependencies and settings', {skip: !process.env.TEST_LATEX}, async () => {
  const p = await (await request('', 'POST', {name:'Incremental'})).json()
  const url = '/' + p.id
  const build = async () => (await request(url + '/compile', 'POST')).json()
  const part = path.join(dir, p.name, 'part.tex')
  const main = path.join(dir, p.name, 'main.tex')
  await request(url, 'PATCH', {engine:'pdflatex'})
  fs.writeFileSync(main, '\\documentclass{article}\n\\begin{document}\n\\input{part}\n\\end{document}')
  fs.writeFileSync(part, '\\typeout{FIRST} First')
  const first = await build()
  assert.ok(first.success && !first.cacheHit && first.log.includes('FIRST'), first.log)
  assert.equal(first.builds, 1)
  assert.equal(first.hits, 0)
  assert.ok(Number.isInteger(first.durationMs) && first.durationMs >= 0)
  const cached = await build()
  assert.ok(Number.isInteger(cached.durationMs) && cached.durationMs >= 0)
  assert.deepEqual(cached, {...first, cacheHit:true, builds:2, hits:1, durationMs:cached.durationMs})
  const forced = await (await request(url + '/compile?force=1', 'POST')).json()
  assert.ok(forced.success && !forced.cacheHit, forced.log)
  const {mtime} = fs.statSync(part)
  fs.writeFileSync(part, '\\typeout{OTHER} Other')
  fs.utimesSync(part, mtime, mtime)
  const second = await build()
  assert.ok(second.success && !second.cacheHit && second.log.includes('OTHER'), second.log)
  assert.equal((await build()).cacheHit, true)
  fs.unlinkSync(part)
  assert.equal((await build()).success, false)
  assert.equal((await build()).success, false)
  fs.writeFileSync(part, 'Fixed')
  assert.equal((await build()).success, true)
  await request(url, 'PATCH', {engine:'xelatex'})
  const switched = await build()
  assert.ok(switched.success && !switched.cacheHit && switched.log.includes("Running 'xelatex "), switched.log)
  await request(url, 'PATCH', {mainFile:'part.tex'})
  assert.equal((await build()).success, false)
})

test('large logs preserve full output and late final-pass diagnostics', {skip: !process.env.TEST_LATEX}, async () => {
  const p = await (await request('', 'POST', {name:'Large'})).json()
  const url = '/' + p.id
  await request(url, 'PATCH', {engine:'pdflatex'})
  const raw = base + url + '/log/raw'
  assert.equal((await fetch(raw)).status, 404)
  const body = String.raw`\documentclass{article}
\begin{document}
\typeout{START-OF-LARGE-LOG}
\newcount\iter
\loop\ifnum\iter<70000
\typeout{0123456789012345678901234567890123456789012345678901234567890123456789}
\advance\iter by 1
\repeat
\wlog{LaTeX Warning: final-only warning}
Hello
\end{document}`
  await fetch(base + url + '/file?path=main.tex', {method:'PUT',body})
  const result = await (await request(url + '/compile','POST')).json()
  assert.equal(result.success, true)
  assert.equal(result.logAvailable, true)
  assert.equal(result.logTruncated, true)
  assert.ok(result.log.length <= 256 * 1024)
  assert.ok(result.diagnostics.some(item => item.message.includes('final-only warning')))
  const full = await (await fetch(raw)).text()
  assert.ok(full.length > 4 * 1024 * 1024 && full.includes('START-OF-LARGE-LOG'))
  assert.ok(full.endsWith(result.log))
  await request(url, 'DELETE')
  const next = await (await request('', 'POST', {name:p.name})).json()
  assert.equal(next.id, p.id)
  assert.equal((await fetch(raw)).status, 404)
})

test('compile and retain last valid PDF after an error', {skip: !process.env.TEST_LATEX}, async () => {
  const p = await (await request('', 'POST', {name:'Compile', template:process.env.TEST_LATEX})).json()
  const url = '/' + p.id
  const result = await (await request(url + '/compile','POST')).json()
  assert.ok(result.success, result.log)
  if (process.env.TEST_LATEX === 'russian') {
    assert.match(result.log, /Empty bibliography|Citation .*knuth.* undefined/i)
    assert.doesNotMatch(JSON.stringify(result.diagnostics), /Empty bibliography|Citation .*knuth.* undefined|csquotes/i)
    const main = path.join(dir, p.name, 'main.tex')
    fs.writeFileSync(main, fs.readFileSync(main, 'utf8').replace('Пифагора', 'Пифагора (правка)'))
    const edited = await (await request(url + '/compile','POST')).json()
    assert.ok(edited.success && !edited.cacheHit, edited.log)
    assert.doesNotMatch(edited.log, /Running 'biber /)
    const bib = path.join(dir, p.name, 'references.bib')
    fs.writeFileSync(bib, fs.readFileSync(bib, 'utf8').replace('1984', '1985'))
    const changedBib = await (await request(url + '/compile','POST')).json()
    assert.ok(changedBib.success && !changedBib.cacheHit, changedBib.log)
    assert.match(changedBib.log, /Running 'biber /)
  }
  const previous = await (await fetch(base + url + '/pdf')).arrayBuffer()
  assert.equal(Buffer.from(previous).subarray(0,4).toString(), '%PDF')
  await fetch(base + url + '/file?path=main.tex', {method:'PUT',body:'\\badcommand'})
  const failed = await (await request(url + '/compile','POST')).json()
  assert.equal(failed.success,false)
  assert.equal(failed.pdfAvailable,true)
  assert.deepEqual(await (await fetch(base + url + '/pdf')).arrayBuffer(), previous)
})

test('auto engine honors main directives, reachable dependencies and literal examples', async () => {
  const {detectEngine} = await import('../dist/engine.js')
  const detect = (main, files = {}) => detectEngine('main.tex', file => file === 'main.tex' ? main : files[file], 'xelatex')
  for (const engine of ['xelatex','pdflatex','lualatex','latex']) {
    assert.equal(detect('% !TeX program = ' + engine.toUpperCase() + '\n\\directlua{}'), engine)
  }
  assert.equal(detect(String.raw`% \usepackage{fontspec}
\verb|\setmainfont{}|
\begin{verbatim}
% !TeX program = lualatex
\directlua{}
\end{verbatim}`, {'unused.tex':'\\directlua{}'}), 'pdflatex')
  assert.equal(detect(String.raw`\documentclass{ncc}
\usepackage[T2A]{fontenc}\usepackage[utf8]{inputenc}
Привет`), 'pdflatex')
  const files = {
    'local.cls':'\\RequirePackage{custom}',
    'custom.sty':'\\RequirePackage\n[foo]\n{amsmath,\nfontspec}',
    'a.tex':'\\include{b}',
    'b.tex':'\\input{a}\\usepackage{luatexja}'
  }
  assert.equal(detect('\\documentclass{local}', files), 'xelatex')
  assert.equal(detect('\\usepackage{unicode-math}\\input{a}', files), 'lualatex')
  assert.equal(detect('\\usepackage{polyglossia}'), 'xelatex')
  assert.equal(detect('\\usepackage[english]{babel}\\babelfont{rm}{Times New Roman}'), 'xelatex')
  assert.equal(detect('\\setmainfont{Example}\\directlua{}'), 'lualatex')
})

test('old settings enable detection and explicit engine selections persist', async () => {
  const p = await (await request('', 'POST', {name:'Migration'})).json()
  assert.equal(p.autoEngine, true)
  const url = '/' + p.id
  fs.writeFileSync(path.join(dir, p.name, '.editor.json'), JSON.stringify({engine:'latex'}))
  const get = async () => (await (await fetch(base)).json()).find(x => x.id === p.id)
  assert.equal((await get()).autoEngine, true)
  assert.equal((await get()).engine, 'latex')
  await request(url, 'PATCH', {engine:'xelatex'})
  assert.equal((await get()).autoEngine, false)
  assert.equal((await request(url, 'PATCH', {autoEngine:'false'})).status, 400)
  await request(url, 'PATCH', {autoEngine:true})
  assert.equal((await get()).autoEngine, true)
})

test('auto compilation tracks the actual engine through cache and manual changes', {skip: !process.env.TEST_LATEX}, async () => {
  const p = await (await request('', 'POST', {name:'Auto'})).json()
  const url = '/' + p.id
  const part = path.join(dir, p.name, 'settings.tex')
  fs.writeFileSync(path.join(dir, p.name, 'main.tex'), String.raw`\documentclass{article}
\input{settings}
\begin{document}Hello\end{document}`)
  const checkBuild = async (engine, cached = false) => {
    const result = await (await request(url + '/compile', 'POST')).json()
    assert.ok(result.success, result.log)
    assert.equal(result.engine, engine)
    assert.equal(result.cacheHit, cached)
    assert.ok(result.log.includes("Running '" + engine + ' '), result.log)
  }
  fs.writeFileSync(part, '\\usepackage[T2A]{fontenc}\\usepackage[utf8]{inputenc}')
  await checkBuild('pdflatex')
  await checkBuild('pdflatex', true)
  fs.writeFileSync(part, '\\usepackage{fontspec}')
  await checkBuild('xelatex')
  await checkBuild('xelatex', true)
  fs.writeFileSync(part, '')
  await checkBuild('pdflatex')
  await request(url, 'PATCH', {engine:'xelatex', autoEngine:false})
  await checkBuild('xelatex')
  await request(url, 'PATCH', {autoEngine:true})
  await checkBuild('pdflatex')
})

async function sourceZip(files) {
  const {ZipFile} = await import('yazl')
  const zip = new ZipFile()
  for (const [file, contents, options] of files) zip.addBuffer(Buffer.from(contents), file, options)
  zip.end()
  const chunks = []
  for await (const chunk of zip.outputStream) chunks.push(chunk)
  return Buffer.concat(chunks)
}
const importZip = (name, body) => fetch(base + '/import?name=' + encodeURIComponent(name), {method:'POST', body})

test('Overleaf ZIP import and source download preserve nested files and exclude editor metadata', async () => {
  const files = [['chapter.tex','chapter'],['текст/paper.tex','\\documentclass{article}'],['figs/x.png',Buffer.alloc(100000, 179)]]
  const zip = await sourceZip(files)
  const response = await importZip('Статья', zip)
  assert.equal(response.status, 201)
  const p = await response.json()
  assert.equal(p.mainFile, 'текст/paper.tex')
  assert.equal((await importZip('Статья', zip)).status,409)
  const archive = await fetch(base + '/' + p.id + '/archive')
  assert.equal(archive.status, 200)
  const copy = await importZip('copy', Buffer.from(await archive.arrayBuffer()))
  assert.equal(copy.status,201)
  for (const [file, contents] of files) assert.deepEqual(fs.readFileSync(path.join(dir,'copy',file)),Buffer.from(contents))
})

test('ZIP rejects traversal, symlinks, collisions, hidden files, corrupt data and cleans staging', async () => {
  const main = ['main.tex','document',{compress:false}]
  const corrupt = await sourceZip([main])
  corrupt[corrupt.indexOf('document')] ^= 1
  const traversal = await sourceZip([main,['aa/escape','x']])
  traversal.write('..',traversal.lastIndexOf('aa/escape'))
  const before = fs.readdirSync(dir)
  for (const zip of [Buffer.from('bad'),corrupt,traversal,await sourceZip([main, main]),
    await sourceZip([main,['.editor.json','{}']]),await sourceZip([main,['link','target',{mode:0o120777}]]),
    await sourceZip([main,['Img/a','a'],['img/b','b']]),await sourceZip([main,['foo','x'],['foo/a','a']])]) {
    assert.equal((await importZip('invalid',zip)).status,400)
    assert.deepEqual(fs.readdirSync(dir),before)
  }
})

test('file history follows moves, protects current edits and allows undoing a restore', async () => {
  const {id} = await (await request('', 'POST', {name:'History'})).json()
  const url = '/' + id
  const history = async (path='main.tex') => (await fetch(base+url+'/history?path='+path)).json()
  const write = async (body,path='main.tex') => assert.equal((await fetch(base+url+'/file?path='+path,{method:'PUT',body})).status,204)
  const original = (await history()).current
  await write('second')
  await write('second')
  const {versions,token} = await history()
  assert.equal(versions.length,1)
  const restore = (version,token) => request(url+'/history?path=main.tex','POST',{version,token})
  await write('third')
  assert.equal((await restore(versions[0],token)).status,409)
  assert.equal((await history()).current,'third')
  assert.equal((await restore('../bad',(await history()).token)).status,400)
  assert.equal((await (await restore(versions[0],(await history()).token)).json()).text,original)
  const restored = await history()
  assert.equal((await (await restore(restored.versions[0],restored.token)).json()).text,'third')
  for (let i=0;i<31;i++) await write('text '+i)
  assert.equal((await history()).versions.length,30)
  assert.equal((await request(url+'/entry','PATCH',{path:'main.tex',newPath:'doc.tex'})).status,204)
  assert.equal((await history('doc.tex')).versions.length,30)
  await write('clean')
  assert.equal((await history()).versions.length,0)
  assert.equal((await request(url+'/entry?path=doc.tex','DELETE')).status,204)
  await write('clean','doc.tex')
  assert.equal((await history('doc.tex')).versions.length,0)
})

test('updates compare stable versions numerically and restrict installation to the local supervisor', async t => {
  const {newer, version} = await import('../dist/release.js')
  assert.ok(newer('0.10.0','0.9.9'))
  for (const tag of ['0.2.0','0.1.9','0.3.0-beta','../0.3.0','0.03.1']) assert.ok(!newer(tag,'0.2.0'))
  const local = globalThis.fetch
  const url = new URL('/api/update',base)
  t.mock.method(globalThis,'fetch',async remote => {
    assert.equal(remote,'https://api.github.com/repos/rozhdestvo-v/LaTeX-Editor/releases/latest')
    return Response.json({tag_name:'v99.1.0',draft:false,prerelease:false})
  })
  const info = await (await local(url)).json()
  assert.equal(info.version,version)
  assert.equal(info.latest,'99.1.0')
  assert.equal(info.available,true)
  assert.equal(info.enabled,false)
  for (const origin of ['https://other.invalid',undefined,url.origin]) {
    const headers = origin ? {origin} : {}
    assert.equal((await local(url,{method:'POST',headers})).status,403)
  }
  assert.equal((await local(url,{method:'POST',headers:{origin:url.origin,'X-Editor-Update':'1'}})).status,409)
})

test('release archives only install application directories and reject symlinks', async () => {
  const {extract} = await import('../dist/archive.js')
  const zip = path.join(dir,'release.zip')
  const staged = path.join(dir,'release')
  fs.writeFileSync(zip,await sourceZip([['repo-1/server/VERSION','1.0.0'],['repo-1/client/src/a.ts',''],['repo-1/projects/a.tex',''],['repo-1/.gitignore','']]))
  await extract(zip,staged,true)
  assert.deepEqual(fs.readdirSync(staged).sort(),['client','server'])
  assert.equal(fs.readFileSync(path.join(staged,'server/VERSION'),'utf8'),'1.0.0')
  fs.writeFileSync(zip,await sourceZip([['repo-1/client/link','../../projects',{mode:0o120777}]]))
  await assert.rejects(extract(zip,staged,true))
})

test('supervisor activates only a ready release, persists it and rolls back a failed restart', async () => {
  const {spawn} = await import('node:child_process')
  const base = fs.mkdtempSync(path.join(dir,'studio-'))
  const releases = path.join(base,'releases')
  const marker = path.join(releases,'active')
  const log = path.join(base,'log')
  function worker(root,version,action) {
    fs.mkdirSync(path.join(root,'server/dist'),{recursive:true})
    fs.writeFileSync(path.join(root,'server/VERSION'),version)
    fs.writeFileSync(path.join(root,'server/dist/index.js'),`
      import fs from 'node:fs'
      fs.appendFileSync(process.env.TEST_LOG, '${version} ' + process.env.UPDATE_FAILED + '\\n')
      process.once('message', () => process.exit())
      ${action}
      setTimeout(() => process.exit(),500)
    `)
  }
  fs.writeFileSync(path.join(base,'package.json'),'{"type":"module"}')
  worker(base,'1.0.0',`
    process.send({ready:'1.0.0'})
    if (process.env.UPDATE_FAILED !== '1') process.send({activate:'2.0.0'})
  `)
  for (const file of ['supervisor.js','release.js']) {
    fs.copyFileSync(new URL('../dist/'+file,import.meta.url),path.join(base,'server/dist',file))
  }
  async function run() {
    fs.writeFileSync(log,'')
    const proc = spawn(process.execPath,['server/dist/supervisor.js'],{
      cwd:base,env:{...process.env,TEST_LOG:log},timeout:5000,stdio:'inherit'
    })
    await once(proc,'exit')
    return fs.readFileSync(log,'utf8').trim().split('\n')
  }
  worker(path.join(releases,'2.0.0'),'2.0.0','process.exit(1)')
  assert.deepEqual(await run(),['1.0.0 0','2.0.0 0','1.0.0 1'])
  assert.ok(!fs.existsSync(marker))
  worker(path.join(releases,'2.0.0'),'2.0.0',"process.send({ready:'2.0.0'})")
  assert.deepEqual(await run(),['1.0.0 0','2.0.0 0'])
  assert.equal(fs.readFileSync(marker,'utf8'),'2.0.0')
  assert.deepEqual(await run(),['2.0.0 0'])
  worker(base,'3.0.0',"process.send({ready:'3.0.0'})")
  assert.deepEqual(await run(),['3.0.0 0'])
})
