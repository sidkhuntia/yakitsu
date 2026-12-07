/// <reference types="vite/client" />

/** The loading splash in index.html. The menu lifts it once it is painted. */
interface Window {
	__ykSplash?: {
		phase(text: string, progress: number): void
		done(): void
	}
}
