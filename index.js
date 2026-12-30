import { AppearanceError, AppearanceStore, briefError, isRecord } from './src/store.js'

export const name = 'dsh-appearance'

const RPC_CHANNEL = '/dsh-appearance-api'

function ok(value) {
  return { ok: true, value }
}

function fail(error, fallbackCode = 'appearance/error') {
  const code = error && typeof error.code === 'string' && error.code.startsWith('appearance/')
    ? error.code
    : fallbackCode
  return {
    ok: false,
    error: {
      code,
      message: briefError(error, 2000),
      details: {},
    },
  }
}

function makeRpcHandler(service) {
  const handlers = {
    'appearance/state': async () => service.state(),
    'appearance/upload': async payload => service.upload(payload),
    'appearance/image': async payload => service.image(payload),
    'appearance/setColors': async payload => service.setColors(payload.colors),
    'appearance/setOpacity': async payload => service.setOpacity(payload.opacity),
    'appearance/setGlobalImage': async payload => service.setGlobalImage(payload),
    'appearance/setSessionImage': async payload => service.setSessionImage(payload),
  }
  return async (endpoint, payload, _signal, peer) => {
    if (!peer || peer.principal?.kind !== 'owner') {
      return {
        ok: false,
        error: { code: 'appearance/forbidden', message: '只允许本机 DSH 所有者访问外观设置', details: {} },
      }
    }
    if (typeof endpoint !== 'string' || !Object.hasOwn(handlers, endpoint)) {
      return fail(new AppearanceError('appearance/not-found', `未知的外观接口：${String(endpoint).slice(0, 80)}`))
    }
    try {
      return ok(await handlers[endpoint](isRecord(payload) ? payload : {}))
    } catch (error) {
      return fail(error)
    }
  }
}

/**
 * Host half of the appearance bundle: durable colours, per-session and global
 * background images, and owner-only RPCs for the Client settings page.
 * Images are stored under DSH_HOME/storages/dsh_appearance/images and returned
 * as data URLs, so rendering needs no extra HTTP route or file:// access.
 */
export async function apply(ctx) {
  const service = new AppearanceStore({ dshHome: process.env.DSH_HOME })
  await service.init()

  ctx.effect(() => () => { void service.dispose().catch(() => {}) }, 'dsh-appearance lifecycle')

  ctx.inject(['connection'], connectionCtx => {
    const handler = makeRpcHandler(service)
    connectionCtx.logger?.info?.('dsh-appearance: registering RPC channel ' + RPC_CHANNEL)
    return connectionCtx.connection.rpc.handle(RPC_CHANNEL, handler)
  })
}
