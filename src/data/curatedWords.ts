import type { DifficultyId } from '../systems/tuning'

/**
 * Curated vocabulary, grouped into bands by how familiar / demanding a word is.
 *
 * Bands are shared building blocks; `VOCABULARY` decides which bands each
 * difficulty draws from and how the mix shifts over a run. Words are authored
 * lowercase for readability and upper-cased on load. Letters a-z only.
 */
export type WordBand =
	| 'starter' // 3-4 letters, first words a child knows
	| 'everyday' // familiar nouns/adjectives, 4-6 letters
	| 'comfortable' // familiar, longer (6-8)
	| 'common' // ordinary adult vocabulary, 5-6 letters
	| 'moderate' // moderately complex, 7-10 letters
	| 'uncommon' // real words most people rarely type
	| 'challenge' // awkward letter patterns: clusters, doubles, z/q/x/k/y
	| 'rare' // long, rare and rewarding

const w = (s: string): string[] => s.trim().split(/\s+/)

export const BAND_WORDS: Record<WordBand, string[]> = {
	starter: w(`
		cat dog sun hat cup pen bed bus box car map pig cow hen fox bee bag key
		leg arm eye ear toy egg ice jam nut owl pie rug sky star moon fish bird
		cake milk book door tree rain snow frog duck bear lamp ship ball kite
		rope sock shoe hand foot nose hair lion wolf sand wind fire gold blue
		pink road farm lake boat bell coin drum fork gift hill jump king leaf
		nest pond ring seed soap tent vase wave yard zoo
	`),
	everyday: w(`
		apple bread water house river cloud plant tiger horse mouse chair table
		clock paper pencil candy flower grass happy lemon music night ocean
		piano queen robot smile train uncle voice whale yellow zebra beach
		brush camel dance dream eagle field glass heart juice knife light money
		north olive party quiet radio sheep stone sugar tooth orange purple
		silver bottle button circle dinner family friend jacket ladder market
		planet rocket summer winter spoon sleep laugh bring
	`),
	comfortable: w(`
		garden kitchen sunshine rainbow monkey rabbit pillow blanket window
		holiday morning teacher balloon pancake giraffe popcorn dolphin penguin
		pumpkin sandwich football birthday bedroom bathroom umbrella elephant
		chicken cookie library airport bicycle campfire candle carrot chimney
		costume curtain desert dragon feather forest hammock island jungle
		kitten lantern mailbox napkin orchard parrot pirate puzzle shadow
		sponge stream sunset thunder tractor trumpet turtle violin walnut
		weather wizard
	`),
	common: w(`
		bridge anchor basket bubble cactus canyon carpet cherry circus clover
		cobweb copper cotton crayon donkey engine fabric falcon fiddle finger
		gadget gentle ginger glider goblin harbor helmet hollow hunter jigsaw
		kettle knight legend magnet marble meadow mirror nectar needle oyster
		palace pepper pickle puddle rescue ribbon saddle salmon shield signal
		spider spiral statue sticky stripe summit tablet temple ticket timber
		tunnel valley velvet wallet wander whistle winner wonder castle pocket
		blazing bonfire cannon canvas casual clumsy cradle dazzle fossil galaxy
		gravel gutter hermit insect jester
	`),
	moderate: w(`
		adventure mountain journey blizzard captain festival treasure
		notebook backpack chocolate dinosaur calendar champion compass courage
		crystal diamond distance explorer fountain generous harvest horizon
		invention kingdom language lightning magician mystery orchestra
		painting passenger pyramid quantity question reflection skeleton
		stadium strategy submarine telescope thousand tornado universe
		vacation volcano warrior whisper wilderness wonderful airplane
		alphabet ancient athlete balance barrier battery boundary breakfast
		brilliant cabinet capital carnival chapter climate cluster comfort
		concert curious dazzling decision diploma dynamic eclipse economy
		emerald evening excited factory fantasy fortune freedom frontier
		gallery glacier gravity habitat history hospital imagine industry
		jewelry kangaroo laughter machine monument nutrient
	`),
	uncommon: w(`
		abacus almanac amphora anemone aqueduct arbiter astute avalanche
		bastion belfry bivouac bonanza bulwark caldera carafe catalyst cavort
		chandelier cistern cloister cobbler conclave cornice cravat cudgel
		curio dirge doldrums elixir enclave epitome fathom filigree flotsam
		foray fresco gambit garnet gauntlet gossamer grotto gyrate halcyon
		hovel idyll inkwell jetsam knoll labyrinth lagoon lattice lectern
		lichen lyceum maelstrom mantle mosaic nebula nomad obelisk ochre
		ordeal paragon parapet pavilion pendulum pergola plinth plumage
		quarry quiver rampart relic rivulet rostrum sable scepter scythe
		sextant sundial taffeta talisman tapestry tendril thicket tundra
		turret umber vestige vortex wisteria zenith
	`),
	challenge: w(`
		rhythm strength strengths quartz jukebox awkward zephyr sphinx whiskey
		wrench glyph nymph lymph myrrh psalm tsunami knapsack gnarled knuckle
		rhubarb rhinoceros scheming schedule scissors squirrel squeeze squelch
		scratch stretch thoughtful throughout twelfth clutch crunch shrimp
		bookkeeper committee possess success necessary address millennium
		occurrence embarrass accommodate rhetoric syllable pharmacy physique
		zigzag quizzical puzzling buzzword jackpot knickknack flapjack jaywalk
		crypt lynx fizzy quirky cryptic gymnast hypnosis mnemonic pneumonia
		sovereign
	`),
	rare: w(`
		ephemeral ubiquitous serendipity sycophant mellifluous juxtapose
		quintessence obfuscate perspicacious onomatopoeia idiosyncrasy
		ineffable luminescent melancholy effervescent magnanimous nefarious
		ostentatious pernicious quixotic reverberate sonorous tenacious
		ethereal clandestine cacophony euphemism gregarious iconoclast
		kaleidoscope lackadaisical omniscient paradigm quagmire recalcitrant
		serpentine trepidation unfathomable vicissitude whimsical zeitgeist
		apotheosis catharsis dichotomy ebullient fastidious grandiloquent
		hegemony impeccable juggernaut nebulous oblivion panacea quandary
		resplendent sanguine taciturn ululate vociferous wanderlust
		equanimity labyrinthine
	`),
}

/** Relative band weights at a given point in the run (need not sum to 1). */
export type BandWeights = Partial<Record<WordBand, number>>

export interface WeightKeyframe {
	/** Words completed at which these weights apply exactly. */
	at: number
	weights: BandWeights
}

export interface VocabularyPlan {
	/** Hard word-length bounds for the difficulty, whatever the band says. */
	minLen: number
	maxLen: number
	/**
	 * Ordered by `at`. Weights are linearly interpolated between keyframes and
	 * held flat before the first and after the last, so the mix shifts smoothly
	 * rather than jumping at a threshold.
	 */
	keyframes: WeightKeyframe[]
}

/**
 * How each difficulty uses the bands.
 *
 *  - Easy: familiar words for the entire run; only length grows.
 *  - Medium: common words first, then moderately complex ones.
 *  - Hard: moderate -> uncommon -> awkward letter patterns.
 *  - I am God: no hand-holding; rare, worthwhile words from the first word.
 */
export const VOCABULARY: Record<DifficultyId, VocabularyPlan> = {
	easy: {
		minLen: 3,
		maxLen: 8,
		keyframes: [
			{ at: 0, weights: { starter: 1 } },
			{ at: 10, weights: { starter: 0.45, everyday: 0.55 } },
			{
				at: 30,
				weights: { starter: 0.1, everyday: 0.6, comfortable: 0.3 },
			},
			{
				at: 60,
				weights: { starter: 0.05, everyday: 0.4, comfortable: 0.55 },
			},
		],
	},
	medium: {
		minLen: 4,
		maxLen: 10,
		keyframes: [
			{ at: 0, weights: { everyday: 0.3, common: 0.7 } },
			{ at: 15, weights: { common: 0.75, moderate: 0.25 } },
			{ at: 40, weights: { common: 0.35, moderate: 0.65 } },
			{ at: 80, weights: { common: 0.2, moderate: 0.8 } },
		],
	},
	hard: {
		minLen: 4,
		maxLen: 11,
		keyframes: [
			{
				at: 0,
				weights: {
					common: 0.35,
					moderate: 0.45,
					uncommon: 0.15,
					challenge: 0.05,
				},
			},
			{
				at: 20,
				weights: {
					common: 0.1,
					moderate: 0.4,
					uncommon: 0.3,
					challenge: 0.2,
				},
			},
			{
				at: 50,
				weights: { moderate: 0.2, uncommon: 0.4, challenge: 0.4 },
			},
			{
				at: 90,
				weights: { moderate: 0.1, uncommon: 0.4, challenge: 0.5 },
			},
		],
	},
	'i-am-god': {
		minLen: 6,
		maxLen: 12,
		keyframes: [
			{ at: 0, weights: { uncommon: 0.4, challenge: 0.3, rare: 0.3 } },
			{ at: 25, weights: { uncommon: 0.2, challenge: 0.3, rare: 0.5 } },
			{ at: 60, weights: { challenge: 0.3, rare: 0.7 } },
		],
	},
}
