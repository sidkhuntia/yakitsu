import { LANTERN_SONG, Music } from './systems/music'
import { loadData } from './systems/persistence'

/**
 * The menu theme. Browsers keep audio locked until the first click or key, so
 * it starts on that gesture, fades out when a match starts, and comes back on
 * the menu. It uses its own audio context, apart from the game's.
 */
export function initMenuMusic(): void {
	let ctx: AudioContext | null = null
	let music: Music | null = null
	let onMenu = true

	const volume = (): number => {
		const s = loadData().settings
		return s.muted ? 0 : s.musicVolume
	}

	const play = (): void => {
		if (!onMenu || volume() === 0) return
		if (!ctx) {
			try {
				ctx = new AudioContext()
			} catch {
				return
			}
		}
		void ctx.resume()
		if (!music) music = new Music(ctx, volume(), LANTERN_SONG)
		music.setVolume(volume())
		music.start()
	}

	const fadeOut = (): void => {
		onMenu = false
		if (!ctx || !music) return
		const m = music
		const c = ctx
		m.setVolume(0)
		window.setTimeout(() => {
			if (onMenu) return
			m.stop()
			void c.suspend()
		}, 400)
	}

	// Deferred a tick: the key that picks a mode starts the match in this same
	// event, and the theme should not blip before it fades.
	const unlock = (): void => void window.setTimeout(play, 0)
	document.addEventListener('pointerdown', unlock, { capture: true })
	document.addEventListener('keydown', unlock, { capture: true })

	window.addEventListener('startGame', fadeOut)
	window.addEventListener('startOnline', fadeOut)
	const back = (): void => {
		onMenu = true
		if (ctx) play()
	}
	window.addEventListener('returnToMenu', back)
	window.addEventListener('onlineLobby', back)
	window.addEventListener('settingsChanged', () => {
		if (!onMenu) return
		if (volume() === 0) music?.setVolume(0)
		else play()
	})
}
