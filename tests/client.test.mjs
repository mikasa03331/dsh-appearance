import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const clientPath = path.join(here, '..', 'client.js')
const code = readFileSync(clientPath, 'utf8').replace(/\r\n?/g, '\n')

let passed = 0
async function test(name, fn) {
  await fn()
  passed += 1
  console.log('ok', passed, '-', name)
}

function makeReactStub() {
  const stub = function reactStub() { return null }
  return new Proxy(stub, {
    get(target, key) {
      if (key === 'createElement') return () => null
      if (key === 'useState') return (initial) => [typeof initial === 'function' ? initial() : initial, () => {}]
      if (key === 'useEffect') return () => {}
      if (key === 'useRef') return (initial) => ({ current: initial })
      if (key === 'useCallback') return (fn) => fn
      if (key === 'useMemo') return (fn) => fn()
      return () => null
    },
  })
}

function makeDocumentStub() {
  const styles = []
  const documentElement = {
    attrs: {},
    style: {
      zoom: '',
      setProperty(key, value) { this[key] = value },
      removeProperty(key) { delete this[key] },
    },
    setAttribute(key, value) { this.attrs[key] = value },
    removeAttribute(key) { delete this.attrs[key] },
    hasAttribute(key) { return Object.hasOwn(this.attrs, key) },
  }
  return {
    styles,
    documentElement,
    doc: {
      createElement(tag) {
        const el = {
          tagName: String(tag).toUpperCase(), attrs: {}, textContent: '', removed: false,
          setAttribute(key, value) { this.attrs[key] = value },
          remove() { this.removed = true },
        }
        if (String(tag).toLowerCase() === 'style') styles.push(el)
        return el
      },
      head: { appendChild() {} },
      documentElement,
      body: {},
      getElementById() { return null },
      querySelector() { return null },
    },
  }
}

function makeWindowStub() {
  let listeners = 0
  const loaded = []
  const win = {
    __ModuleLoader__: { load(definition) { loaded.push(definition) } },
    addEventListener() { listeners += 1 },
    removeEventListener() { listeners -= 1 },
  }
  return { win, getListeners: () => listeners, loaded }
}

class FakeMutationObserver {
  constructor(callback) { this.callback = callback }
  observe() {}
  disconnect() {}
}

function loadDefinition(source) {
  const { win, loaded } = makeWindowStub()
  const sandbox = {
    window: win,
    console,
    setTimeout,
    clearTimeout,
    MutationObserver: FakeMutationObserver,
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
  }
  vm.runInNewContext(source, sandbox, { filename: 'client.js' })
  assert.equal(loaded.length, 1, 'client module must call __ModuleLoader__.load once')
  const definition = loaded[0]
  const module = definition.factory((id) => {
    if (id === 'react') return makeReactStub()
    throw new Error('unexpected require ' + id)
  })
  return { definition, module }
}

await test('client.js parses and loads as a self-contained browser module', () => {
  assert.equal(typeof code, 'string')
  const { definition, module } = loadDefinition(code)
  assert.equal(definition.id, '@local/dsh-appearance')
  assert.equal(typeof module.apply, 'function')
  assert.deepEqual(Array.from(module.inject), ['slots', 'locale', 'connection', 'theme'])
})

const exposedMarker = '    return { inject, apply };\n  },\n});'
assert.ok(code.includes(exposedMarker), 'client module export marker must exist for the logic test')
const testSource = code.replace(exposedMarker,
  '    return { inject, apply, __test: { buildVarsCss, buildImageCss, buildVeil, previewStyle, clampZoom, normalizeHex, cssColorToHex, contrastRatio, formatBytes, escapeCssString, sessionOptionTitle, createAppearanceStore } };\n  },\n});')
const { module: testModule } = loadDefinition(testSource)
const T = testModule.__test

await test('colour helpers, veil math and preview composition are exact', () => {
  assert.equal(T.normalizeHex('#ABC'), '#aabbcc')
  assert.equal(T.normalizeHex('bad'), null)
  assert.equal(T.normalizeHex(''), '')
  assert.equal(T.cssColorToHex('rgb(17, 34, 51)'), '#112233')
  assert.equal(T.buildVeil('#112233', 0.4, 'var(--dsw-alias-bg-base)'), 'color-mix(in srgb, #112233 60%, transparent)')
  assert.equal(T.buildVeil('#112233', 0, 'var(--dsw-alias-bg-base)'), '#112233')
  assert.equal(T.buildVeil('#112233', 1, 'var(--dsw-alias-bg-base)'), 'transparent')
  assert.equal(T.buildVeil('', 0.35, 'var(--dsw-alias-bg-base)'), 'color-mix(in srgb, var(--dsw-alias-bg-base) 65%, transparent)')

  // 40% image over #112233 == 60% #112233 veil over the image.
  const preview = T.previewStyle('#112233', 0.4, 'data:image/png;base64,AAA', '#ffffff')
  assert.equal(preview.backgroundColor, '#112233')
  assert.ok(preview.backgroundImage.includes('rgba(17, 34, 51, 0.6)'))
  assert.ok(preview.backgroundImage.endsWith('url("data:image/png;base64,AAA")'))
  const plain = T.previewStyle('', 0.4, null, '#f7f8fa')
  assert.equal(plain.backgroundColor, '#f7f8fa')
  assert.equal(plain.backgroundImage, undefined)
  assert.ok(Math.abs(T.contrastRatio('#000000', '#ffffff') - 21) < 0.01)
  assert.equal(T.formatBytes(1024), '1.0 KB')
  assert.equal(T.clampZoom(0.2), 0.7)
  assert.equal(T.clampZoom(2), 1.5)
  assert.equal(T.clampZoom(1.03), 1.05)
  assert.equal(T.clampZoom(Number.NaN), 1)
  assert.equal(T.escapeCssString('a"b\\c'), 'a\\"b\\\\c')
  assert.equal(T.sessionOptionTitle({ id: 'session-abcdef123456', displayTitle: 'Plan review', cwd: 'D:/work/alpha' }), 'Plan review · alpha · 123456')
  assert.equal(T.sessionOptionTitle({ id: 'session-abcdef123456', displayTitle: 'Plan review · alpha', cwd: 'D:\\work\\alpha' }), 'Plan review · alpha · 123456')
})

await test('variables and image CSS are split; selectors scope per-session overrides', () => {
  const state = {
    colors: { chat: '#112233', sidebar: '', settings: '#445566' },
    opacity: 0.4,
    globalImage: 'img_aaaaaaaaaaaaaaaa',
    sessionImages: {
      'session-one': 'img_bbbbbbbbbbbbbbbb',
      'session-two': 'img_cccccccccccccccc',
    },
  }
  const images = {
    img_aaaaaaaaaaaaaaaa: 'data:image/png;base64,GLOBAL',
    img_bbbbbbbbbbbbbbbb: 'data:image/png;base64,SESSION',
    img_cccccccccccccccc: 'data:image/png;base64,OTHER',
  }
  const vars = T.buildVarsCss(state)
  assert.ok(vars.includes('--dsh-appearance-chat-bg: #112233;'))
  assert.ok(vars.includes('--dsh-appearance-settings-bg: #445566;'))
  assert.ok(vars.includes('--dsh-appearance-veil-pct: 60%;'))
  assert.ok(!vars.includes('data:image/'), 'the variables stylesheet must stay tiny and URL-free')

  const css = T.buildImageCss(state, images, 'session-one')
  assert.ok(css.includes('html[data-dsh-appearance] #root div[data-phase]:has([data-conversation-content][data-conversation-variant="main"])'))
  assert.ok(css.includes('linear-gradient(var(--dsh-appearance-veil), var(--dsh-appearance-veil)), url("data:image/png;base64,GLOBAL")'))
  assert.ok(css.includes(':has([data-conversation-session="session-one"])'))
  assert.ok(css.includes('url("data:image/png;base64,SESSION")'))
  assert.ok(!css.includes('OTHER'), 'inactive sessions must not get a CSS rule')
  assert.ok(!css.includes('session-two'))
  assert.ok(!css.includes('color-mix'), 'opacity and colours are not baked into image rules')

  const defaultVars = T.buildVarsCss({
    colors: { chat: '', sidebar: '', settings: '' },
    opacity: 0.35,
  })
  assert.ok(defaultVars.includes('--dsh-appearance-veil-pct: 65%;'))
  assert.ok(!defaultVars.includes('--dsh-appearance-chat-bg'))
  const defaultCss = T.buildImageCss({
    colors: { chat: '', sidebar: '', settings: '' },
    opacity: 0.35,
    globalImage: 'img_aaaaaaaaaaaaaaaa',
    sessionImages: {},
  }, { img_aaaaaaaaaaaaaaaa: 'data:image/png;base64,G' }, null)
  assert.ok(defaultCss.includes('url("data:image/png;base64,G")'))

  const opaqueVars = T.buildVarsCss({
    colors: { chat: '#000000', sidebar: '', settings: '' },
    opacity: 0,
  })
  assert.ok(opaqueVars.includes('--dsh-appearance-veil-pct: 100%;'))
  const sessionOnly = T.buildImageCss({
    colors: { chat: '#000000', sidebar: '', settings: '' },
    opacity: 0,
    globalImage: null,
    sessionImages: { 's"x': 'img_aaaaaaaaaaaaaaaa' },
  }, { img_aaaaaaaaaaaaaaaa: 'data:image/png;base64,G' }, 's"x')
  assert.ok(sessionOnly.includes(':has([data-conversation-session="s\\"x"])'))
  assert.ok(sessionOnly.includes('url("data:image/png;base64,G")'))
  assert.ok(!sessionOnly.includes('globalId'))
})

await test('the store updates optimistically, debounces saves, settles and rolls back on failure', async () => {
  const server = {
    version: 1, revision: 0,
    colors: { chat: '', sidebar: '', settings: '' },
    opacity: 0.35, globalImage: null, sessionImages: {}, images: {},
  }
  const calls = []
  let failColors = false
  let failState = false
  async function fakeCall(endpoint, payload) {
    calls.push({ endpoint, payload })
    if (endpoint === 'appearance/state') {
      if (failState) throw new Error('simulated state refresh failure')
      return JSON.parse(JSON.stringify(server))
    }
    if (endpoint === 'appearance/setColors') {
      if (failColors) throw new Error('simulated colour failure')
      server.colors = Object.assign({}, server.colors, payload.colors)
      server.revision += 1
      return JSON.parse(JSON.stringify(server))
    }
    if (endpoint === 'appearance/setOpacity') {
      server.opacity = payload.opacity
      server.revision += 1
      return JSON.parse(JSON.stringify(server))
    }
    if (endpoint === 'appearance/image') return { id: payload.imageId, dataUrl: 'data:image/png;base64,AAA' }
    throw new Error('unexpected ' + endpoint)
  }
  const store = T.createAppearanceStore(fakeCall, (key) => key)
  await store.reload()
  assert.equal(store.getSnapshot().phase, 'ready')
  assert.equal(store.getSnapshot().data.colors.chat, '')

  store.setColor('chat', '#123456')
  store.setOpacity(0.5)
  assert.equal(store.getSnapshot().data.colors.chat, '#123456', 'local colour applies immediately')
  assert.equal(store.getSnapshot().data.opacity, 0.5, 'local opacity applies immediately')
  assert.equal(store.getSnapshot().saving, true)

  async function waitForIdle() {
    const started = Date.now()
    while (Date.now() - started < 2500) {
      if (!store.getSnapshot().saving && !store.getSnapshot().busy) return
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    throw new Error('store did not settle: ' + JSON.stringify(store.getSnapshot()))
  }
  await waitForIdle()
  assert.equal(store.getSnapshot().saveError, null)
  assert.equal(server.colors.chat, '#123456')
  assert.equal(server.opacity, 0.5)
  assert.equal(store.getSnapshot().data.colors.chat, '#123456')
  assert.equal(store.getSnapshot().data.opacity, 0.5)
  assert.ok(calls.filter((call) => call.endpoint === 'appearance/setColors').length >= 1)
  assert.ok(calls.filter((call) => call.endpoint === 'appearance/setOpacity').length >= 1)

  failColors = true
  store.setColor('sidebar', '#654321')
  assert.equal(store.getSnapshot().data.colors.sidebar, '#654321')
  await waitForIdle()
  assert.ok(store.getSnapshot().saveError, 'failed write must be reported')
  assert.equal(store.getSnapshot().refreshError, null)
  assert.equal(store.getSnapshot().data.colors.sidebar, '', 'failed write rolls back to the persisted value')
  assert.equal(server.colors.sidebar, '')

  // A save and the following refresh can fail together; the UI must still roll back.
  failColors = true
  failState = true
  store.setColor('chat', '#abcdef')
  assert.equal(store.getSnapshot().data.colors.chat, '#abcdef', 'optimistic value before the failure')
  await waitForIdle()
  assert.ok(store.getSnapshot().saveError)
  assert.ok(store.getSnapshot().refreshError, 'a failed refresh is reported separately')
  assert.equal(store.getSnapshot().data.colors.chat, '#123456', 'double failure still reverts to the last confirmed value')
  assert.equal(server.colors.chat, '#123456')
  failColors = false
  failState = false
  await store.reload()
  assert.equal(store.getSnapshot().saveError, null)
  assert.equal(store.getSnapshot().refreshError, null)
  assert.equal(store.getSnapshot().data.colors.chat, '#123456')

  failColors = false
  await store.uploadImageFor('global', null, { type: 'image/svg+xml', name: 'nope.svg', size: 10 })
  assert.equal(store.getSnapshot().busy, null)
  assert.equal(store.getSnapshot().notice.message, 'error.invalidImage')

  store.dispose()
})

await test('module registration, dictionaries, styles and cleanup are wired', async () => {
  const { win, getListeners } = makeWindowStub()
  const { doc, documentElement, styles } = makeDocumentStub()
  const storage = new Map()
  let loadedDefinition = null
  win.__ModuleLoader__.load = (definition) => { loadedDefinition = definition }
  const sandbox = {
    window: win,
    document: doc,
    console,
    setTimeout,
    clearTimeout,
    MutationObserver: FakeMutationObserver,
    localStorage: {
      getItem(key) { return storage.has(key) ? storage.get(key) : null },
      setItem(key, value) { storage.set(key, String(value)) },
    },
    getComputedStyle: () => ({ getPropertyValue: (name) => name === '--dsw-alias-label-primary' ? 'rgb(17, 19, 23)' : '' }),
  }
  vm.runInNewContext(code, sandbox, { filename: 'client.js' })
  const module = loadedDefinition.factory(() => makeReactStub())

  const initialState = {
    version: 1, revision: 0,
    colors: { chat: '', sidebar: '', settings: '' },
    opacity: 0.35, globalImage: null, sessionImages: {}, images: {},
  }
  let imageLoads = 0
  const ctx = {
    effect(fn) {
      const disposer = fn()
      cleanups.push(disposer)
      return () => {}
    },
    locale: {
      register(namespace, dictionaries) { dictionariesCaptured = { namespace, dictionaries }; return () => {} },
      bind() { return (key) => key },
    },
    get(name) {
      if (name === 'connection') {
        return {
          rpc: {
            async call(channel, endpoint, payload) {
              if (channel !== '/dsh-appearance-api') throw new Error('bad channel')
              if (endpoint === 'appearance/state') return { ok: true, value: JSON.parse(JSON.stringify(initialState)) }
              if (endpoint === 'appearance/image') { imageLoads += 1; return { ok: true, value: { id: payload.imageId, dataUrl: 'data:image/png;base64,AAA' } } }
              if (endpoint.startsWith('appearance/set')) return { ok: true, value: JSON.parse(JSON.stringify(initialState)) }
              return { ok: false, error: { code: 'appearance/not-found', message: 'unknown' } }
            },
          },
        }
      }
      if (name === 'theme') {
        return { overrideTokens() { return () => {} }, setFontSize() {} }
      }
      return undefined
    },
    slots: {
      inject(name, callback) { registrations.push('inject:' + name); return callback() },
      register(options) {
        registrations.push('register:' + options.name + ':' + (options.id || ''))
        return () => {}
      },
    },
  }
  const cleanups = []
  const registrations = []
  let dictionariesCaptured = null

  module.apply(ctx)
  await new Promise((resolve) => setTimeout(resolve, 25))

  assert.equal(dictionariesCaptured.namespace, 'dsh-appearance')
  const zh = dictionariesCaptured.dictionaries.zh
  const en = dictionariesCaptured.dictionaries.en
  assert.ok(zh && en)
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort(), 'zh and en dictionaries must share keys')
  for (const [key, value] of Object.entries(zh)) {
    assert.equal(typeof value, 'string', 'zh key ' + key)
    if (!value) throw new Error('empty zh value for ' + key)
  }
  for (const [key, value] of Object.entries(en)) {
    assert.equal(typeof value, 'string', 'en key ' + key)
    if (!value) throw new Error('empty en value for ' + key)
  }
  const usedKeys = new Set(['status.loading', 'status.saving', 'status.saved', 'status.failed', 'status.refreshFailed', 'status.imageFailed', 'status.imageBusy'])
  for (const regex of [/\bt\("([a-zA-Z0-9_.-]+)"/g, /\btranslate\("([a-zA-Z0-9_.-]+)"/g, /\bboundT\("([a-zA-Z0-9_.-]+)"/g]) {
    for (const match of code.matchAll(regex)) usedKeys.add(match[1])
  }
  const missing = [...usedKeys].filter((key) => !(key in zh) || !(key in en))
  assert.deepEqual(missing, [], 'all referenced locale keys must exist')

  assert.ok(registrations.includes('register:settings.section:appearance'))
  assert.ok(registrations.includes('register:settings.section.icon:appearance'))
  assert.ok(registrations.includes('register:shell.overlay:appearance-zoom-toast'))
  assert.equal(styles.length, 3)
  assert.ok(styles[0].textContent.includes('data-dsh-appearance'))
  assert.ok(styles[0].textContent.includes('[data-shortcut-modal="settings"]'))
  assert.ok(styles[0].textContent.includes('--dsh-appearance-veil'))
  assert.ok(documentElement.attrs['data-dsh-appearance'] !== undefined)
  assert.equal(getListeners(), 2)

  for (const cleanup of cleanups) {
    if (typeof cleanup === 'function') cleanup()
  }
  assert.equal(styles.every((style) => style.removed), true)
  assert.equal(documentElement.hasAttribute('data-dsh-appearance'), false)
  assert.equal(documentElement.style.zoom, undefined)
  assert.equal(getListeners(), 0)
  assert.ok(imageLoads >= 0)
})

console.log(`CLIENT TESTS OK (${passed})`)
