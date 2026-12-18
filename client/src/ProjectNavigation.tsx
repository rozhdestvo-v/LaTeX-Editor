import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, FileCode, ListTree, Search, X } from 'lucide-react'
import { useTranslate } from './i18n'
import { outlineSections, type Section, type Source, type SearchOptions, type SearchResult } from './navigationModel'
import { open, report } from './store'

export function ProjectSearch({ sources, focus, loading, onClose }: {
  sources: Source[]; focus: number; loading: boolean; onClose: () => void
}) {
  const t = useTranslate()
  const input = useRef<HTMLInputElement>(null)
  const [options, setOptions] = useState<SearchOptions>({ query: '', caseSensitive: false, wholeWord: false, regexp: false })
  const [result, setResult] = useState<SearchResult>()
  const [error, setError] = useState('')
  const [collapsed, setCollapsed] = useState(new Set<string>())
  useEffect(() => { input.current?.focus(); input.current?.select() }, [focus])
  useEffect(() => {
    setError('')
    setResult(undefined)
    if (!options.query) return
    let worker: Worker | undefined
    let timeout: ReturnType<typeof setTimeout>
    const debounce = setTimeout(() => {
      worker = new Worker(new URL('./projectSearch.worker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = event => {
        clearTimeout(timeout)
        setResult(event.data.result)
        setError(event.data.error ?? '')
        worker?.terminate()
      }
      worker.onerror = () => { clearTimeout(timeout); setError('Unable to search'); worker?.terminate() }
      timeout = setTimeout(() => { worker?.terminate(); setError('Search timed out') }, 3000)
      worker.postMessage({ sources, options })
    }, 180)
    return () => { clearTimeout(debounce); clearTimeout(timeout); worker?.terminate() }
  }, [sources, options])
  const toggle = (path: string) => setCollapsed(previous => {
    const next = new Set(previous)
    next.has(path) ? next.delete(path) : next.add(path)
    return next
  })
  return <section className="project-search">
    <div className="navigation-head"><Search size={14}/><span>{t('Search project')}</span><button className="icon-btn" title={t('Close')} aria-label={t('Close')} onClick={onClose}><X size={15}/></button></div>
    <div className="project-search-input">
      <input ref={input} value={options.query} placeholder={t('Find')} aria-label={t('Search project')} aria-invalid={Boolean(error)}
        onChange={event => { setOptions(old => ({ ...old, query: event.target.value })); setCollapsed(new Set()) }}/>
      {([[ 'caseSensitive', 'Aa', 'match case' ], ['wholeWord', 'ab', 'by word'], ['regexp', '.*', 'regexp']] as const).map(([key, text, label]) =>
        <button key={key} type="button" className="search-option" aria-label={t(label)} title={t(label)} aria-pressed={options[key]}
          onClick={() => setOptions(old => ({ ...old, [key]: !old[key] }))}>{text}</button>)}
    </div>
    <div className="search-status" role="status">{error ? t(error) : options.query
      ? result ? result.count ? <>{t('Matches')}: {result.count} · {t('Files')}: {result.groups.length}{result.limited && <><br/>{t('Showing first 500 matches')}</>}</> : t('No matches')
        : t('Searching…') : t('Find in project files')}{loading && <><br/>{t('Loading files…')}</>}</div>
    <div className="navigation-scroll">
      {result?.groups.filter(group => group.matches.length).map(group => <div key={group.path}>
        <button className="navigation-row" title={group.path} aria-expanded={!collapsed.has(group.path)} onClick={() => toggle(group.path)}>
          {collapsed.has(group.path) ? <ChevronRight size={13}/> : <ChevronDown size={13}/>}<FileCode size={14}/><span className="ellipsis">{group.path}</span><small>{group.count}</small>
        </button>
        {!collapsed.has(group.path) && group.matches.map((hit, index) => <button key={index} className="search-hit"
          title={group.path + ':' + hit.line + ':' + hit.column} onClick={() => void open(group.path, hit.line, hit.column, undefined, hit.length).catch(report)}>
          <small>{hit.line}</small><span className="ellipsis">{hit.before}<mark>{hit.match || '│'}</mark>{hit.after}</span>
        </button>)}
      </div>)}
    </div>
  </section>
}

export function ProjectOutline({ sources, mainFile, loading }: { sources: Source[]; mainFile: string; loading: boolean }) {
  const t = useTranslate()
  const [expanded, setExpanded] = useState(() => localStorage.getItem('latex.outlineOpen') !== 'false')
  const [collapsed, setCollapsed] = useState(new Set<string>())
  const deferredSources = useDeferredValue(sources)
  const cache = useRef(new Map<string, { content: string; sections: Section[] }>())
  const groups = useMemo(() => {
    const next = new Map<string, { content: string; sections: Section[] }>()
    for (const source of deferredSources) {
      if (!/\.(tex|ltx|latex)$/i.test(source.path) || source.content === undefined) continue
      const previous = cache.current.get(source.path)
      next.set(source.path, previous?.content === source.content ? previous :
        { content: source.content, sections: outlineSections(source.content) })
    }
    cache.current = next
    return Array.from(next, ([path, { sections }]) => ({ path, sections }))
      .filter(group => group.sections.length).sort((a, b) => Number(b.path === mainFile) - Number(a.path === mainFile))
  }, [deferredSources, mainFile])
  useEffect(() => { localStorage.setItem('latex.outlineOpen', String(expanded)) }, [expanded])
  return <section className={'project-outline' + (expanded ? ' expanded' : '')}>
    <button className="navigation-head" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {expanded ? <ChevronDown size={14}/> : <ChevronRight size={14}/>}<ListTree size={15}/><span>{t('Document outline')}</span>
    </button>
    {expanded && <div className="navigation-scroll">
      {!groups.length && <div className="search-status">{t(loading ? 'Loading files…' : 'No sections found')}</div>}
      {groups.map(group => <div key={group.path}>
        <button className="navigation-row" title={group.path} aria-expanded={!collapsed.has(group.path)} onClick={() => setCollapsed(previous => {
          const next = new Set(previous)
          next.has(group.path) ? next.delete(group.path) : next.add(group.path)
          return next
        })}>{collapsed.has(group.path) ? <ChevronRight size={13}/> : <ChevronDown size={13}/>}<FileCode size={14}/><span className="ellipsis">{group.path}</span></button>
        {!collapsed.has(group.path) && group.sections.map(section => <button key={section.line + ':' + section.column} className="navigation-row section-row"
          style={{ paddingLeft: 28 + Math.min(section.depth, 6) * 10 }} title={section.title + ' · ' + group.path + ':' + section.line}
          onClick={() => void open(group.path, section.line, section.column).catch(report)}>
          <span className="outline-symbol">§</span><span className="ellipsis">{section.title}</span>
        </button>)}
      </div>)}
    </div>}
  </section>
}
