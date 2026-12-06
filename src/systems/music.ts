/**
 * The shrine's music, played live on the Web Audio clock.
 *
 * A four-bar loop in the miyako-bushi scale (D Eb G A Bb): koto-like plucks
 * over a soft drone, then taiko and a walking bass once the run is on, then a
 * lead line during spirit fever. The tempo follows the game's pace, so the
 * music speeds up with the monsters.
 */

export type Intensity = 0 | 1 | 2

const STEPS = 16
const LOOKAHEAD_S = 0.15
const TICK_MS = 30
/** Master gain per unit of the music-volume setting. */
const MIX = 1.8

const hz = (midi: number): number => 440 * Math.pow(2, (midi - 69) / 12)

/** Drone and bass root per bar. */
const ROOTS = [50, 46, 43, 45]

/** Eighth-note plucks per bar. */
const ARP = [
	[62, 69, 74, 69, 75, 74, 69, 67],
	[58, 62, 67, 70, 74, 70, 67, 62],
	[55, 62, 67, 69, 70, 69, 67, 62],
	[57, 63, 69, 70, 75, 70, 69, 63],
]

/** The lead, one entry per sixteenth; 0 rests. */
const LEAD = [
	[74, 0, 0, 75, 74, 0, 69, 0, 70, 0, 0, 0, 69, 67, 0, 0],
	[70, 0, 0, 69, 67, 0, 62, 0, 63, 0, 0, 0, 62, 0, 0, 0],
	[67, 0, 69, 0, 70, 0, 74, 0, 75, 0, 74, 0, 70, 0, 69, 0],
	[69, 0, 0, 0, 70, 69, 63, 0, 62, 0, 0, 0, 0, 0, 0, 0],
]

const BASS_STEPS = new Set([0, 6, 8, 14])
const TAIKO_STEPS = new Set([0, 8, 11])
const BLOCK_STEPS = new Set([4, 12])

export class Music {
	private readonly out: GainNode | null = null
	private timer: ReturnType<typeof setInterval> | null = null
	private step = 0
	private nextAt = 0
	private bpm = 100
	private intensity: Intensity = 0
	private noiseBuf: AudioBuffer | null = null

	constructor(
		private readonly ctx: BaseAudioContext | null,
		volume: number,
	) {
		if (!ctx) return
		this.out = ctx.createGain()
		this.out.gain.value = volume * MIX
		this.out.connect(ctx.destination)
	}

	setVolume(v: number): void {
		if (this.out && this.ctx)
			this.out.gain.setTargetAtTime(v * MIX, this.ctx.currentTime, 0.05)
	}

	setIntensity(level: Intensity): void {
		this.intensity = level
	}

	/** Tempo in beats per minute; takes effect on the next sixteenth. */
	setTempo(bpm: number): void {
		this.bpm = Math.max(70, Math.min(160, bpm))
	}

	start(): void {
		if (!this.ctx || this.timer) return
		this.nextAt = this.ctx.currentTime + 0.05
		this.timer = setInterval(() => this.pump(), TICK_MS)
	}

	stop(): void {
		if (this.timer) clearInterval(this.timer)
		this.timer = null
	}

	/** Render `seconds` of music from step 0, for offline checks. */
	renderAhead(seconds: number): void {
		if (!this.ctx) return
		this.nextAt = 0
		while (this.nextAt < seconds) this.scheduleStep()
	}

	private pump(): void {
		const ctx = this.ctx
		if (!ctx) return
		// Until the page is unlocked the clock is frozen: hold the downbeat.
		if (ctx.state !== 'running') {
			this.nextAt = ctx.currentTime + 0.05
			return
		}
		if (this.nextAt < ctx.currentTime) this.nextAt = ctx.currentTime + 0.02
		while (this.nextAt < ctx.currentTime + LOOKAHEAD_S) this.scheduleStep()
	}

	private scheduleStep(): void {
		const t = this.nextAt
		const s = this.step % STEPS
		const bar = Math.floor(this.step / STEPS) % ROOTS.length
		const sixteenth = 60 / this.bpm / 4
		const lvl = this.intensity

		if (s === 0) this.drone(ROOTS[bar], t, sixteenth * STEPS)
		if (s % 2 === 0) {
			const n = ARP[bar][s / 2]
			this.pluck(n, t, lvl === 0 ? 0.1 : 0.08)
		}
		if (lvl >= 1) {
			if (BASS_STEPS.has(s))
				this.voice(
					'triangle',
					hz(ROOTS[bar] - 12),
					t,
					sixteenth * 1.8,
					0.16,
				)
			if (TAIKO_STEPS.has(s)) this.taiko(t, s === 0 ? 0.28 : 0.18)
			if (BLOCK_STEPS.has(s)) this.block(t)
		}
		if (lvl >= 2) {
			const n = LEAD[bar][s]
			if (n) this.voice('square', hz(n + 12), t, sixteenth * 1.6, 0.045)
			if (s % 2 === 1) this.hat(t)
		}

		this.step++
		this.nextAt += sixteenth
	}

	/** A koto-ish pluck: a bright attack that decays fast. */
	private pluck(midi: number, at: number, gain: number): void {
		this.voice('triangle', hz(midi), at, 0.32, gain)
		this.voice('square', hz(midi) * 1.002, at, 0.07, gain * 0.35)
	}

	private drone(midi: number, at: number, dur: number): void {
		const ctx = this.ctx as BaseAudioContext
		for (const [f, g] of [
			[hz(midi), 0.035],
			[hz(midi + 7), 0.02],
		]) {
			const osc = ctx.createOscillator()
			const env = ctx.createGain()
			osc.type = 'sine'
			osc.frequency.value = f
			env.gain.setValueAtTime(0.0001, at)
			env.gain.exponentialRampToValueAtTime(g, at + dur * 0.3)
			env.gain.exponentialRampToValueAtTime(0.0001, at + dur)
			osc.connect(env).connect(this.out as GainNode)
			osc.start(at)
			osc.stop(at + dur + 0.05)
		}
	}

	private voice(
		wave: OscillatorType,
		freq: number,
		at: number,
		dur: number,
		gain: number,
		to?: number,
	): void {
		const ctx = this.ctx as BaseAudioContext
		const osc = ctx.createOscillator()
		const env = ctx.createGain()
		osc.type = wave
		osc.frequency.setValueAtTime(freq, at)
		if (to) osc.frequency.exponentialRampToValueAtTime(to, at + dur)
		env.gain.setValueAtTime(0.0001, at)
		env.gain.exponentialRampToValueAtTime(gain, at + 0.006)
		env.gain.exponentialRampToValueAtTime(0.0001, at + dur)
		osc.connect(env).connect(this.out as GainNode)
		osc.start(at)
		osc.stop(at + dur + 0.02)
	}

	/** Taiko: a pitched-down thump with a skin slap of noise. */
	private taiko(at: number, gain: number): void {
		this.voice('sine', 110, at, 0.28, gain, 42)
		this.noise(at, 0.05, gain * 0.25, 900)
	}

	/** Wood block: a short hollow knock. */
	private block(at: number): void {
		this.voice('square', 1150, at, 0.03, 0.035)
		this.voice('sine', 820, at, 0.05, 0.05)
	}

	private hat(at: number): void {
		this.noise(at, 0.03, 0.05, 7000)
	}

	private noise(at: number, dur: number, gain: number, cutoff: number): void {
		const ctx = this.ctx as BaseAudioContext
		if (!this.noiseBuf) {
			const len = Math.floor(ctx.sampleRate * 0.25)
			this.noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate)
			const d = this.noiseBuf.getChannelData(0)
			for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1
		}
		const src = ctx.createBufferSource()
		const filter = ctx.createBiquadFilter()
		const env = ctx.createGain()
		src.buffer = this.noiseBuf
		filter.type = cutoff > 3000 ? 'highpass' : 'bandpass'
		filter.frequency.value = cutoff
		env.gain.setValueAtTime(gain, at)
		env.gain.exponentialRampToValueAtTime(0.0001, at + dur)
		src.connect(filter)
			.connect(env)
			.connect(this.out as GainNode)
		src.start(at)
		src.stop(at + dur + 0.02)
	}
}
