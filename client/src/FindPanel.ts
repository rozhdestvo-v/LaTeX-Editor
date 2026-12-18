import { EditorView, keymap, runScopeHandlers, type Panel } from '@codemirror/view'
import { Prec } from '@codemirror/state'
import { SearchQuery, closeSearchPanel, findNext, findPrevious, getSearchQuery, openSearchPanel, replaceAll, replaceNext, search, searchPanelOpen, selectMatches, setSearchQuery } from '@codemirror/search'

function createFindPanel(view: EditorView): Panel {
  const dom = document.createElement('div')
  dom.className = 'cm-search studio-find'
  dom.setAttribute('role', 'search')
  const row = document.createElement('div')
  row.className = 'find-row'
  const replacement = document.createElement('div')
  replacement.className = 'find-row'
  replacement.hidden = true
  const labels: [HTMLElement, string][] = []
  function input(parent: HTMLElement, label: string) {
    const field = document.createElement('input')
    field.type = 'text'
    field.className = 'find-input'
    labels.push([field, label])
    field.addEventListener('input', commit)
    parent.append(field)
    return field
  }
  function button(parent: HTMLElement, text: string, label: string, action: () => void, toggle = false) {
    const control = document.createElement('button')
    control.type = 'button'
    control.textContent = text
    labels.push([control, label])
    if (toggle) control.setAttribute('aria-pressed', 'false')
    control.onclick = action
    parent.append(control)
    return control
  }
  function pressed(control: HTMLElement) { return control.getAttribute('aria-pressed') === 'true' }
  function setPressed(control: HTMLElement, value: boolean) { control.setAttribute('aria-pressed', String(value)) }
  function option(parent: HTMLElement, text: string, label: string) {
    const control = button(parent, text, label, () => { setPressed(control, !pressed(control)); commit() }, true)
    return control
  }
  const expand = button(row, '›', 'Toggle replace', () => showReplace(replacement.hidden), true)
  const field = input(row, 'Find')
  field.setAttribute('main-field', 'true')
  const caseControl = option(row, 'Aa', 'match case')
  const word = option(row, 'ab', 'by word')
  const regexp = option(row, '.*', 'regexp')
  const count = document.createElement('span')
  count.className = 'find-count'
  count.setAttribute('role', 'status')
  row.append(count)
  const previous = button(row, '↑', 'previous', () => findPrevious(view))
  const next = button(row, '↓', 'next', () => findNext(view))
  const all = button(row, '≡', 'all', () => selectMatches(view))
  button(row, '×', 'close', () => closeSearchPanel(view))
  const replaceField = input(replacement, 'Replace')
  const replace = button(replacement, '↦', 'replace', () => replaceNext(view))
  const replaceEvery = button(replacement, '⇉', 'replace all', () => replaceAll(view))
  const error = document.createElement('div')
  error.className = 'find-error'
  error.setAttribute('role', 'status')
  dom.append(row, replacement, error)

  function showReplace(open: boolean) {
    if (view.state.readOnly) return
    replacement.hidden = !open
    expand.textContent = open ? '⌄' : '›'
    setPressed(expand, open)
  }
  let countedDoc = view.state.doc
  let countedQuery: SearchQuery | undefined
  let matches: { from: number; to: number }[] = []
  let capped = false
  function render() {
    const query = getSearchQuery(view.state)
    if (field.value !== query.search) field.value = query.search
    if (replaceField.value !== query.replace) replaceField.value = query.replace
    setPressed(caseControl, query.caseSensitive)
    setPressed(word, query.wholeWord)
    setPressed(regexp, query.regexp)
    for (const [element, label] of labels) {
      const phrase = view.state.phrase(label)
      element.title = phrase
      element.setAttribute('aria-label', phrase)
      if (element instanceof HTMLInputElement) element.placeholder = phrase
    }
    const invalid = !!query.search && !query.valid
    field.setAttribute('aria-invalid', String(invalid))
    error.textContent = invalid ? view.state.phrase('Invalid regular expression') : ''
    for (const control of [previous, next, all, replace, replaceEvery]) control.disabled = !query.valid
    expand.hidden = view.state.readOnly
    if (countedDoc !== view.state.doc || !countedQuery?.eq(query)) {
      countedDoc = view.state.doc
      countedQuery = query
      matches = []
      capped = false
      if (query.valid && countedDoc.length <= 100_000 && !query.regexp) {
        const cursor = query.getCursor(view.state)
        for (let hit = cursor.next(); !hit.done; hit = cursor.next()) {
          if (matches.length === 500) { capped = true; break }
          matches.push(hit.value)
        }
      }
    }
    const selection = view.state.selection.main
    const selected = matches.findIndex(hit => hit.from === selection.from && hit.to === selection.to)
    count.textContent = query.valid && countedDoc.length <= 100_000 && !query.regexp
      ? (selected < 0 ? '' : selected + 1 + '/') + matches.length + (capped ? '+' : '') : ''
  }
  function commit() {
    const query = new SearchQuery({ search: field.value, replace: replaceField.value,
      caseSensitive: pressed(caseControl), wholeWord: pressed(word), regexp: pressed(regexp) })
    if (!query.eq(getSearchQuery(view.state))) view.dispatch({ effects: setSearchQuery.of(query) })
  }
  dom.onkeydown = event => {
    if (runScopeHandlers(view, event, 'search-panel')) event.preventDefault()
    else if (event.key === 'Enter' && event.target === field) {
      event.preventDefault()
      if (event.shiftKey) findPrevious(view)
      else findNext(view)
    } else if (event.key === 'Enter' && event.target === replaceField) {
      event.preventDefault()
      replaceNext(view)
    }
  }
  dom.addEventListener('show-replace', () => showReplace(true))
  render()
  return { dom, top: true, mount: () => { field.focus(); field.select() }, update: render }
}

export const studioFind = [
  search({ top: true, createPanel: createFindPanel }),
  Prec.highest(keymap.of([{
    key: 'Mod-f', scope: 'editor search-panel', run(view) {
      return searchPanelOpen(view.state) ? closeSearchPanel(view) : openSearchPanel(view)
    },
  }, {
    key: 'Mod-h', scope: 'editor search-panel', run(view) {
      openSearchPanel(view)
      view.dom.querySelector('.studio-find')?.dispatchEvent(new Event('show-replace'))
      return true
    },
  }])),
]
