import { defineConfig } from "vite";

export default defineConfig({
	build: {
		// Phaser is ~1.2 MB on its own and rarely changes: keep it in a separate,
		// long-cached chunk so game updates do not re-download the engine.
		rollupOptions: { output: { manualChunks: { phaser: ["phaser"] } } },
		chunkSizeWarningLimit: 1500,
	},
});
