import { searchSources, type Source, type SearchOptions } from './navigationModel'

self.onmessage = (event: MessageEvent<{ sources: Source[]; options: SearchOptions }>) => {
  try { self.postMessage({ result: searchSources(event.data.sources, event.data.options) }) }
  catch { self.postMessage({ error: 'Invalid regular expression' }) }
}
