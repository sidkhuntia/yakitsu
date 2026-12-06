export interface EndlessRecord {
	best: number
	bestWpm: number
	longestCombo: number
	runs: number
	words: number
	playMs: number
}

export interface DuelRecord {
	wins: number
	losses: number
}

export interface SaveData {
	version: number
	endless: EndlessRecord
	duels: DuelRecord
	settings: Settings
}

export interface Settings {
	muted: boolean
	/** Separate channel so players can drop the music but keep the SFX. */
	musicVolume: number
	sfxVolume: number
	dyslexicFont: boolean
	lockInputOnMistake: boolean
	showDangerZone: boolean
	screenShake: boolean
	/** Caps monster speed as a fraction of the fair budget. 1 = fair, <1 = easier. */
	assistLevel: number
}

export interface RunStats {
	score: number
	wpm: number
	maxCombo: number
	words: number
	durationMs: number
}

const STORAGE_KEY = 'yatiksu-save-v1'
const VERSION = 3

const emptyEndless = (): EndlessRecord => ({
	best: 0,
	bestWpm: 0,
	longestCombo: 0,
	runs: 0,
	words: 0,
	playMs: 0,
})

const DEFAULT_SETTINGS: Settings = {
	muted: false,
	musicVolume: 0.35,
	sfxVolume: 0.8,
	dyslexicFont: false,
	lockInputOnMistake: false,
	showDangerZone: true,
	screenShake: true,
	assistLevel: 1,
}

const num = (v: unknown): number =>
	typeof v === 'number' && Number.isFinite(v) ? v : 0

/**
 * Read + repair the save blob.
 *
 * Every field is defaulted individually so a partially-written or older save
 * can never crash the boot path. Saves from before v3 keep their settings;
 * their classic-mode scores do not carry over, since endless scores differently.
 */
export function loadData(): SaveData {
	const fallback: SaveData = {
		version: VERSION,
		endless: emptyEndless(),
		duels: { wins: 0, losses: 0 },
		settings: { ...DEFAULT_SETTINGS },
	}
	let raw: string | null = null
	try {
		raw = localStorage.getItem(STORAGE_KEY)
	} catch {
		// Private-mode / storage disabled: play with in-memory defaults.
		return fallback
	}
	if (!raw) return fallback
	try {
		const parsed = JSON.parse(raw) as Partial<SaveData>
		const e =
			(parsed.version === VERSION ? parsed.endless : undefined) ?? {}
		const d = (parsed.version === VERSION ? parsed.duels : undefined) ?? {}
		return {
			version: VERSION,
			endless: {
				best: num((e as EndlessRecord).best),
				bestWpm: num((e as EndlessRecord).bestWpm),
				longestCombo: num((e as EndlessRecord).longestCombo),
				runs: num((e as EndlessRecord).runs),
				words: num((e as EndlessRecord).words),
				playMs: num((e as EndlessRecord).playMs),
			},
			duels: {
				wins: num((d as DuelRecord).wins),
				losses: num((d as DuelRecord).losses),
			},
			settings: { ...DEFAULT_SETTINGS, ...parsed.settings },
		}
	} catch {
		return fallback
	}
}

function persist(data: SaveData): void {
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify(data))
	} catch {
		// Storage full or blocked: the run still plays, it just isn't recorded.
	}
}

/** Record a finished endless run. @returns the previous best, for the results screen. */
export function saveEndlessRun(run: RunStats): number {
	const data = loadData()
	const e = data.endless
	const previous = e.best
	e.best = Math.max(e.best, run.score)
	e.bestWpm = Math.max(e.bestWpm, run.wpm)
	e.longestCombo = Math.max(e.longestCombo, run.maxCombo)
	e.runs++
	e.words += run.words
	e.playMs += run.durationMs
	persist(data)
	return previous
}

/** Count a finished duel against a friend. Practice bouts are not recorded. */
export function saveDuel(won: boolean): DuelRecord {
	const data = loadData()
	if (won) data.duels.wins++
	else data.duels.losses++
	persist(data)
	return data.duels
}

export function clearHighscores(): void {
	const data = loadData()
	data.endless = emptyEndless()
	data.duels = { wins: 0, losses: 0 }
	persist(data)
}

export function updateSettings(patch: Partial<Settings>): void {
	const data = loadData()
	data.settings = { ...data.settings, ...patch }
	persist(data)
}

export { STORAGE_KEY }
