import Phaser from 'phaser'

/**
 * Asset preloader.
 *
 * Loads the word list behind a progress bar. Sprites, scenery and sound are
 * generated in code, so there is nothing else to fetch.
 */
export default class Boot extends Phaser.Scene {
	private barFill?: Phaser.GameObjects.Rectangle
	private label?: Phaser.GameObjects.Text
	private readonly barWidth = 420

	constructor() {
		super('Boot')
	}

	preload(): void {
		const { width, height } = this.scale
		this.cameras.main.setBackgroundColor('#0a0919')

		const barX = width / 2
		const barY = height / 2 + 40

		this.add
			.rectangle(barX, barY, this.barWidth, 18, 0x171236)
			.setStrokeStyle(2, 0x4c215a)

		this.barFill = this.add
			.rectangle(barX - this.barWidth / 2, barY, 0, 14, 0x64ffda)
			.setOrigin(0, 0.5)

		this.add
			.text(barX, barY - 60, 'YAKITSKU', {
				fontFamily: 'Silkscreen',
				fontSize: '52px',
				color: '#ffb347',
			})
			.setOrigin(0.5)

		this.label = this.add
			.text(barX, barY + 40, 'LOADING 0%', {
				fontFamily: 'Silkscreen',
				fontSize: '16px',
				color: '#a59bd0',
			})
			.setOrigin(0.5)

		this.load.on('progress', (value: number) => {
			this.barFill?.setSize(this.barWidth * value, 14)
			this.label?.setText(`LOADING ${Math.round(value * 100)}%`)
		})

		// --- words ------------------------------------------------------------
		this.load.script('words', 'data/words/words.js')
		// Sprites and scenery are painted in code (src/systems/sprites, scenery).
	}

	create(): void {
		// Everything is in the cache now; unblock any queued start request.
		this.game.events.emit('yk-assets-ready')

		this.cameras.main.fadeOut(260, 10, 9, 25)
		this.cameras.main.once(
			Phaser.Cameras.Scene2D.Events.FADE_OUT_COMPLETE,
			() => {
				// The HTML menu drives scene start, so Boot just gets out of the way.
				this.scene.stop()
			},
		)
	}
}
