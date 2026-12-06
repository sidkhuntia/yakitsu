import { VERSUS } from '../tuning'

/** What one player can throw at the other. */
export type SendKind = 'swarm' | 'shield' | 'scramble'

export interface WordResult {
	length: number
	/** No wrong keystroke at any point on the word, corrected or not. */
	flawless: boolean
	/** Flawless words in a row, counting this one (0 when not flawless). */
	chain: number
}

/**
 * Sabotage rules, kept separate so they are the one place to tune what a
 * clean kill is worth:
 *
 *  - a flawless word of `swarmMinLen`+ letters sends a swarm monster
 *  - every `chainForShield`th flawless word in a row also sends a shield
 *  - a word of `scrambleMinLen`+ letters sends a scrambled-word monster
 *
 * Each returned entry is one monster. Callers offset them against the
 * player's own inbound queue before anything goes out.
 */
export function sendsForWord(r: WordResult): SendKind[] {
	const out: SendKind[] = []
	if (r.flawless && r.length >= VERSUS.swarmMinLen) out.push('swarm')
	if (r.flawless && r.chain > 0 && r.chain % VERSUS.chainForShield === 0) {
		out.push('shield')
	}
	if (r.length >= VERSUS.scrambleMinLen) out.push('scramble')
	return out
}
