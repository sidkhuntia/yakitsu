/**
 * Procedural chiptune cues on the Web Audio clock.
 *
 * Every event that matters gets its own short, recognisable shape, so a player
 * can hear what happened without looking: a kill chimes higher as the combo
 * climbs, an attack you send whooshes up, one coming at you sounds an alarm.
 */

export type Cue =
	| 'kill'
	| 'miss'
	| 'hurt'
	| 'send'
	| 'incoming'
	| 'blocked'
	| 'speedup'
	| 'fever'
	| 'tick'
	| 'go'
	| 'win'
	| 'lose'
	| 'type'
	| 'click'
	| 'pause'
	| 'unpause'

type Wave = OscillatorType

export class Sfx {
	private master: GainNode | null = null

	constructor(
		private readonly ctx: BaseAudioContext | null,
		private volume: number,
	) {
		if (!ctx) return
		this.master = ctx.createGain()
		this.master.gain.value = volume
		this.master.connect(ctx.destination)
	}

	setVolume(v: number): void {
		this.volume = v
		if (this.master) this.master.gain.value = v
	}

	/** Play a cue. `level` scales pitch for cues that climb (kill: the combo). */
	play(cue: Cue, level = 0): void {
		const ctx = this.ctx
		// A suspended live context would queue notes and burst them on unlock.
		const live = !(ctx instanceof OfflineAudioContext)
		if (
			!ctx ||
			!this.master ||
			this.volume <= 0 ||
			(live && ctx.state !== 'running')
		)
			return
		const t = ctx.currentTime + 0.005
		const step = Math.min(12, level)
		switch (cue) {
			case 'kill': {
				const base = 523 * Math.pow(2, step / 24)
				this.tone('square', base, t, 0.06, 0.18)
				this.tone('square', base * 1.5, t + 0.05, 0.08, 0.16)
				return
			}
			case 'miss':
				this.tone('sawtooth', 140, t, 0.09, 0.16, 90)
				return
			case 'hurt':
				this.noise(t, 0.25, 0.16)
				this.tone('triangle', 220, t, 0.35, 0.4, 55)
				return
			case 'send':
				this.tone('square', 300, t, 0.18, 0.12, 1200)
				return
			case 'incoming':
				this.tone('square', 880, t, 0.09, 0.14)
				this.tone('square', 660, t + 0.11, 0.12, 0.14)
				return
			case 'blocked':
				this.tone('triangle', 1318, t, 0.2, 0.22)
				this.tone('sine', 1975, t + 0.03, 0.25, 0.12)
				return
			case 'speedup':
				;[523, 659, 784, 1046].forEach((f, i) =>
					this.tone('square', f, t + i * 0.06, 0.07, 0.12),
				)
				return
			case 'fever':
				;[523, 659, 784, 1046, 1318].forEach((f, i) =>
					this.tone('triangle', f, t + i * 0.05, 0.3, 0.14),
				)
				return
			case 'tick':
				this.tone('square', 440, t, 0.07, 0.14)
				return
			case 'go':
				this.tone('square', 880, t, 0.22, 0.18)
				this.tone('square', 1320, t, 0.22, 0.1)
				return
			case 'win':
				;[523, 659, 784, 1046, 784, 1046].forEach((f, i) =>
					this.tone('square', f, t + i * 0.1, 0.14, 0.14),
				)
				return
			case 'type': {
				// A soft brush tick that brightens as the combo climbs.
				const f = 1500 * (1 + Math.min(0.6, step * 0.05))
				this.tone('square', f, t, 0.025, 0.05)
				this.tone('sine', f / 2, t, 0.04, 0.06)
				return
			}
			case 'click':
				this.tone('square', 990, t, 0.03, 0.08)
				return
			case 'pause':
				this.tone('triangle', 784, t, 0.08, 0.16)
				this.tone('triangle', 523, t + 0.07, 0.12, 0.16)
				return
			case 'unpause':
				this.tone('triangle', 523, t, 0.08, 0.16)
				this.tone('triangle', 784, t + 0.07, 0.12, 0.16)
				return
			case 'lose':
				;[392, 330, 262, 196].forEach((f, i) =>
					this.tone('triangle', f, t + i * 0.16, 0.22, 0.2),
				)
				return
		}
	}

	/** One enveloped oscillator note, optionally sliding to `to` Hz. */
	private tone(
		wave: Wave,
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
		env.gain.exponentialRampToValueAtTime(gain, at + 0.008)
		env.gain.exponentialRampToValueAtTime(0.0001, at + dur)
		osc.connect(env).connect(this.master as GainNode)
		osc.start(at)
		osc.stop(at + dur + 0.02)
	}

	private noise(at: number, dur: number, gain: number): void {
		const ctx = this.ctx as BaseAudioContext
		const len = Math.floor(ctx.sampleRate * dur)
		const buf = ctx.createBuffer(1, len, ctx.sampleRate)
		const data = buf.getChannelData(0)
		for (let i = 0; i < len; i++)
			data[i] = (Math.random() * 2 - 1) * (1 - i / len)
		const src = ctx.createBufferSource()
		const env = ctx.createGain()
		src.buffer = buf
		env.gain.value = gain
		src.connect(env).connect(this.master as GainNode)
		src.start(at)
	}
}
