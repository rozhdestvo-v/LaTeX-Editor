import { useTranslate } from './i18n'
import { ChevronLeft, ChevronRight, Minus, Plus, Download, FileText } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { base, open, useWorkspace, flatten, isText } from './store'
import { type PDFDocumentProxy, type PDFPageProxy } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import './panes.css'


type Props = {
  jump?: {path: string; line: number; column: number; revision: number; projectId: string}
  url: string | null
  revision: number
  projectId: string
  theme: 'light' | 'dark'
  compileControls: ReactNode
}

function PdfPage({ page, width, onSource }: { page: PDFPageProxy; width: number; onSource: (page: number, x: number, y: number) => void }) {
  const t = useTranslate()
  const box = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [visible, setVisible] = useState(false)
  const [failed, setFailed] = useState(false)
  const natural = page.getViewport({ scale: 1 })
  const scale = width / natural.width
  const viewport = page.getViewport({ scale })

  useEffect(() => {
    const element = box.current
    if (!element) return
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { rootMargin: '800px' })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const element = canvas.current
    if (!visible || !element) return
    const ratio = Math.min(window.devicePixelRatio || 1, 2)
    const resolution = page.getViewport({ scale: scale * ratio })
    element.width = Math.ceil(resolution.width)
    element.height = Math.ceil(resolution.height)
    setFailed(false)
    const render = page.render({ canvas: element, canvasContext: element.getContext('2d')!, viewport: resolution })
    let active = true
    render.promise.catch(() => { if (active) setFailed(true) })
    return () => {
      active = false
      render.cancel()
      element.width = 0
      element.height = 0
    }
  }, [page, scale, visible])

  return <div ref={box} className="pdf-page" data-page={page.pageNumber} style={{ width, height: viewport.height }}>
    {failed ? <span className="pdf-page-error">{t('Unable to render page')} {page.pageNumber}</span> : null}
    {visible ? <canvas ref={canvas} aria-label={t('PDF page') + ' ' + page.pageNumber} style={{ width, height: viewport.height }} onDoubleClick={event => {
      if (failed) return
      const rect = event.currentTarget.getBoundingClientRect()
      const [x, y] = viewport.convertToPdfPoint(
        (event.clientX - rect.left) * viewport.width / rect.width,
        (event.clientY - rect.top) * viewport.height / rect.height,
      )
      onSource(page.pageNumber, x - page.view[0], page.view[3] - y)
    }} /> : null}
  </div>
}

export default function PdfPane({ url, revision, projectId, theme, compileControls, jump }: Props) {
  const t = useTranslate()
  const scroll = useRef<HTMLDivElement>(null)
  const documentRef = useRef<PDFDocumentProxy | null>(null)
  const currentProject = useRef(projectId)
  const restore = useRef<{ top: number; left: number } | null>(null)
  const [pages, setPages] = useState<PDFPageProxy[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [zoom, setZoom] = useState(() => Math.max(50, Math.min(250, Number(localStorage.getItem('latex.pdfZoom')) || 100)))
  useEffect(() => { localStorage.setItem('latex.pdfZoom', String(zoom)) }, [zoom])
  const [containerWidth, setContainerWidth] = useState(0)
  const [current, setCurrent] = useState(1)
  const sourceRequest = useRef<AbortController | null>(null)
  const zoomAnchor = useRef<{ page: HTMLElement; x: number; y: number; clientX: number; clientY: number } | null>(null)
  const readyRevision = useRef<number | null>(null)

  useEffect(() => {
    return () => sourceRequest.current?.abort()
  }, [projectId, revision, url])

  useEffect(() => {
    if (!jump || jump.projectId !== projectId || jump.revision !== revision ||
        readyRevision.current !== revision || useWorkspace.getState().compiling) return
    sourceRequest.current?.abort()
    const controller = new AbortController()
    sourceRequest.current = controller
    const query = new URLSearchParams({path: jump.path, line: String(jump.line), column: String(jump.column)})
    let marker: HTMLSpanElement | undefined
    let timer: number | undefined
    void fetch(base(projectId) + '/synctex/view?' + query, {signal: controller.signal}).then(async response => {
      if (!response.ok) return
      const {page, x, y} = await response.json()
      const state = useWorkspace.getState()
      if (controller.signal.aborted || state.compiling || state.active !== jump.path || state.project?.id !== projectId ||
          state.revision !== revision || !Number.isInteger(page) || !Number.isFinite(x) || !Number.isFinite(y)) return
      const pdfPage = pages[page - 1]
      const element = scroll.current
      const box = element?.querySelector<HTMLElement>('[data-page="' + page + '"]')
      if (!pdfPage || !box || !element) return
      const viewport = pdfPage.getViewport({scale: 1})
      const [px, py] = viewport.convertToViewportPoint(pdfPage.view[0] + x, pdfPage.view[3] - y)
      if (px < 0 || py < 0 || px > viewport.width || py > viewport.height) return
      marker = document.createElement('span')
      marker.className = 'pdf-location'
      marker.style.left = 100 * px / viewport.width + '%'
      marker.style.top = 100 * py / viewport.height + '%'
      box.append(marker)
      const bounds = element.getBoundingClientRect()
      const rect = box.getBoundingClientRect()
      element.scrollTop += rect.top - bounds.top + py / viewport.height * rect.height - element.clientHeight / 3
      element.scrollLeft += rect.left - bounds.left + px / viewport.width * rect.width - element.clientWidth / 2
      timer = window.setTimeout(() => marker?.remove(), 1700)
    }).catch(() => undefined)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
      marker?.remove()
    }
  }, [jump, projectId, revision])

  function navigateSource(page: number, x: number, y: number) {
    if (readyRevision.current !== revision || useWorkspace.getState().compiling) return
    sourceRequest.current?.abort()
    const controller = new AbortController()
    sourceRequest.current = controller
    const initialActive = useWorkspace.getState().active
    const stillCurrent = () => {
      const state = useWorkspace.getState()
      return !controller.signal.aborted && state.project?.id === projectId && state.revision === revision
        && !state.compiling && state.active === initialActive
    }
    const query = new URLSearchParams({ page: String(page), x: String(x), y: String(y) })
    void fetch(base(projectId) + '/synctex?' + query, { signal: controller.signal }).then(async response => {
      if (!response.ok) return
      const target = await response.json() as { path: string; line: number; column?: number } | null
      if (!stillCurrent() || !target || !Number.isInteger(target.line) || target.line < 1
        || !isText(target.path) || !flatten(useWorkspace.getState().tree).some(node => node.type === 'file' && node.path === target.path)) return
      await open(target.path, target.line, Number.isInteger(target.column) ? target.column : undefined, stillCurrent)
    }).catch(() => undefined)
  }

  function adjustZoom(next: (previous: number) => number, point?: { clientX: number; clientY: number }) {
    const element = scroll.current
    if (element) {
      const bounds = element.getBoundingClientRect()
      const clientX = point?.clientX ?? bounds.left + element.clientWidth / 2
      const clientY = point?.clientY ?? bounds.top + Math.min(element.clientHeight / 3, 160)
      const candidates = Array.from(element.querySelectorAll<HTMLElement>('[data-page]'))
      const page = candidates.find(item => item.getBoundingClientRect().bottom >= clientY) ?? candidates.at(-1)
      if (page) {
        const rect = page.getBoundingClientRect()
        zoomAnchor.current = { page, x: (clientX - rect.left) / rect.width, y: (clientY - rect.top) / rect.height, clientX, clientY }
      }
    }
    setZoom(next)
  }

  useEffect(() => {
    const element = scroll.current
    if (!element) return
    function wheel(event: WheelEvent) {
      if (!event.ctrlKey || !event.deltaY) return
      event.preventDefault()
      adjustZoom(value => Math.min(250, Math.max(50, value - Math.sign(event.deltaY) * 10)), event)
    }
    element.addEventListener('wheel', wheel, { passive: false })
    return () => element.removeEventListener('wheel', wheel)
  }, [])

  useLayoutEffect(() => {
    const anchor = zoomAnchor.current
    const element = scroll.current
    zoomAnchor.current = null
    if (!element || !anchor || !element.contains(anchor.page)) return
    const rect = anchor.page.getBoundingClientRect()
    element.scrollLeft += rect.left + rect.width * anchor.x - anchor.clientX
    element.scrollTop += rect.top + rect.height * anchor.y - anchor.clientY
  }, [zoom])

  useEffect(() => {
    const element = scroll.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => setContainerWidth(entry.contentRect.width))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    readyRevision.current = null
    const changedProject = currentProject.current !== projectId
    currentProject.current = projectId
    if (changedProject || !url) {
      documentRef.current?.destroy().catch(() => undefined)
      documentRef.current = null
      setPages([])
      setCurrent(1)
      restore.current = null
      scroll.current?.scrollTo(0, 0)
    }
    setError('')
    if (!url) { setLoading(false); return }
    setLoading(true)
    const requestUrl = url + (url.includes('?') ? '&' : '?') + 'v=' + encodeURIComponent(String(revision))
    const assetRoot = import.meta.env.BASE_URL + 'pdf-assets/'
    let active = true
    let retained = false
    let task: import('pdfjs-dist').PDFDocumentLoadingTask | undefined
    import('pdfjs-dist').then(async ({getDocument, GlobalWorkerOptions}) => {
      if (!active) return
      GlobalWorkerOptions.workerSrc = workerUrl
      task = getDocument({
        url: requestUrl,
        cMapUrl: assetRoot + 'cmaps/',
        cMapPacked: true,
        standardFontDataUrl: assetRoot + 'standard_fonts/',
        wasmUrl: assetRoot + 'wasm/',
        iccUrl: assetRoot + 'iccs/',
      })
      const document = await task.promise
      if (!active) return
      const loaded = await Promise.all(Array.from({ length: document.numPages }, (_, index) => document.getPage(index + 1)))
      if (!active) return
      const previous = documentRef.current
      retained = true
      documentRef.current = document
      const element = scroll.current
      restore.current = { top: element?.scrollTop ?? 0, left: element?.scrollLeft ?? 0 }
      readyRevision.current = revision
      setPages(loaded)
      setLoading(false)
      if (previous) setTimeout(() => previous.destroy().catch(() => undefined), 0)
    }).catch((failure: unknown) => {
      if (!active) return
      setError(failure instanceof Error ? failure.message : 'Unable to load PDF')
      setLoading(false)
    })
    return () => {
      active = false
      if (!retained) task?.destroy().catch(() => undefined)
    }
  }, [url, revision, projectId])

  useEffect(() => () => { documentRef.current?.destroy().catch(() => undefined) }, [])

  useLayoutEffect(() => {
    const element = scroll.current
    if (restore.current && element) {
      element.scrollTop = restore.current.top
      element.scrollLeft = restore.current.left
      restore.current = null
      setCurrent(previous => Math.min(previous, pages.length || 1))
    }
  }, [pages])

  function trackCurrentPage() {
    const element = scroll.current
    if (!element) return
    const middle = element.getBoundingClientRect().top + Math.min(element.clientHeight / 3, 160)
    const candidates = Array.from(element.querySelectorAll<HTMLElement>('[data-page]'))
    const closest = candidates.find(page => page.getBoundingClientRect().bottom >= middle) ?? candidates.at(-1)
    if (closest) setCurrent(Number(closest.dataset.page))
  }

  function goTo(page: number) {
    const next = Math.min(pages.length, Math.max(1, page))
    const element = scroll.current
    const target = element?.querySelector('[data-page="' + next + '"]')
    if (element && target) element.scrollTop += target.getBoundingClientRect().top - element.getBoundingClientRect().top
    setCurrent(next)
  }

  const width = Math.max(1, containerWidth) * zoom / 100
  return <section className={'pdf-pane ' + theme} aria-label={t('PDF preview')}>
    <div className="pdf-toolbar">
      {compileControls}
      <div className="pdf-toolbar-group">
        <button type="button" aria-label={t('Previous page')} title={t('Previous page')} disabled={current <= 1 || !pages.length} onClick={() => goTo(current - 1)}><ChevronLeft size={17}/></button>
        <input aria-label={t('Current PDF page')} type="number" min={1} max={pages.length || 1} value={pages.length ? current : ''} disabled={!pages.length} onChange={event => goTo(Number(event.target.value))} />
        <span className="pdf-total">/ {pages.length || '–'}</span>
        <button type="button" aria-label={t('Next page')} title={t('Next page')} disabled={current >= pages.length} onClick={() => goTo(current + 1)}><ChevronRight size={17}/></button>
      </div>
      <div className="pdf-toolbar-group">
        <button type="button" aria-label={t('Zoom out')} title={t('Zoom out')} disabled={zoom <= 50} onClick={() => adjustZoom(value => Math.max(50, value - 25))}><Minus size={16}/></button>
        <button type="button" aria-label={t('Fit to width')} title={t('Fit to width')} onClick={() => adjustZoom(() => 100)} className="pdf-zoom">{zoom}%</button>
        <button type="button" aria-label={t('Zoom in')} title={t('Zoom in')} disabled={zoom >= 250} onClick={() => adjustZoom(value => Math.min(250, value + 25))}><Plus size={16}/></button>
      </div>
      {url && <a className="pdf-download" href={url} download="document.pdf" title={t('Download PDF')} aria-label={t('Download PDF')}><Download size={17}/></a>}
    </div>
    {loading && <div className="pdf-status" role="status">{t('Rendering preview…')}</div>}
    {error && <div className="pdf-status pdf-error" role="alert">{t(error)}</div>}
    <div className="pdf-scroll" ref={scroll} onScroll={trackCurrentPage}>
      {!pages.length && !loading && !error && <div className="pdf-empty"><FileText size={40} aria-hidden="true"/><strong>{t('No PDF yet')}</strong><p>{t('Compile your project to preview the document.')}</p></div>}
      {pages.map(page => <PdfPage key={page.pageNumber} page={page} width={width} onSource={navigateSource} />)}
    </div>
  </section>
}


