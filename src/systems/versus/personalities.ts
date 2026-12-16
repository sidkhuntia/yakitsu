/** Endless enemies join the wave as the clock advances. */
export type Personality = 'oni' | 'kappa' | 'kasa' | 'bakeneko'

export function personalityFor(
	level: number,
	debut: boolean,
	rng: () => number,
): Personality {
	if (debut && level === 4) return 'kappa'
	if (debut && level === 7) return 'kasa'
	if (debut && level === 11) return 'bakeneko'
	const available: Personality[] = ['oni']
	if (level >= 4) available.push('kappa')
	if (level >= 7) available.push('kasa')
	if (level >= 11) available.push('bakeneko')
	// Favour the newly introduced yokai until level 15 opens the full mix.
	if (level >= 4 && level < 15)
		available.push(available[available.length - 1])
	return available[Math.floor(rng() * available.length)]
}

export function personalitySpeed(
	personality: Personality,
	ageMs: number,
): number {
	switch (personality) {
		case 'kappa':
			return (
				1 +
				Math.min(0.35, ageMs / 30000) +
				(ageMs % 6000 >= 4500 ? 0.3 : 0)
			)
		case 'kasa':
			return 0.75
		default:
			return 1
	}
}
