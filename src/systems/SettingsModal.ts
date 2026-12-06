import Phaser from 'phaser'
import { loadData, updateSettings, type Settings } from './persistence'

const PANEL_W = 460
const ROW_H = 44
const EDGE = 0x5a4a94

type Row = {
	label: (s: Settings) => string
	flip: (s: Settings) => Partial<Settings>
}

const onOff = (v: boolean): string => (v ? 'ON' : 'OFF')

const ROWS: Row[] = [
	{
		label: (s) => `Sound  ${onOff(!s.muted)}`,
		flip: (s) => ({ muted: !s.muted }),
	},
	{
		label: (s) => `Music  ${onOff(s.musicVolume > 0)}`,
		flip: (s) => ({ musicVolume: s.musicVolume > 0 ? 0 : 0.35 }),
	},
	{
		label: (s) => `Screen shake  ${onOff(s.screenShake)}`,
		flip: (s) => ({ screenShake: !s.screenShake }),
	},
	{
		label: (s) => `Slower monsters  ${onOff(s.assistLevel < 1)}`,
		flip: (s) => ({ assistLevel: s.assistLevel >= 1 ? 0.7 : 1 }),
	},
	{
		label: (s) => `Readable font  ${onOff(s.dyslexicFont)}`,
		flip: (s) => ({ dyslexicFont: !s.dyslexicFont }),
	},
]

/**
 * The Endless pause menu: a few settings that apply on resume, and the ways
 * out. Every toggle writes through to the save immediately.
 */
export class SettingsModal extends Phaser.GameObjects.Container {
	private readonly toggles: Phaser.GameObjects.Text[] = []
	private readonly escHandler: () => void
	private readonly clickSound?: Phaser.Sound.BaseSound

	constructor(
		private readonly hostScene: Phaser.Scene,
		private readonly onClose: () => void,
	) {
		super(hostScene)
		const scene = hostScene
		const add = scene.add
		const cx = 640
		const panelH = 120 + ROWS.length * ROW_H + 3 * 52
		const top = 360 - panelH / 2

		this.clickSound = scene.cache.audio.exists('clickSound')
			? scene.sound.add('clickSound', { volume: 0.5 })
			: undefined

		const dim = add
			.rectangle(0, 0, 1280, 720, 0x05040c, 0.75)
			.setOrigin(0)
			.setInteractive()
		const panel = add
			.rectangle(cx, 360, PANEL_W, panelH, 0x0d0a1c, 0.96)
			.setStrokeStyle(4, EDGE)
		const title = add
			.text(cx, top + 46, 'PAUSED', {
				fontFamily: 'Retro Font',
				fontSize: '36px',
				color: '#ffb347',
				stroke: '#05040c',
				strokeThickness: 6,
			})
			.setOrigin(0.5)
		this.add([dim, panel, title])

		ROWS.forEach((row, i) => {
			const t = add
				.text(cx, top + 108 + i * ROW_H, '', {
					fontFamily: 'Retro Font',
					fontSize: '17px',
					color: '#f1ecff',
					backgroundColor: '#1c1638',
					padding: { x: 14, y: 7 },
					fixedWidth: 300,
					align: 'center',
				})
				.setOrigin(0.5)
				.setInteractive({ useHandCursor: true })
			t.on('pointerover', () => t.setColor('#64ffda'))
			t.on('pointerout', () => t.setColor('#f1ecff'))
			t.on('pointerdown', () => {
				this.click()
				updateSettings(row.flip(loadData().settings))
				this.refresh()
			})
			this.toggles.push(t)
		})
		this.add(this.toggles)

		const btnTop = top + 108 + ROWS.length * ROW_H + 24
		const button = (
			label: string,
			i: number,
			bg: string,
			fg: string,
			action: () => void,
		): void => {
			const t = add
				.text(cx, btnTop + i * 52, label, {
					fontFamily: 'Retro Font',
					fontSize: '18px',
					color: fg,
					backgroundColor: bg,
					padding: { x: 16, y: 9 },
					fixedWidth: 300,
					align: 'center',
				})
				.setOrigin(0.5)
				.setInteractive({ useHandCursor: true })
			t.on('pointerover', () => t.setAlpha(0.85))
			t.on('pointerout', () => t.setAlpha(1))
			t.on('pointerdown', () => {
				this.click()
				action()
			})
			this.add(t)
		}
		button('RESUME  ·  ESC', 0, '#64ffda', '#07201b', () => this.close())
		button('NEW RUN', 1, '#ff7ad9', '#250a1d', () => {
			this.destroy()
			window.dispatchEvent(new CustomEvent('hordeRematch'))
		})
		button('QUIT TO MENU', 2, '#1c1638', '#a59bd0', () => {
			this.destroy()
			window.dispatchEvent(new CustomEvent('returnToMenu'))
		})

		this.refresh()
		this.escHandler = () => this.close()
		scene.input.keyboard?.on('keydown-ESC', this.escHandler)
	}

	private click(): void {
		if (!loadData().settings.muted) this.clickSound?.play()
	}

	private close(): void {
		this.destroy()
		this.onClose()
	}

	private refresh(): void {
		const s = loadData().settings
		ROWS.forEach((row, i) => this.toggles[i].setText(row.label(s)))
	}

	override destroy(fromScene?: boolean): void {
		this.hostScene.input.keyboard?.off('keydown-ESC', this.escHandler)
		this.clickSound?.destroy()
		super.destroy(fromScene)
	}
}
