import { describe, expect, it } from 'vitest'
import { LANTERN_SONG, SHRINE_SONG } from '../music'

describe('songs', () => {
	it.each([
		['shrine', SHRINE_SONG],
		['lantern', LANTERN_SONG],
	])(
		'every %s bar with a lead fills exactly sixteen sixteenths',
		(_, song) => {
			for (const bar of song.bars) {
				if (!bar.lead) continue
				expect(bar.lead.reduce((n, [, len]) => n + len, 0)).toBe(16)
			}
		},
	)
})
