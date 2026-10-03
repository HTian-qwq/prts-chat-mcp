// Persistent, bounded JSON-lines adapter around the existing Terrarchive engine.
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { createInterface } from 'node:readline'

const [engineDir, releasesDir, action, releaseId] = process.argv.slice(2)
const [major, minor] = process.versions.node.split('.').map(Number)
const fault = (code, message) => Object.assign(new Error(message), { code })
const emit = (value) => process.stdout.write(JSON.stringify(value) + '\n')
if (major < 22 || (major === 22 && minor < 19)) {
  emit({ error: { code: 'NODE_VERSION_REQUIRED', message: 'Local retrieval requires Node.js >= 22.19; configure PRTS_NODE.' } })
  process.exit(1)
}
const load = (path) => import(pathToFileURL(join(engineDir, path)).href)
const installer = await load('src/installer.js')
if (action === 'install' || action === 'update') {
  const controller = new AbortController()
  const cancel = () => controller.abort()
  process.on('SIGINT', cancel)
  process.on('SIGTERM', cancel)
  try {
    const options = { releasesDir, signal: controller.signal,
      onProgress: (p) => console.error(JSON.stringify({ phase: p.phase, source: p.source,
        files_done: p.filesDone, files_total: p.filesTotal })) }
    if (releaseId) options.releaseId = releaseId
    if (action === 'install' && !releaseId) {
      try { options.releaseId = (await installer.readCurrentReleasePointer(releasesDir)).release_id }
      catch (error) { if (error.code !== 'ENOENT') throw error }
    }
    const result = await installer.ensureCorpusRelease(options)
    emit({ ...result, current: await installer.readCurrentReleasePointer(releasesDir) })
  } catch (error) {
    console.error(error.code || 'INSTALL_FAILED', error.message)
    process.exitCode = 1
  }
} else {
  // Reading and searching never make network requests, even if a future shared helper tries.
  globalThis.fetch = async () => { throw fault('LOCAL_NETWORK_DISABLED', 'Local tools do not access the network') }
  const { CorpusStore, corpusVersionSnapshot, assertCorpusVersion } = await load('src/store.js')
  const { executeSearch } = await load('shared/search.js')
  const { executeRead } = await load('shared/read.js')
  const { executeTimelineSearch } = await load('shared/timeline.js')
  const { attachRetravelerRelations } = await load('shared/entity-routing.js')
  const facade = await load('shared/tool-facade.js')
  const store = new CorpusStore({ releasesDir })
  const games = ['arknights', 'endfield']
  const same = (a, b) => a.release_id === b.release_id && a.data_version === b.data_version
  const asError = (value) => {
    if (value?.error) throw Object.assign(new Error(value.error.message), value.error)
    return value
  }
  async function current() {
    try { return await installer.readCurrentReleasePointer(releasesDir) }
    catch (error) {
      if (error.code === 'ENOENT') throw fault('CORPUS_NOT_INSTALLED',
        'Run prts-chat-mcp corpus install, or set PRTS_CORPUS_DIR to an existing Terrarchive releases directory.')
      throw error
    }
  }
  async function execute(method, args) {
    if (method === 'describe') return { corpus_search: facade.SEARCH_PARAMETERS,
      corpus_read: facade.READ_PARAMETERS, timeline_search: facade.TIMELINE_PARAMETERS }
    if (!['corpus_status', 'corpus_search', 'corpus_read', 'timeline_search'].includes(method)) {
      throw fault('INVALID_REQUEST', 'Unknown local operation')
    }
    if (!args || Array.isArray(args) || typeof args !== 'object') throw fault('INVALID_REQUEST', 'Arguments must be an object')
    let pointer
    try { pointer = await current() } catch (error) {
      if (method === 'corpus_status' && error.code === 'CORPUS_NOT_INSTALLED') {
        return { installed: false, network_access: false, message: error.message }
      }
      throw error
    }
    if (store.loaded && (store.releaseId !== pointer.release_id
        || (pointer.data_version && store.dataVersion !== pointer.data_version))) store.reset()
    if (method === 'corpus_status') {
      const manifest = await installer.validateLocalRelease(releasesDir, pointer.release_id)
      if (pointer.data_version && pointer.data_version !== manifest.data_version) {
        throw fault('PACKAGE_VERSION_MISMATCH', 'Current pointer and manifest disagree')
      }
      return { installed: true, release_id: pointer.release_id, data_version: manifest.data_version,
        document_count: manifest.document_count, compressed_bytes: manifest.compressed_size,
        packs: manifest.packs.map((p) => p.pack_id), loaded: store.loaded, network_access: false,
        cache: { body_bytes: store._shardCacheBytes, index_bytes: store._searchCacheBytes },
        memory: { rss_bytes: process.memoryUsage().rss, heap_bytes: process.memoryUsage().heapUsed } }
    }
    const schema = { corpus_search: facade.SEARCH_PARAMETERS, corpus_read: facade.READ_PARAMETERS,
      timeline_search: facade.TIMELINE_PARAMETERS }[method]
    if (Object.keys(args).some((k) => !Object.hasOwn(schema.properties, k))) {
      throw fault('INVALID_REQUEST', 'Unknown tool parameter')
    }
    await store.ready()
    const snapshot = corpusVersionSnapshot(store)
    let result
    if (method === 'corpus_search') {
      result = asError(await executeSearch(store, args, { allowedGames: games }))
      result = await attachRetravelerRelations(store, result, args, games)
    } else if (method === 'corpus_read') {
      const contract = await facade.modelReadToContract(args, store, games)
      contract.intent_id = `mcp-read-${randomUUID()}`
      result = facade.projectReadToolValue(asError(await executeRead(store, contract, {})), store)
    } else result = asError(await executeTimelineSearch(store, args))
    assertCorpusVersion(store, snapshot)
    if (!same(pointer, await current())) {
      store.reset()
      throw fault('PACKAGE_VERSION_MISMATCH', 'Corpus updated during retrieval; restart the query.')
    }
    return result
  }
  // Python admits one active operation and at most eight waiting callers.
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity })
  for await (const line of input) {
    let id = null
    try {
      if (Buffer.byteLength(line) > 65536) throw fault('INVALID_REQUEST', 'Request too large')
      const request = JSON.parse(line)
      id = request.id
      const result = await execute(request.method, request.arguments || {})
      const response = { id, result }
      if (Buffer.byteLength(JSON.stringify(response)) > 2 * 1024 * 1024) {
        throw fault('LOCAL_RESPONSE_TOO_LARGE', 'Reduce the requested page size')
      }
      emit(response)
    } catch (error) {
      const code = /^[A-Z][A-Z0-9_]{1,80}$/.test(error.code || '') ? error.code : 'LOCAL_CORPUS_ERROR'
      emit({ id, error: { code, message: code === 'LOCAL_CORPUS_ERROR'
        ? 'Unable to read the local corpus; check corpus status or reinstall it.'
        : String(error.message).slice(0, 2000), retryable: Boolean(error.retryable) } })
    }
  }
}
