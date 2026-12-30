import assert from 'node:assert/strict'
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { apply } from '../index.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const workRoot = path.resolve(here, '.tmp')
const dshHome = path.join(workRoot, `rpc-${process.pid}-${Date.now()}`)
const previousHome = process.env.DSH_HOME
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgQIAH7G0WQAAAABJRU5ErkJggg==',
  'base64',
)

let channel = null
let handler = null
const disposers = []

const ctx = {
  effect(fn) {
    const disposer = fn()
    if (typeof disposer === 'function') disposers.push(disposer)
    return () => {}
  },
  inject(names, callback) {
    if (!names.includes('connection')) return
    callback({
      logger: { info() {} },
      connection: {
        rpc: {
          handle(pathName, fn) {
            channel = pathName
            handler = fn
            return () => {}
          },
        },
      },
    })
  },
}

function owner() {
  return { principal: { kind: 'owner' } }
}

async function rpc(endpoint, payload, peer = owner()) {
  return handler(endpoint, payload, undefined, peer)
}

try {
  await fsp.mkdir(workRoot, { recursive: true })
  process.env.DSH_HOME = dshHome
  await apply(ctx)
  assert.equal(channel, '/dsh-appearance-api')
  assert.equal(typeof handler, 'function')

  let result = await rpc('appearance/state', {})
  assert.equal(result.ok, true)
  assert.equal(result.value.colors.chat, '')
  assert.equal(result.value.opacity, 0.35)

  result = await rpc('appearance/setColors', { colors: { chat: '#ABCDEF', settings: '#123' } })
  assert.equal(result.ok, true)
  assert.equal(result.value.colors.chat, '#abcdef')
  assert.equal(result.value.colors.settings, '#112233')

  result = await rpc('appearance/setOpacity', { opacity: 0.42 })
  assert.equal(result.ok, true)
  assert.equal(result.value.opacity, 0.42)

  result = await rpc('appearance/upload', { name: 'rpc.png', mime: 'image/png', base64: png.toString('base64'), width: 1, height: 1 })
  assert.equal(result.ok, true, JSON.stringify(result))
  const imageId = result.value.image.id
  assert.match(imageId, /^img_[0-9a-f]{16}$/u)
  assert.ok(result.value.dataUrl.startsWith('data:image/png;base64,'))

  result = await rpc('appearance/setGlobalImage', { imageId })
  assert.equal(result.ok, true)
  assert.equal(result.value.globalImage, imageId)
  assert.ok(result.value.images[imageId])

  result = await rpc('appearance/setSessionImage', { sessionId: 'session-rpc-test', imageId })
  assert.equal(result.ok, true)
  assert.equal(result.value.sessionImages['session-rpc-test'], imageId)

  result = await rpc('appearance/image', { imageId })
  assert.equal(result.ok, true)
  assert.equal(result.value.id, imageId)
  assert.ok(result.value.dataUrl.startsWith('data:image/png;base64,'))

  result = await rpc('appearance/state', {}, { principal: { kind: 'guest' } })
  assert.equal(result.ok, false)
  assert.equal(result.error.code, 'appearance/forbidden')

  result = await rpc('appearance/nope', {})
  assert.equal(result.ok, false)
  assert.equal(result.error.code, 'appearance/not-found')

  result = await rpc('appearance/setColors', { colors: { chat: 'orange' } })
  assert.equal(result.ok, false)
  assert.equal(result.error.code, 'appearance/invalid')

  result = await rpc('appearance/setSessionImage', { sessionId: '../bad', imageId: null })
  assert.equal(result.ok, false)
  assert.equal(result.error.code, 'appearance/invalid')

  const stateFile = path.join(dshHome, 'storages', 'dsh_appearance', 'state.json')
  const saved = JSON.parse(await fsp.readFile(stateFile, 'utf8'))
  assert.equal(saved.colors.chat, '#abcdef')
  assert.equal(saved.globalImage, imageId)
  assert.equal(saved.sessionImages['session-rpc-test'], imageId)

  for (const dispose of disposers) dispose()
  await new Promise((resolve) => setTimeout(resolve, 20))
  console.log('RPC TESTS OK')
} finally {
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  await fsp.rm(dshHome, { recursive: true, force: true }).catch(() => {})
}
