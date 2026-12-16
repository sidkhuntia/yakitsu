/**
 * The shrine's music, played live on the Web Audio clock.
 *
 * Two songs in the miyako-bushi scale (D Eb G A Bb), written out bar by bar:
 * a slow lantern-path theme for the menu, and a sixteen-bar battle song whose
 * layers follow the run. Koto-like plucks and a drone always play; a
 * shakuhachi-like lead carries the tune; taiko, wood block and a walking bass
 * join once the run is on; spirit fever doubles the lead and adds hats. A
 * tempo-synced echo gives the plucks and the lead some room.
 */

export type Intensity = 0 | 1 | 2

type Chord = 'D' | 'Bb' | 'G' | 'A' | 'Eb'
/** One bar of melody: [midi, sixteenths] pairs summing to 16. Midi 0 rests. */
type Phrase = readonly (readonly [number, number])[]

interface Bar {
	chord: Chord
	lead?: Phrase
	/** Taiko, block and bass on this bar even below `drumsFrom`. */
	drums?: boolean
}

export interface Song {
	bpm: number
	bars: readonly Bar[]
	/** Lowest intensity at which the lead plays. */
	leadFrom: Intensity
	/** Lowest intensity at which drums play on every bar; 3 means never. */
	drumsFrom: Intensity | 3
}

const STEPS = 16
const LOOKAHEAD_S = 0.15
const TICK_MS = 30
/** Master gain per unit of the music-volume setting. */
const MIX = 1.8

const hz = (midi: number): number => 440 * Math.pow(2, (midi - 69) / 12)

/** Drone root and eighth-note koto pattern for each chord. */
const CHORDS: Record<Chord, { root: number; arp: readonly number[] }> = {
	D: { root: 50, arp: [62, 69, 74, 69, 75, 74, 69, 67] },
	Bb: { root: 46, arp: [58, 62, 67, 70, 74, 70, 67, 62] },
	G: { root: 43, arp: [55, 62, 67, 69, 70, 69, 67, 62] },
	A: { root: 45, arp: [57, 63, 69, 70, 75, 70, 69, 63] },
	Eb: { root: 51, arp: [63, 70, 75, 70, 79, 75, 70, 67] },
}

/** The battle song: A, A', then a B section that climbs, then B'. */
export const SHRINE_SONG: Song = {
	bpm: 100,
	leadFrom: 1,
	drumsFrom: 1,
	bars: [
		{
			chord: 'D',
			lead: [
				[74, 3],
				[75, 1],
				[74, 2],
				[69, 2],
				[70, 4],
				[69, 1],
				[67, 3],
			],
		},
		{
			chord: 'Bb',
			lead: [
				[70, 3],
				[69, 1],
				[67, 2],
				[62, 2],
				[63, 4],
				[62, 4],
			],
		},
		{
			chord: 'G',
			lead: [
				[67, 2],
				[69, 2],
				[70, 2],
				[74, 2],
				[75, 2],
				[74, 2],
				[70, 2],
				[69, 2],
			],
		},
		{
			chord: 'A',
			lead: [
				[69, 4],
				[70, 1],
				[69, 1],
				[63, 2],
				[62, 8],
			],
		},
		{
			chord: 'D',
			lead: [
				[81, 3],
				[79, 1],
				[75, 2],
				[74, 2],
				[75, 4],
				[79, 4],
			],
		},
		{
			chord: 'Bb',
			lead: [
				[74, 3],
				[75, 1],
				[74, 2],
				[70, 2],
				[67, 6],
				[0, 2],
			],
		},
		{
			chord: 'G',
			lead: [
				[67, 2],
				[70, 2],
				[74, 2],
				[75, 2],
				[79, 2],
				[81, 2],
				[79, 2],
				[75, 2],
			],
		},
		{
			chord: 'A',
			lead: [
				[74, 6],
				[75, 2],
				[74, 8],
			],
		},
		{
			chord: 'Bb',
			lead: [
				[70, 2],
				[74, 2],
				[79, 4],
				[75, 2],
				[74, 2],
				[70, 4],
			],
		},
		{
			chord: 'Eb',
			lead: [
				[75, 3],
				[74, 1],
				[70, 2],
				[67, 2],
				[63, 8],
			],
		},
		{
			chord: 'G',
			lead: [
				[67, 2],
				[70, 2],
				[74, 4],
				[75, 2],
				[74, 2],
				[70, 2],
				[67, 2],
			],
		},
		{
			chord: 'A',
			lead: [
				[69, 8],
				[70, 2],
				[69, 2],
				[63, 4],
			],
		},
		{
			chord: 'Bb',
			lead: [
				[79, 4],
				[81, 2],
				[79, 2],
				[75, 4],
				[74, 4],
			],
		},
		{
			chord: 'G',
			lead: [
				[70, 3],
				[74, 1],
				[75, 4],
				[74, 4],
				[70, 4],
			],
		},
		{
			chord: 'Eb',
			lead: [
				[75, 6],
				[79, 2],
				[75, 4],
				[70, 4],
			],
		},
		{
			chord: 'A',
			lead: [
				[69, 6],
				[70, 2],
				[74, 8],
			],
		},
	],
}

/** The menu theme: a slow intro, the tune twice, then a B section with soft drums. */
export const LANTERN_SONG: Song = {
	bpm: 76,
	leadFrom: 0,
	drumsFrom: 3,
	bars: [
		{ chord: 'D' },
		{ chord: 'Bb' },
		{ chord: 'G' },
		{ chord: 'A' },
		{
			chord: 'D',
			lead: [
				[74, 6],
				[75, 2],
				[74, 4],
				[69, 4],
			],
		},
		{
			chord: 'Bb',
			lead: [
				[70, 6],
				[69, 2],
				[67, 8],
			],
		},
		{
			chord: 'G',
			lead: [
				[67, 4],
				[69, 4],
				[70, 4],
				[74, 4],
			],
		},
		{
			chord: 'A',
			lead: [
				[75, 8],
				[74, 4],
				[0, 4],
			],
		},
		{
			chord: 'D',
			lead: [
				[81, 6],
				[79, 2],
				[75, 4],
				[74, 4],
			],
		},
		{
			chord: 'Bb',
			lead: [
				[70, 4],
				[74, 4],
				[75, 8],
			],
		},
		{
			chord: 'G',
			lead: [
				[74, 4],
				[70, 4],
				[69, 4],
				[67, 4],
			],
		},
		{
			chord: 'D',
			lead: [
				[74, 12],
				[0, 4],
			],
		},
		{
			chord: 'Bb',
			drums: true,
			lead: [
				[0, 4],
				[70, 4],
				[74, 4],
				[79, 4],
			],
		},
		{
			chord: 'Eb',
			drums: true,
			lead: [
				[79, 8],
				[75, 4],
				[74, 4],
			],
		},
		{
			chord: 'G',
			drums: true,
			lead: [
				[70, 6],
				[74, 2],
				[75, 4],
				[74, 4],
			],
		},
		{
			chord: 'A',
			drums: true,
			lead: [
				[69, 12],
				[0, 4],
			],
		},
		{
			chord: 'Bb',
			drums: true,
			lead: [
				[0, 4],
				[74, 4],
				[75, 4],
				[79, 4],
			],
		},
		{
			chord: 'G',
			drums: true,
			lead: [
				[81, 8],
				[79, 4],
				[75, 4],
			],
		},
		{
			chord: 'Eb',
			drums: true,
			lead: [
				[74, 6],
				[75, 2],
				[70, 8],
			],
		},
		{
			chord: 'A',
			drums: true,
			lead: [
				[69, 8],
				[67, 4],
				[69, 4],
			],
		},
	],
}

const BASS_STEPS = new Set([0, 6, 8, 14])
const TAIKO_STEPS = new Set([0, 8, 11])
const BLOCK_STEPS = new Set([4, 12])

/** Each bar's lead as step -> [midi, sixteenths], for O(1) lookup per step. */
function leadIndex(song: Song): Map<number, readonly [number, number]>[] {
	return song.bars.map((bar) => {
		const at = new Map<number, readonly [number, number]>()
		let s = 0
		for (const note of bar.lead ?? []) {
			if (note[0]) at.set(s, note)
			s += note[1]
		}
		return at
	})
}

export class Music {
	private readonly out: GainNode | null = null
	/** Echo send: plucks and the lead feed it, the drums stay dry. */
	private readonly wet: GainNode | null = null
	private readonly echo: DelayNode | null = null
	private readonly leads: Map<number, readonly [number, number]>[]
	private timer: ReturnType<typeof setInterval> | null = null
	private step = 0
	private nextAt = 0
	private bpm: number
	private intensity: Intensity = 0
	private noiseBuf: AudioBuffer | null = null

	constructor(
		private readonly ctx: BaseAudioContext | null,
		volume: number,
		private readonly song: Song = SHRINE_SONG,
	) {
		this.bpm = song.bpm
		this.leads = leadIndex(song)
		if (!ctx) return
		const limiter = ctx.createDynamicsCompressor()
		limiter.threshold.value = -12
		limiter.ratio.value = 4
		limiter.connect(ctx.destination)
		this.out = ctx.createGain()
		this.out.gain.value = volume * MIX
		this.out.connect(limiter)

		this.wet = ctx.createGain()
		this.wet.gain.value = 0.32
		this.echo = ctx.createDelay(2)
		this.echo.delayTime.value = this.echoSeconds()
		const feedback = ctx.createGain()
		feedback.gain.value = 0.3
		const tone = ctx.createBiquadFilter()
		tone.type = 'lowpass'
		tone.frequency.value = 2600
		this.wet.connect(this.echo)
		this.echo.connect(tone).connect(feedback).connect(this.echo)
		tone.connect(this.out)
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
		if (this.echo && this.ctx)
			this.echo.delayTime.setTargetAtTime(
				this.echoSeconds(),
				this.ctx.currentTime,
				0.2,
			)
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

	/** A dotted eighth: three sixteenths. */
	private echoSeconds(): number {
		return (60 / this.bpm / 4) * 3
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
		const b = Math.floor(this.step / STEPS) % this.song.bars.length
		const bar = this.song.bars[b]
		const chord = CHORDS[bar.chord]
		const sixteenth = 60 / this.bpm / 4
		const lvl = this.intensity

		if (s === 0) this.drone(chord.root, t, sixteenth * STEPS)
		if (s % 2 === 0) this.pluck(chord.arp[s / 2], t, lvl === 0 ? 0.1 : 0.08)

		if (lvl >= this.song.drumsFrom || bar.drums) {
			const soft = lvl < this.song.drumsFrom ? 0.6 : 1
			if (BASS_STEPS.has(s))
				this.voice(
					'triangle',
					hz(chord.root - 12),
					t,
					sixteenth * 1.8,
					0.16 * soft,
				)
			if (TAIKO_STEPS.has(s))
				this.taiko(t, (s === 0 ? 0.28 : 0.18) * soft)
			if (BLOCK_STEPS.has(s)) this.block(t, soft)
		}

		const note = this.leads[b].get(s)
		if (note && lvl >= this.song.leadFrom) {
			const dur = note[1] * sixteenth
			this.flute(hz(note[0]), t, dur, 0.042)
			if (lvl >= 2)
				this.voice('square', hz(note[0] + 12), t, dur * 0.9, 0.03, true)
		}
		if (lvl >= 2 && s % 2 === 1) this.hat(t)

		this.step++
		this.nextAt += sixteenth
	}

	/** A koto-ish pluck: a bright attack that decays fast. */
	private pluck(midi: number, at: number, gain: number): void {
		this.voice('triangle', hz(midi), at, 0.32, gain, true)
		this.voice('square', hz(midi) * 1.002, at, 0.07, gain * 0.35)
	}

	/**
	 * A shakuhachi-like lead: a soft sine with a breathy onset and a vibrato
	 * that blooms after the attack, as a player leans into a held note.
	 */
	private flute(freq: number, at: number, dur: number, gain: number): void {
		const ctx = this.ctx as BaseAudioContext
		const end = at + dur
		const osc = ctx.createOscillator()
		const body = ctx.createOscillator()
		const env = ctx.createGain()
		const bodyGain = ctx.createGain()
		osc.type = 'sine'
		body.type = 'sine'
		osc.frequency.setValueAtTime(freq, at)
		body.frequency.setValueAtTime(freq * 2, at)
		bodyGain.gain.value = 0.18

		const lfo = ctx.createOscillator()
		const depth = ctx.createGain()
		lfo.frequency.value = 5.2
		depth.gain.setValueAtTime(0, at)
		depth.gain.linearRampToValueAtTime(0, at + Math.min(0.18, dur * 0.4))
		depth.gain.linearRampToValueAtTime(
			freq * 0.007,
			at + Math.min(0.5, dur),
		)
		lfo.connect(depth)
		depth.connect(osc.frequency)

		env.gain.setValueAtTime(0.0001, at)
		env.gain.exponentialRampToValueAtTime(gain, at + 0.05)
		env.gain.exponentialRampToValueAtTime(
			gain * 0.75,
			Math.max(at + 0.06, end - 0.04),
		)
		env.gain.exponentialRampToValueAtTime(0.0001, end + 0.12)
		osc.connect(env)
		body.connect(bodyGain).connect(env)
		this.route(env, true)
		for (const o of [osc, body, lfo]) {
			o.start(at)
			o.stop(end + 0.15)
		}
		this.noise(at, 0.07, gain * 0.35, 1400)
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
		echo = false,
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
		osc.connect(env)
		this.route(env, echo)
		osc.start(at)
		osc.stop(at + dur + 0.02)
	}

	private route(node: AudioNode, echo: boolean): void {
		node.connect(this.out as GainNode)
		if (echo && this.wet) node.connect(this.wet)
	}

	/** Taiko: a pitched-down thump with a skin slap of noise. */
	private taiko(at: number, gain: number): void {
		this.voice('sine', 110, at, 0.28, gain, false, 42)
		this.noise(at, 0.05, gain * 0.25, 900)
	}

	/** Wood block: a short hollow knock. */
	private block(at: number, soft: number): void {
		this.voice('square', 1150, at, 0.03, 0.035 * soft)
		this.voice('sine', 820, at, 0.05, 0.05 * soft)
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
