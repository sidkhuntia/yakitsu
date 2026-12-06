import { defineConfig } from 'vite'

export default defineConfig({
	server: {
		// `npm run dev:server` runs the room server on 8787; forward its API
		// (including WebSockets) so the game talks to it from the Vite origin.
		proxy: { '/api': { target: 'http://localhost:8787', ws: true } },
	},
	build: {
		// Phaser is ~1.2 MB on its own and rarely changes: keep it in a separate,
		// long-cached chunk so game updates do not re-download the engine.
		rollupOptions: { output: { manualChunks: { phaser: ['phaser'] } } },
		chunkSizeWarningLimit: 1500,
	},
})
