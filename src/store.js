import { randomBytes } from 'node:crypto'
import { promises as fsp } from 'node:fs'
import path from 'node:path'

/** Directory owned by this plugin under DSH_HOME/storages. */
export const ROOT_DIR = 'dsh_appearance'
export const STATE_VERSION = 1
export const COLOR_REGIONS = Object.freeze(['chat', 'sidebar', 'settings'])
export const DEFAULT_OPACITY = 0.35
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024
export const MAX_IMAGES = 64
export const MAX_SESSIONS = 500
export const MAX_IMAGE_SIDE = 8192
export const MAX_NAME_LENGTH = 160

const COLOR_RE = /^#[0-9a-f]{6}$/iu
const SESSION_RE = /^[A-Za-z0-9_.:-]{1,300}$/u
const IMAGE_ID_RE = /^img_[0-9a-f]{16}$/u
const IMAGE_FILE_RE = /^img_[0-9a-f]{16}\.(?:png|jpg|webp)$/u
const IMAGE_MIMES = Object.freeze({
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
})

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/** Error carrying a stable code for the RPC boundary. */
export class AppearanceError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'AppearanceError'
    this.code = code
  }
}

export function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function errorMessage(error) {
  if (error instanceof Error) return error.message
  return typeof error === 'string' ? error : String(error)
}

export function clipText(value, max = 300) {
  const text = typeof value === 'string' ? value : String(value ?? '')
  return text.length > max ? `${text.slice(0, Math.max(0, max - 1))}…` : text
}

export function briefError(error, max = 700) {
  return clipText(errorMessage(error).replace(/[\r\n\t]+/gu, ' ').replace(/\s{2,}/gu, ' ').trim(), max)
}

function invalid(message) {
  return new AppearanceError('appearance/invalid', message)
}

function notFound(message) {
  return new AppearanceError('appearance/not-found', message)
}

/**
 * Normalize a hex colour. The empty string means "follow the active theme".
 * Only six-digit hex values are persisted; three-digit input is expanded.
 * @param {unknown} value - candidate colour.
 * @returns {string} lower-case #rrggbb, or '' for the theme default.
 */
export function normalizeColor(value) {
  if (value === undefined || value === null || value === '') return ''
  if (typeof value !== 'string') throw invalid('背景颜色必须是十六进制颜色值')
  let raw = value.trim().toLowerCase()
  if (/^#[0-9a-f]{3}$/u.test(raw)) {
    raw = `#${raw[1]}${raw[1]}${raw[2]}${raw[2]}${raw[3]}${raw[3]}`
  }
  if (!COLOR_RE.test(raw)) throw invalid('背景颜色格式无效，请使用 #RRGGBB')
  return raw
}

/**
 * Normalize an image opacity in [0, 1].
 * @param {unknown} value - candidate opacity.
 * @returns {number} rounded to three decimals.
 */
export function normalizeOpacity(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
    throw invalid('图片透明度必须是 0 到 1 之间的数字')
  }
  return Math.round(value * 1000) / 1000
}

/**
 * Normalize a session identifier accepted as a map key.
 * @param {unknown} value - candidate session id.
 * @returns {string} the validated id.
 */
export function normalizeSessionId(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 300
    || !SESSION_RE.test(value)
    || value === '__proto__' || value === 'constructor' || value === 'prototype') {
    throw invalid('会话标识缺失或格式无效')
  }
  return value
}

function normalizeImageId(value) {
  if (typeof value !== 'string' || !IMAGE_ID_RE.test(value)) throw invalid('图片标识格式无效')
  return value
}

function normalizeName(value) {
  const raw = typeof value === 'string' ? value : 'background'
  const cleaned = raw
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
  return (cleaned || 'background').slice(0, MAX_NAME_LENGTH)
}

function normalizeDimension(value, label) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > MAX_IMAGE_SIDE) {
    throw invalid(`${label}无效`)
  }
  return value
}

function normalizeMime(value) {
  if (typeof value !== 'string') throw invalid('图片格式无效')
  const mime = value.trim().toLowerCase()
  if (!Object.hasOwn(IMAGE_MIMES, mime)) throw invalid('仅支持 PNG、JPEG 或 WebP 图片')
  return mime
}

export function sniffImageMime(buffer) {
  if (buffer.length >= PNG_SIGNATURE.length && buffer.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
    return 'image/png'
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg'
  }
  if (buffer.length >= 12
    && buffer.subarray(0, 4).toString('ascii') === 'RIFF'
    && buffer.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp'
  }
  return null
}

function decodeBase64(value) {
  if (typeof value !== 'string' || value.length === 0) throw invalid('图片数据缺失')
  const maxEncoded = Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 4
  if (value.length > maxEncoded) throw invalid('图片过大，单张图片不能超过 4 MB')
  if (!/^[A-Za-z0-9+/]+={0,2}$/u.test(value) || value.length % 4 !== 0) {
    throw invalid('图片数据格式无效')
  }
  const buffer = Buffer.from(value, 'base64')
  if (buffer.length === 0) throw invalid('图片数据为空')
  if (buffer.length > MAX_IMAGE_BYTES) throw invalid('图片过大，单张图片不能超过 4 MB')
  return buffer
}

function dataUrl(mime, buffer) {
  return `data:${mime};base64,${buffer.toString('base64')}`
}

function publicImage(meta) {
  return {
    id: meta.id,
    name: meta.name,
    mime: meta.mime,
    width: meta.width,
    height: meta.height,
    bytes: meta.bytes,
    createdAt: meta.createdAt,
  }
}

function defaultState() {
  return {
    version: STATE_VERSION,
    revision: 0,
    colors: { chat: '', sidebar: '', settings: '' },
    opacity: DEFAULT_OPACITY,
    globalImage: null,
    sessionImages: {},
    images: {},
  }
}

function normalizeLoadedState(raw) {
  if (!isRecord(raw) || raw.version !== STATE_VERSION) return null
  const state = defaultState()
  if (raw.revision !== undefined) {
    if (!Number.isInteger(raw.revision) || raw.revision < 0) return null
    state.revision = raw.revision
  }
  if (!isRecord(raw.colors)) return null
  for (const region of COLOR_REGIONS) {
    try {
      state.colors[region] = normalizeColor(raw.colors[region])
    } catch {
      return null
    }
  }
  if (raw.opacity !== undefined) {
    try {
      state.opacity = normalizeOpacity(raw.opacity)
    } catch {
      return null
    }
  }
  if (!isRecord(raw.images)) return null
  const images = {}
  for (const [id, meta] of Object.entries(raw.images)) {
    if (!IMAGE_ID_RE.test(id) || !isRecord(meta)) return null
    if (meta.id !== id) return null
    if (typeof meta.file !== 'string' || !IMAGE_FILE_RE.test(meta.file) || path.basename(meta.file) !== meta.file) return null
    if (!Object.hasOwn(IMAGE_MIMES, meta.mime)) return null
    if (!Number.isInteger(meta.bytes) || meta.bytes < 1 || meta.bytes > MAX_IMAGE_BYTES) return null
    if (!Number.isInteger(meta.width) || meta.width < 1 || meta.width > MAX_IMAGE_SIDE) return null
    if (!Number.isInteger(meta.height) || meta.height < 1 || meta.height > MAX_IMAGE_SIDE) return null
    if (typeof meta.name !== 'string' || meta.name.length > MAX_NAME_LENGTH) return null
    if (typeof meta.createdAt !== 'number' || !Number.isFinite(meta.createdAt)) return null
    images[id] = {
      id,
      file: meta.file,
      mime: meta.mime,
      name: meta.name,
      width: meta.width,
      height: meta.height,
      bytes: meta.bytes,
      createdAt: meta.createdAt,
      // Uploads start unreferenced; an image becomes collectable only after it
      // has been attached at least once (or at startup, when no upload is live).
      used: meta.used !== false,
    }
  }
  state.images = images
  if (raw.globalImage !== null && raw.globalImage !== undefined) {
    if (typeof raw.globalImage !== 'string' || !Object.hasOwn(images, raw.globalImage)) return null
    state.globalImage = raw.globalImage
  }
  if (!isRecord(raw.sessionImages)) return null
  let count = 0
  for (const [sessionId, imageId] of Object.entries(raw.sessionImages)) {
    let session
    try {
      session = normalizeSessionId(sessionId)
    } catch {
      return null
    }
    if (typeof imageId !== 'string' || !Object.hasOwn(images, imageId)) return null
    if (count >= MAX_SESSIONS) return null
    state.sessionImages[session] = imageId
    count += 1
  }
  return state
}

async function atomicWriteFile(file, data) {
  await fsp.mkdir(path.dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  await fsp.writeFile(temp, data)
  try {
    await fsp.rename(temp, file)
  } catch (error) {
    let fallbackError = null
    try {
      await fsp.writeFile(file, data)
    } catch (writeError) {
      fallbackError = writeError
    }
    await fsp.rm(temp, { force: true }).catch(() => {})
    if (fallbackError) throw fallbackError
    if (error && error.code !== 'EPERM' && error.code !== 'EACCES' && error.code !== 'EBUSY') throw error
  }
}

async function atomicWriteJson(file, value) {
  await atomicWriteFile(file, JSON.stringify(value))
}

/**
 * Plugin-owned appearance storage. It never reads or rewrites the profile's
 * cordis.patch.yml or another plugin's data.
 */
export class AppearanceStore {
  constructor({ dshHome }) {
    if (typeof dshHome !== 'string' || dshHome === '') {
      throw new Error('无法确定 DSH_HOME，外观设置存储不可用')
    }
    this.rootDir = path.join(dshHome, 'storages', ROOT_DIR)
    this.imagesDir = path.join(this.rootDir, 'images')
    this.stateFile = path.join(this.rootDir, 'state.json')
    this._state = null
    this._queue = Promise.resolve()
    this._disposed = false
  }

  async init() {
    await fsp.mkdir(this.imagesDir, { recursive: true })
    let raw = null
    try {
      raw = JSON.parse(await fsp.readFile(this.stateFile, 'utf8'))
    } catch (error) {
      if (error && error.code === 'ENOENT') raw = null
      else if (error instanceof SyntaxError) {
        throw new AppearanceError('appearance/corrupt', '外观存储文件不是有效 JSON，已保留原文件；请检查 state.json')
      } else throw error
    }
    if (raw === null) {
      this._state = defaultState()
      await this._persist()
      return
    }
    const normalized = normalizeLoadedState(raw)
    if (normalized === null) {
      throw new AppearanceError('appearance/corrupt', '外观存储文件格式无效，已保留原文件；请检查 state.json')
    }
    this._state = normalized
    const changed = await this._pruneMissingImages()
    if (changed) await this._persist()
  }

  async flush() {
    await this._queue
  }

  async dispose() {
    this._disposed = true
    await this.flush()
  }

  _run(task) {
    if (this._disposed) return Promise.reject(new AppearanceError('appearance/disposed', '外观存储已关闭'))
    const run = this._queue.then(task)
    this._queue = run.then(() => undefined, () => undefined)
    return run
  }

  _snapshot() {
    const state = this._state
    const images = {}
    for (const [id, meta] of Object.entries(state.images)) images[id] = publicImage(meta)
    return {
      version: state.version,
      revision: state.revision,
      colors: { ...state.colors },
      opacity: state.opacity,
      globalImage: state.globalImage,
      sessionImages: { ...state.sessionImages },
      images,
    }
  }

  _persist() {
    return atomicWriteJson(this.stateFile, this._state)
  }

  _referencedImageIds() {
    const referenced = new Set()
    if (this._state.globalImage !== null) referenced.add(this._state.globalImage)
    for (const imageId of Object.values(this._state.sessionImages)) referenced.add(imageId)
    return referenced
  }

  async _removeImageFile(meta) {
    if (meta === undefined) return
    const file = path.join(this.imagesDir, meta.file)
    await fsp.rm(file, { force: true }).catch(() => {})
  }

  /**
   * Drop metadata for images that have no references, then clean their files.
   * Recently uploaded but not-yet-attached images survive runtime collection so
   * an upload and its assignment can never race with another cleanup; startup
   * passes pruneAll to remove every unreferenced leftover.
   * Returns true when in-memory state changed.
   */
  async _garbageCollect(options = {}) {
    const pruneAll = options.pruneAll === true
    const state = this._state
    let changed = false
    for (const [sessionId, imageId] of Object.entries(state.sessionImages)) {
      if (!Object.hasOwn(state.images, imageId)) {
        delete state.sessionImages[sessionId]
        changed = true
      }
    }
    if (state.globalImage !== null && !Object.hasOwn(state.images, state.globalImage)) {
      state.globalImage = null
      changed = true
    }
    const referenced = this._referencedImageIds()
    for (const [imageId, meta] of Object.entries(state.images)) {
      if (referenced.has(imageId)) {
        if (!meta.used) {
          meta.used = true
          changed = true
        }
        continue
      }
      if (!meta.used && !pruneAll) continue
      delete state.images[imageId]
      await this._removeImageFile(meta)
      changed = true
    }
    // Remove orphan files left by a crash between writing an image and saving state.
    let entries = []
    try {
      entries = await fsp.readdir(this.imagesDir, { withFileTypes: true })
    } catch {
      entries = []
    }
    const liveFiles = new Set(Object.values(state.images).map(meta => meta.file))
    for (const entry of entries) {
      if (!entry.isFile() || !IMAGE_FILE_RE.test(entry.name) || liveFiles.has(entry.name)) continue
      await fsp.rm(path.join(this.imagesDir, entry.name), { force: true }).catch(() => {})
    }
    return changed
  }

  async _pruneMissingImages() {
    const state = this._state
    let changed = false
    for (const [imageId, meta] of Object.entries(state.images)) {
      let exists = true
      try {
        await fsp.access(path.join(this.imagesDir, meta.file))
      } catch {
        exists = false
      }
      if (exists) continue
      delete state.images[imageId]
      changed = true
    }
    if (await this._garbageCollect({ pruneAll: true })) changed = true
    return changed
  }

  async _commit() {
    this._state.revision += 1
    await this._persist()
    return this._snapshot()
  }

  state() {
    return this._run(async () => this._snapshot())
  }

  setColors(input) {
    return this._run(async () => {
      if (!isRecord(input)) throw invalid('背景颜色参数无效')
      const allowed = new Set(COLOR_REGIONS)
      const keys = Object.keys(input)
      if (keys.length === 0) throw invalid('背景颜色参数为空')
      for (const key of keys) {
        if (!allowed.has(key)) throw invalid('未知的背景颜色分区')
      }
      const next = { ...this._state.colors }
      for (const region of COLOR_REGIONS) {
        if (Object.hasOwn(input, region)) next[region] = normalizeColor(input[region])
      }
      this._state.colors = next
      return this._commit()
    })
  }

  setOpacity(value) {
    return this._run(async () => {
      this._state.opacity = normalizeOpacity(value)
      return this._commit()
    })
  }

  upload(input) {
    return this._run(async () => {
      if (!isRecord(input)) throw invalid('图片上传参数无效')
      const mime = normalizeMime(input.mime)
      const name = normalizeName(input.name)
      const width = normalizeDimension(input.width, '图片宽度')
      const height = normalizeDimension(input.height, '图片高度')
      const buffer = decodeBase64(input.base64)
      const detected = sniffImageMime(buffer)
      if (detected === null) throw invalid('无法识别图片内容，仅支持 PNG、JPEG 或 WebP')
      if (detected !== mime) throw invalid('图片内容与声明的格式不一致')
      await this._garbageCollect()
      if (Object.keys(this._state.images).length >= MAX_IMAGES) {
        throw new AppearanceError('appearance/limit', `最多保存 ${MAX_IMAGES} 张图片，请先移除不再使用的背景图`)
      }
      const id = `img_${randomBytes(8).toString('hex')}`
      const file = `${id}.${IMAGE_MIMES[mime]}`
      const target = path.join(this.imagesDir, file)
      await atomicWriteFile(target, buffer)
      const meta = {
        id,
        file,
        mime,
        name,
        width,
        height,
        bytes: buffer.length,
        createdAt: Date.now(),
        used: false,
      }
      this._state.images[id] = meta
      this._state.revision += 1
      try {
        await this._persist()
      } catch (error) {
        delete this._state.images[id]
        await fsp.rm(target, { force: true }).catch(() => {})
        throw error
      }
      return { image: publicImage(meta), dataUrl: dataUrl(mime, buffer), state: this._snapshot() }
    })
  }

  image(input) {
    return this._run(async () => {
      if (!isRecord(input)) throw invalid('图片读取参数无效')
      const id = normalizeImageId(input.imageId)
      const meta = this._state.images[id]
      if (meta === undefined) throw notFound('找不到该背景图')
      let buffer
      try {
        buffer = await fsp.readFile(path.join(this.imagesDir, meta.file))
      } catch (error) {
        if (error && error.code === 'ENOENT') throw notFound('背景图文件已丢失')
        throw error
      }
      return { id, mime: meta.mime, dataUrl: dataUrl(meta.mime, buffer) }
    })
  }

  setGlobalImage(input) {
    return this._run(async () => {
      if (!isRecord(input)) throw invalid('全局背景图参数无效')
      let imageId = null
      if (input.imageId !== null && input.imageId !== undefined) {
        imageId = normalizeImageId(input.imageId)
        if (!Object.hasOwn(this._state.images, imageId)) throw invalid('所选图片不存在，请重新上传')
      }
      this._state.globalImage = imageId
      await this._garbageCollect()
      return this._commit()
    })
  }

  setSessionImage(input) {
    return this._run(async () => {
      if (!isRecord(input)) throw invalid('会话背景图参数无效')
      const sessionId = normalizeSessionId(input.sessionId)
      let imageId = null
      if (input.imageId !== null && input.imageId !== undefined) {
        imageId = normalizeImageId(input.imageId)
        if (!Object.hasOwn(this._state.images, imageId)) throw invalid('所选图片不存在，请重新上传')
      }
      if (imageId === null) {
        delete this._state.sessionImages[sessionId]
      } else {
        if (!Object.hasOwn(this._state.sessionImages, sessionId)
          && Object.keys(this._state.sessionImages).length >= MAX_SESSIONS) {
          throw new AppearanceError('appearance/limit', `最多为 ${MAX_SESSIONS} 个会话单独设置背景图`)
        }
        this._state.sessionImages[sessionId] = imageId
      }
      await this._garbageCollect()
      return this._commit()
    })
  }
}
