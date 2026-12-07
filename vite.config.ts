import { defineConfig, type Plugin } from 'vite'

/**
 * Hand the built bundle to the splash screen's loader instead of the browser.
 *
 * Vite links the entry script, the Phaser chunk and the stylesheet straight
 * from <head>, and the browser reports no progress for those. This strips the
 * tags and writes each file's URL and exact byte size into the page, so the
 * inline loader in index.html can fetch them as streams and fill a real
 * progress bar. Dev builds keep Vite's own tags, and the splash shows an
 * indeterminate bar instead.
 */
function splashLoader(): Plugin {
	return {
		name: 'yk-splash-loader',
		apply: 'build',
		transformIndexHtml: {
			order: 'post',
			handler(html, ctx) {
				const bundle = ctx.bundle
				if (!bundle) return html
				const files = Object.values(bundle)
				const entry = files.find((f) => f.type === 'chunk' && f.isEntry)
				if (!entry) throw new Error('splash: no entry chunk')
				const fetchable = files.filter(
					(f) =>
						f.type === 'chunk' ||
						(f.type === 'asset' && f.fileName.endsWith('.css')),
				)
				const manifest = {
					entry: `/${entry.fileName}`,
					css: fetchable
						.filter((f) => f.fileName.endsWith('.css'))
						.map((f) => `/${f.fileName}`),
					files: fetchable.map((f) => [
						`/${f.fileName}`,
						f.type === 'chunk'
							? Buffer.byteLength(f.code)
							: Buffer.byteLength(f.source),
					]),
				}
				const stripped = html
					.replace(
						/\s*<script type="module"[^>]*src="[^"]*"><\/script>/g,
						'',
					)
					.replace(
						/\s*<link rel="(?:modulepreload|stylesheet)"[^>]*>/g,
						'',
					)
				if (stripped.includes(entry.fileName)) {
					throw new Error('splash: entry tag was not stripped')
				}
				return {
					html: stripped,
					tags: [
						{
							tag: 'script',
							children: `window.__YK_BUNDLE__=${JSON.stringify(manifest)}`,
							injectTo: 'head',
						},
					],
				}
			},
		},
	}
}

export default defineConfig({
	plugins: [splashLoader()],
	server: {
		// `npm run dev:server` runs the room server on 8787; forward its API
		// (including WebSockets) so the game talks to it from the Vite origin.
		proxy: { '/api': { target: 'http://localhost:8787', ws: true } },
	},
	build: {
		// Hashed build output lives under /build so public/_headers can cache it
		// forever without also pinning the unhashed files in public/assets.
		assetsDir: 'build',
		// Phaser is ~1.2 MB on its own and rarely changes: keep it in a separate,
		// long-cached chunk so game updates do not re-download the engine.
		rollupOptions: { output: { manualChunks: { phaser: ['phaser'] } } },
		chunkSizeWarningLimit: 1500,
	},
})
