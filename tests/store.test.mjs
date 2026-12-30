import assert from 'node:assert/strict'
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  AppearanceError,
  AppearanceStore,
  DEFAULT_OPACITY,
  MAX_IMAGE_BYTES,
  normalizeColor,
  normalizeOpacity,
  normalizeSessionId,
  sniffImageMime,
} from '../src/store.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const workRoot = path.resolve(here, '.tmp')
let passed = 0

async function test(name, fn) {
  await fn()
  passed += 1
  console.log('ok', passed, '-', name)
}

function tempDir(name) {
  return path.join(workRoot, `${name}-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`)
}

// A 1x1 transparent PNG (valid contents for the magic-number and storage checks).
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgQIAH7G0WQAAAABJRU5ErkJggg==',
  'base64',
)
const PNG_2 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
)
const B64 = PNG_1X1.toString('base64')
const B64_2 = PNG_2.toString('base64')

await fsp.rm(workRoot, { recursive: true, force: true })
await fsp.mkdir(workRoot, { recursive: true })

try {
  await test('normalizes colours and opacity at the storage boundary', () => {
    assert.equal(normalizeColor(''), '')
    assert.equal(normalizeColor(null), '')
    assert.equal(normalizeColor('#ABC'), '#aabbcc')
    assert.equal(normalizeColor(' #112233 '), '#112233')
    assert.throws(() => normalizeColor('red'), (error) => error instanceof AppearanceError && error.code === 'appearance/invalid')
    assert.throws(() => normalizeColor('#12'), AppearanceError)
    assert.equal(normalizeOpacity(0), 0)
    assert.equal(normalizeOpacity(0.3456), 0.346)
    assert.equal(normalizeOpacity(1), 1)
    assert.throws(() => normalizeOpacity(1.1), AppearanceError)
    assert.throws(() => normalizeOpacity(Number.NaN), AppearanceError)
    assert.equal(normalizeSessionId('session-123:abc_1'), 'session-123:abc_1')
    assert.throws(() => normalizeSessionId('__proto__'), AppearanceError)
    assert.equal(sniffImageMime(PNG_1X1), 'image/png')
    assert.equal(sniffImageMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg')
    assert.equal(sniffImageMime(Buffer.from('RIFFxxxxWEBP', 'ascii')), 'image/webp')
    assert.equal(sniffImageMime(Buffer.from('not an image')), null)
  })

  await test('initializes defaults and survives restart without losing colours or images', async () => {
    const dshHome = tempDir('basic')
    const store = new AppearanceStore({ dshHome })
    await store.init()
    const initial = await store.state()
    assert.equal(initial.version, 1)
    assert.equal(initial.opacity, DEFAULT_OPACITY)
    assert.deepEqual(initial.colors, { chat: '', sidebar: '', settings: '' })
    assert.equal(initial.globalImage, null)
    assert.deepEqual(initial.sessionImages, {})
    assert.deepEqual(initial.images, {})

    let state = await store.setColors({ chat: '#fafafa', sidebar: '#aabbcc' })
    assert.equal(state.colors.chat, '#fafafa')
    assert.equal(state.colors.sidebar, '#aabbcc')
    assert.equal(state.colors.settings, '')
    state = await store.setColors({ settings: '#123' })
    assert.equal(state.colors.settings, '#112233')
    state = await store.setOpacity(0.6)
    assert.equal(state.opacity, 0.6)

    const uploaded = await store.upload({ name: 'first.png', mime: 'image/png', base64: B64, width: 1, height: 1 })
    assert.equal(uploaded.image.mime, 'image/png')
    assert.equal(uploaded.image.width, 1)
    assert.equal(uploaded.image.bytes, PNG_1X1.length)
    assert.ok(uploaded.dataUrl.startsWith('data:image/png;base64,'))
    const imageId = uploaded.image.id
    state = await store.setGlobalImage({ imageId })
    assert.equal(state.globalImage, imageId)
    state = await store.setSessionImage({ sessionId: 'session-abc', imageId })
    assert.equal(state.sessionImages['session-abc'], imageId)

    const image = await store.image({ imageId })
    assert.equal(image.dataUrl, uploaded.dataUrl)
    await store.dispose()

    const reloaded = new AppearanceStore({ dshHome })
    await reloaded.init()
    const restored = await reloaded.state()
    assert.deepEqual(restored.colors, { chat: '#fafafa', sidebar: '#aabbcc', settings: '#112233' })
    assert.equal(restored.opacity, 0.6)
    assert.equal(restored.globalImage, imageId)
    assert.equal(restored.sessionImages['session-abc'], imageId)
    assert.equal(restored.images[imageId].name, 'first.png')
    await reloaded.dispose()
  })

  await test('garbage-collects images only when they lose their last reference', async () => {
    const dshHome = tempDir('gc')
    const store = new AppearanceStore({ dshHome })
    await store.init()
    const first = await store.upload({ name: 'one.png', mime: 'image/png', base64: B64, width: 1, height: 1 })
    const second = await store.upload({ name: 'two.png', mime: 'image/png', base64: B64_2, width: 1, height: 1 })
    const id1 = first.image.id
    const id2 = second.image.id
    await store.setGlobalImage({ imageId: id1 })
    await store.setSessionImage({ sessionId: 'session-1', imageId: id1 })
    let state = await store.setGlobalImage({ imageId: id2 })
    assert.ok(state.images[id1], 'image still referenced by a session')
    assert.ok(state.images[id2])
    state = await store.setSessionImage({ sessionId: 'session-1', imageId: id2 })
    assert.equal(state.images[id1], undefined, 'unreferenced image metadata is removed')
    await assert.rejects(() => fsp.access(path.join(dshHome, 'storages', 'dsh_appearance', 'images', id1 + '.png')))
    await store.setGlobalImage({ imageId: null })
    state = await store.setSessionImage({ sessionId: 'session-1', imageId: null })
    assert.equal(state.globalImage, null)
    assert.deepEqual(state.sessionImages, {})
    assert.deepEqual(state.images, {})
    await assert.rejects(() => fsp.access(path.join(dshHome, 'storages', 'dsh_appearance', 'images', id2 + '.png')))
    await assert.rejects(() => store.image({ imageId: id2 }), (error) => error.code === 'appearance/not-found')
    await store.dispose()
  })

  await test('rejects invalid colours, unknown images and malformed uploads', async () => {
    const dshHome = tempDir('invalid')
    const store = new AppearanceStore({ dshHome })
    await store.init()
    await assert.rejects(() => store.setColors({ chat: 'blue' }), (error) => error.code === 'appearance/invalid')
    await assert.rejects(() => store.setColors({ nope: '#fff' }), AppearanceError)
    await assert.rejects(() => store.setOpacity(-0.1), AppearanceError)
    await assert.rejects(() => store.setOpacity(1.5), AppearanceError)
    await assert.rejects(() => store.setGlobalImage({ imageId: 'img_0000000000000000' }), AppearanceError)
    await assert.rejects(() => store.setSessionImage({ sessionId: 'bad id!', imageId: null }), AppearanceError)
    await assert.rejects(() => store.upload({ name: 'bad.png', mime: 'image/png', base64: 'not-base64', width: 1, height: 1 }), AppearanceError)
    await assert.rejects(() => store.upload({ name: 'bad.png', mime: 'image/png', base64: Buffer.from('plain text').toString('base64'), width: 1, height: 1 }), AppearanceError)
    // The declared MIME type must match the actual magic number.
    const jpegHeader = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0])
    await assert.rejects(() => store.upload({ name: 'mismatch.png', mime: 'image/png', base64: jpegHeader.toString('base64'), width: 1, height: 1 }), AppearanceError)
    await assert.rejects(() => store.upload({ name: 'mismatch.png', mime: 'image/png', base64: Buffer.from('RIFFxxxxWEBP').toString('base64'), width: 1, height: 1 }), AppearanceError)
    await assert.rejects(() => store.upload({ name: 'big.png', mime: 'image/png', base64: Buffer.alloc(MAX_IMAGE_BYTES + 1, 0x41).toString('base64'), width: 1, height: 1 }), AppearanceError)
    await assert.rejects(() => store.upload({ name: 'zero.png', mime: 'image/png', base64: B64, width: 0, height: 1 }), AppearanceError)
    await assert.rejects(() => store.upload({ name: 'svg.svg', mime: 'image/svg+xml', base64: B64, width: 1, height: 1 }), AppearanceError)
    await store.dispose()
  })

  await test('repairs stale image files and orphan files on startup, but preserves corrupt JSON', async () => {
    const dshHome = tempDir('repair')
    const store = new AppearanceStore({ dshHome })
    await store.init()
    const uploaded = await store.upload({ name: 'orphan.png', mime: 'image/png', base64: B64, width: 1, height: 1 })
    const imageId = uploaded.image.id
    await store.dispose()
    const imagesDir = path.join(dshHome, 'storages', 'dsh_appearance', 'images')
    // The uploaded image is unreferenced; startup must prune it as an orphan.
    const repaired = new AppearanceStore({ dshHome })
    await repaired.init()
    const state = await repaired.state()
    assert.equal(state.images[imageId], undefined)
    const leftovers = await fsp.readdir(imagesDir)
    assert.deepEqual(leftovers, [])
    await repaired.dispose()

    const corruptHome = tempDir('corrupt')
    const corruptDir = path.join(corruptHome, 'storages', 'dsh_appearance')
    await fsp.mkdir(corruptDir, { recursive: true })
    const stateFile = path.join(corruptDir, 'state.json')
    await fsp.writeFile(stateFile, '{ definitely not json', 'utf8')
    const corrupt = new AppearanceStore({ dshHome: corruptHome })
    await assert.rejects(() => corrupt.init(), (error) => error instanceof AppearanceError && error.code === 'appearance/corrupt')
    assert.equal(await fsp.readFile(stateFile, 'utf8'), '{ definitely not json')
  })

  await test('serializes concurrent mutations and persists the final state', async () => {
    const dshHome = tempDir('concurrent')
    const store = new AppearanceStore({ dshHome })
    await store.init()
    await Promise.all([
      store.setColors({ chat: '#111111' }),
      store.setColors({ sidebar: '#222222' }),
      store.setOpacity(0.25),
      store.setColors({ settings: '#333333' }),
    ])
    await store.flush()
    const state = await store.state()
    assert.deepEqual(state.colors, { chat: '#111111', sidebar: '#222222', settings: '#333333' })
    assert.equal(state.opacity, 0.25)
    await store.dispose()
  })
} finally {
  await fsp.rm(workRoot, { recursive: true, force: true }).catch(() => {})
}

console.log(`STORE TESTS OK (${passed})`)
