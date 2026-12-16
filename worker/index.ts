import { normalizeCode } from '../src/net/protocol'
import type { Env } from './room'

export { Room } from './room'

const WS_PATH = /^\/api\/room\/([^/]+)\/ws$/

export default {
	async fetch(request: Request, env: Env): Promise<Response> {
		const url = new URL(request.url)
		const match = WS_PATH.exec(url.pathname)

		if (match) {
			const code = normalizeCode(decodeURIComponent(match[1]))
			if (!code) return new Response('Bad room code', { status: 400 })
			if (request.headers.get('Upgrade') !== 'websocket') {
				return new Response('Expected a WebSocket', { status: 426 })
			}
			// The room is addressed by its code: same code, same object.
			const stub = env.ROOM.get(env.ROOM.idFromName(code))
			const forward = new URL(request.url)
			forward.search = `?code=${encodeURIComponent(code)}`
			return stub.fetch(new Request(forward, request))
		}

		if (url.pathname.startsWith('/api/')) {
			return new Response('Not found', { status: 404 })
		}
		// Everything else is the static game.
		return env.ASSETS.fetch(request)
	},
} satisfies ExportedHandler<Env>
