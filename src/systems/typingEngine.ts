/**
 * Pure, DOM-free typing model.
 *
 * Deliberately knows nothing about Phaser so it can be reasoned about and
 * unit-tested in isolation.
 */

export type CharState = 'pending' | 'correct' | 'wrong'

/**
 * A wrong key never advances the caret. It marks the letter under the caret
 * red until the right key lands, so the word can never look finished while it
 * still holds a typo, and there is nothing to backspace out.
 */
export class TypingEngine {
	private readonly states: CharState[]
	private caret = 0

	constructor(private readonly word: string) {
		this.states = word.split('').map(() => 'pending' as CharState)
	}

	/** Feed a keystroke. True when it was the expected letter. */
	input(char: string): boolean {
		if (this.caret >= this.word.length) return false
		if (char.toUpperCase() === this.word[this.caret]) {
			this.states[this.caret] = 'correct'
			this.caret++
			return true
		}
		this.states[this.caret] = 'wrong'
		return false
	}

	isComplete(): boolean {
		return this.caret >= this.word.length
	}

	getCaret(): number {
		return this.caret
	}

	getStates(): readonly CharState[] {
		return this.states
	}
}
