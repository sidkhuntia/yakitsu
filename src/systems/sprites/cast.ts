import {
	capsule,
	ellipse,
	minus,
	Pix,
	quad,
	rect,
	union,
	type Mask,
	type Ramp,
} from './pixel'

/**
 * The cast: the fox-masked shrine guardian and the yokai that come for the
 * shrine at night. Every frame is a pure function of its animation phase.
 *
 * Characters are authored facing right with light from the upper right; the
 * baker mirrors the monsters so they walk left, toward the hero.
 */

export interface Pose {
	/** Animation phase, 0..1 over one loop. */
	t: number
	/** 1 while recoiling from a hit. */
	hurt: number
}

export interface CastMember {
	key: string
	w: number
	h: number
	/** Row the feet stand on; the sprite's origin. */
	footY: number
	/** Visible height above the feet, in art pixels: where the tag floats. */
	bodyH: number
	runFrames: number
	runFps: number
	/** Faces right as drawn; monsters are mirrored when baked. */
	mirror: boolean
	/** Colour the body dissolves into on death. */
	smoke: Ramp
	draw(p: Pix, pose: Pose): void
}

export const OUTLINE = 0x0d0a1c

const R = {
	white: [0x9b97c0, 0xe4e1f2, 0xffffff],
	indigo: [0x1b1c44, 0x2b3070, 0x4752a8],
	hair: [0x100e22, 0x1f1d3d, 0x34325f],
	red: [0x6e1726, 0xbf2d3a, 0xf06058],
	fox: [0xa3401f, 0xe46f34, 0xffa457],
	skin: [0xb57d5e, 0xefc39c, 0xffe2c4],
	iron: [0x24203a, 0x45405f, 0x726c90],
	oni: [0x6d1427, 0xbc2c3c, 0xff6b5d],
	mane: [0x6d6890, 0xc9c5df, 0xf4f2ff],
	tiger: [0xa5701a, 0xe3a72c, 0xffd35c],
	kappa: [0x1b5136, 0x37935a, 0x7fd78b],
	shell: [0x40281a, 0x74492b, 0xae7542],
	beak: [0x9a7210, 0xdcae2f, 0xffe17a],
	paper: [0x4e1745, 0x9a2c68, 0xe05d9f],
	wood: [0x3e2618, 0x6e4426, 0xa36a3a],
	cat: [0x1b1430, 0x352a56, 0x635596],
	wisp: [0x175683, 0x37addf, 0x9ff0ff],
	bone: [0x857c68, 0xcbc2a3, 0xf3eed8],
	lacquer: [0x531320, 0x952331, 0xcf4a4a],
	gold: [0x8c5d12, 0xd9a332, 0xffe28a],
	tanuki: [0x52341f, 0x936338, 0xcf9d5f],
	belly: [0xa99d7a, 0xe6dab0, 0xfff6dc],
	leaf: [0x245f27, 0x44a03e, 0x98e06c],
	sake: [0x8f8a7d, 0xe0dccd, 0xffffff],
} satisfies Record<string, Ramp>

const C = {
	black: 0x0d0a1c,
	ink: 0x1a1430,
	eyeGold: 0xffd34a,
	eyeRed: 0xff4040,
	pupil: 0x150d1a,
	tongue: 0xe8466a,
	tooth: 0xfaf6e8,
	pink: 0xff8fb2,
	sole: 0x3a2622,
}

const TAU = Math.PI * 2
const r = Math.round

const tri = (
	ax: number,
	ay: number,
	bx: number,
	by: number,
	cx: number,
	cy: number,
): Mask =>
	quad([
		[ax, ay],
		[bx, by],
		[cx, cy],
	])

/** Run-cycle helpers shared by the walkers. */
const gait = (t: number) => {
	const s = Math.sin(t * TAU)
	const c = Math.cos(t * TAU)
	return {
		s,
		c,
		/** 0 at foot contact, up to 1 mid-stride. */
		bob: Math.abs(s),
	}
}

/** A wide kimono sleeve hanging from the shoulder, swung by `swing`. */
const sleeve = (x: number, y: number, swing: number): Mask =>
	quad([
		[x - 2, y - 1],
		[x + 2, y - 1],
		[x + 3 + 4 * swing, y + 8],
		[x - 2 + 3 * swing, y + 8],
	])

// --- the hero ---------------------------------------------------------------

const hero: CastMember = {
	key: 'hero',
	w: 48,
	h: 48,
	footY: 45,
	bodyH: 42,
	runFrames: 8,
	runFps: 13,
	mirror: false,
	smoke: R.wisp,
	draw(p, { t, hurt }) {
		const { s, c, bob } = gait(t)
		const lean = hurt ? -2 : 0
		const oy = -r(bob * 1.6) + (hurt ? 1 : 0)
		const hipX = 21
		const hipY = 31 + oy

		// Tail: a fluffy brush that sways behind, white with a fox-orange tip.
		const sway = r(Math.sin(t * TAU + 1) * 2)
		const tailPts: [number, number][] = []
		for (let i = 0; i <= 16; i++) {
			const u = i / 16
			const x = (1 - u) * (1 - u) * 17 + 2 * (1 - u) * u * 7 + u * u * 8
			const y =
				(1 - u) * (1 - u) * hipY +
				2 * (1 - u) * u * (hipY + 4) +
				u * u * (19 + oy + sway)
			tailPts.push([x, y])
		}
		const tailCircle = (i: number) => {
			const u = i / 16
			const [x, y] = tailPts[i]
			// Thick through the brush, tapering to a point at the tip.
			const rad =
				1.5 + 2.6 * Math.sin(Math.PI * Math.min(1, 0.15 + u * 0.95))
			return ellipse(x, y, rad, rad)
		}
		const idx = (a: number, b: number) =>
			Array.from({ length: b - a + 1 }, (_, i) => tailCircle(a + i))
		p.blob(union(...idx(0, 12)), R.white)
		p.blob(minus(union(...idx(13, 16)), union(...idx(0, 11))), R.fox)

		// Scabbard, slung at the back hip.
		p.blob(
			capsule(hipX - 3, hipY - 2, hipX - 10, hipY + 2, 1),
			[0x1a1022, 0x2c1a38, 0x4a3060],
		)

		// Hakama legs: the far leg first, darker.
		const leg = (dir: number, ramp: Ramp) => {
			const fx = hipX + 6.5 * s * dir
			const lift = Math.max(0, 3 * c * dir)
			const fy = 43 - lift
			p.blob(
				quad([
					[hipX - 2.5, hipY - 1],
					[hipX + 2.5, hipY - 1],
					[fx + 4, fy],
					[fx - 4, fy],
				]),
				ramp,
			)
			p.fill(rect(r(fx - 2), r(fy), 5, 1), R.white[1])
			p.fill(rect(r(fx - 2), r(fy) + 1, 5, 1), C.sole)
		}
		leg(-1, [0x13143a, 0x20245a, 0x353e86])
		leg(1, R.indigo)

		// Far arm swings opposite the near leg.
		const sh = { x: 22 + lean, y: 21 + oy }
		p.blob(sleeve(sh.x, sh.y, -s), [0x8a86b0, 0xc8c4e0, 0xe4e1f2])

		// Torso: white kimono, a red collar, the red obi.
		const bx = 16 + lean
		p.blob(
			quad([
				[bx + 1, 19 + oy],
				[bx + 11, 19 + oy],
				[bx + 11, 31 + oy],
				[bx, 31 + oy],
			]),
			R.white,
		)
		p.line(bx + 9, 19 + oy, bx + 6, 25 + oy, R.red[1])
		p.line(bx + 10, 19 + oy, bx + 7, 25 + oy, R.red[0])
		p.blob(rect(bx, 27 + oy, 12, 3), R.red)
		// The obi's bow flutters behind.
		p.blob(capsule(bx, 28 + oy, bx - 2, 30 + oy + r(c), 1), R.red)

		// Sword hilt at the front hip.
		p.line(bx + 11, 28 + oy, bx + 15, 26 + oy, R.white[0])
		p.set(bx + 11, 28 + oy, R.gold[1])

		// Near arm.
		const hand = sh.x + 2 + 4 * s
		p.fill(ellipse(hand + 1, sh.y + 9.5, 1.4, 1.4), R.skin[1])
		p.blob(sleeve(sh.x + 2, sh.y, s), R.white)
		p.line(
			sh.x + 2 + r(3 * s) - 1,
			sh.y + 8,
			sh.x + 2 + r(3 * s) + 2,
			sh.y + 8,
			R.red[1],
		)

		// Head: dark hair with a trailing ponytail and a red ribbon.
		const hcx = 23 + lean
		const hcy = 13 + oy
		p.blob(
			capsule(hcx - 4, hcy - 3, hcx - 12, hcy - 1 + r(s * 1.5), 2.2),
			R.hair,
		)
		p.blob(ellipse(hcx - 1, hcy, 6, 6.2), R.hair)
		p.line(hcx - 6, hcy - 4, hcx - 10, hcy - 6 + r(c), R.red[1])
		p.line(hcx - 6, hcy - 3, hcx - 11, hcy - 2 + r(s), R.red[1])

		// The kitsune mask: white, pointed ears, a snout, red markings.
		p.blob(
			tri(hcx - 1, hcy - 4, hcx + 1, hcy - 11, hcx + 3, hcy - 4),
			R.white,
		)
		p.blob(
			tri(hcx + 3, hcy - 4, hcx + 6, hcy - 10, hcx + 7, hcy - 2),
			R.white,
		)
		p.set(hcx + 1, hcy - 7, R.red[1])
		p.set(hcx + 5, hcy - 7, R.red[1])
		p.blob(
			union(
				ellipse(hcx + 3, hcy + 0.5, 4.2, 4.8),
				ellipse(hcx + 7, hcy + 2.5, 2.8, 1.8),
			),
			R.white,
		)
		p.stamp(['rr..', '.rr.', '....', '...k'], hcx + 3, hcy - 1, {
			r: R.red[1],
			k: C.black,
		})
		p.set(hcx + 9, hcy + 2, C.black)
		p.set(hcx + 2, hcy - 3, R.red[1])
	},
}

// --- yokai ------------------------------------------------------------------

/** Oni: a red ogre with an iron club on its shoulder. */
const oni: CastMember = {
	key: 'oni',
	w: 40,
	h: 40,
	footY: 37,
	bodyH: 33,
	runFrames: 8,
	runFps: 10,
	mirror: true,
	smoke: R.paper,
	draw(p, { t, hurt }) {
		const { s, bob } = gait(t)
		const oy = -r(bob) + (hurt ? 1 : 0)
		const lean = hurt ? -2 : 0
		// Club over the shoulder, behind everything.
		const ct = r(bob)
		p.blob(
			union(
				capsule(24 + lean, 21 + oy, 14 + lean, 9 + oy + ct, 1.6),
				capsule(14 + lean, 11 + oy + ct, 7 + lean, 6 + oy + ct, 3),
			),
			[0x15121f, 0x2e2a42, 0x4f4a6c],
		)
		for (const [x, y] of [
			[9, 6],
			[11, 4],
			[7, 3],
			[12, 8],
		])
			p.set(x + lean, y + oy + ct, R.gold[2])

		// Stumpy legs.
		for (const dir of [-1, 1]) {
			const fx = 19 + 3 * s * dir
			p.blob(
				capsule(19, 30 + oy, fx, 35, 2.6),
				dir < 0 ? [0x4d0f1c, 0x8c2030, 0xbc2c3c] : R.oni,
			)
			p.fill(rect(r(fx - 2), 36, 5, 1), C.sole)
		}
		// Belly and a tiger-skin loincloth.
		p.blob(ellipse(19 + lean, 24 + oy, 8.5, 8), R.oni)
		const cloth = rect(11 + lean, 27 + oy, 17, 4)
		p.blob(cloth, R.tiger)
		for (let x = 12; x < 28; x += 3)
			p.line(x + lean, 27 + oy, x + 1 + lean, 30 + oy, C.ink)
		// Arm up to the club.
		p.blob(capsule(23 + lean, 19 + oy, 25 + lean, 24 + oy, 2.4), R.oni)

		// Head with a white mane, yellow horns, a fanged grin.
		const hx = 21 + lean
		const hy = 12 + oy
		p.blob(
			union(
				ellipse(hx - 2, hy, 5.5, 5.5),
				tri(hx - 8, hy + 3, hx - 5, hy - 2, hx - 4, hy + 5),
				tri(hx - 7, hy - 4, hx - 3, hy - 6, hx - 4, hy),
			),
			R.mane,
		)
		p.blob(tri(hx - 3, hy - 4, hx - 1, hy - 9, hx + 1, hy - 4), R.tiger)
		p.blob(tri(hx + 3, hy - 4, hx + 6, hy - 8, hx + 6, hy - 3), R.tiger)
		p.blob(ellipse(hx + 1, hy + 1, 5.5, 5.5), R.oni)
		p.stamp(
			hurt
				? ['k.k..k.k', '.k....k.', 'k.k..k.k', '........', '.wkkkkw.']
				: ['yy...yy.', 'yk...yk.', '........', '.w....w.', '.wkkkkw.'],
			hx - 2,
			hy - 2,
			{ y: C.eyeGold, k: C.black, w: C.tooth },
		)
	},
}

/** Kappa: a river imp with a shell, a beak and a water-filled plate. */
const kappa: CastMember = {
	key: 'kappa',
	w: 40,
	h: 40,
	footY: 37,
	bodyH: 30,
	runFrames: 8,
	runFps: 12,
	mirror: true,
	smoke: R.wisp,
	draw(p, { t, hurt }) {
		const { s, c, bob } = gait(t)
		const oy = -r(bob * 1.5) + (hurt ? 1 : 0)
		const lean = hurt ? -3 : 0
		// Legs: thin, webbed feet.
		for (const dir of [-1, 1]) {
			const fx = 19 + 5 * s * dir
			const fy = 36 - Math.max(0, 2 * c * dir)
			p.blob(
				capsule(19, 28 + oy, fx, fy, 1.6),
				dir < 0 ? [0x123d28, 0x24683f, 0x37935a] : R.kappa,
			)
			p.fill(rect(r(fx - 1), r(fy), 4, 1), R.kappa[0])
		}
		// Shell on the back.
		p.blob(ellipse(14 + lean, 21 + oy, 6.5, 8.5), R.shell)
		for (const [x, y] of [
			[12, 17],
			[15, 21],
			[12, 25],
		]) {
			p.set(x + lean, y + oy, R.shell[2])
			p.set(x + 1 + lean, y + oy, R.shell[2])
		}
		// Hunched body.
		p.blob(ellipse(20 + lean, 22 + oy, 6, 8), R.kappa)
		p.blob(
			ellipse(22 + lean, 24 + oy, 3, 5),
			[0x9a9a54, 0xd8d47a, 0xf4f0a8],
		)
		// Reaching arms with webbed hands.
		const ax = 26 + lean + r(2 * s)
		p.blob(capsule(22 + lean, 18 + oy, ax, 22 + oy, 1.5), R.kappa)
		p.stamp(['g.g', 'ggg'], ax, 21 + oy, { g: R.kappa[1] })

		// Head: beak forward, hair fringe, the plate on top.
		const hx = 22 + lean
		const hy = 11 + oy
		p.blob(ellipse(hx, hy, 5.5, 5), R.kappa)
		p.blob(tri(hx + 3, hy, hx + 10, hy + 2, hx + 3, hy + 4), R.beak)
		p.fill(rect(hx + 4, hy + 2, 6, 1), R.beak[0])
		p.blob(ellipse(hx - 0.5, hy - 4, 6, 2.2), R.hair)
		p.fill(ellipse(hx - 0.5, hy - 5, 4, 1.4), 0xa8e6ff)
		p.set(hx - 2, hy - 6, 0xffffff)
		p.stamp(hurt ? ['k.k', '.k.', 'k.k'] : ['ww', 'wk'], hx + 1, hy - 2, {
			w: 0xffffff,
			k: C.black,
		})
	},
}

/** Kasa-obake: a one-eyed paper umbrella hopping on a single leg. */
const kasa: CastMember = {
	key: 'kasa',
	w: 40,
	h: 40,
	footY: 35,
	bodyH: 32,
	runFrames: 8,
	runFps: 12,
	mirror: true,
	smoke: R.paper,
	draw(p, { t, hurt }) {
		// A hop: airborne for most of the loop, a squash on landing.
		const air = Math.sin(t * Math.PI)
		const oy = -r(air * 4) + (hurt ? 1 : 0)
		const squash = air < 0.25 ? 1 : 0
		const lean = hurt ? -2 : 0

		// The leg and its geta.
		const kneeX = 20 + (squash ? 2 : 1)
		p.blob(capsule(20 + lean, 25 + oy, kneeX + lean, 31 + oy, 1.5), R.skin)
		p.blob(capsule(kneeX + lean, 31 + oy, 20 + lean, 35 + oy, 1.5), R.skin)
		p.fill(rect(16 + lean, 35 + oy, 9, 1), R.wood[1])
		p.fill(rect(17 + lean, 36 + oy, 2, 1), R.wood[0])
		p.fill(rect(22 + lean, 36 + oy, 2, 1), R.wood[0])

		// The canopy: a dome with ribs, flattened on landing.
		const cy = 21 + oy + squash
		const dome = minus(
			ellipse(20 + lean, cy, 13, 13 - squash * 2),
			rect(0, cy + 1, 40, 40),
		)
		const fringe = rect(7 + lean, cy, 27, 3)
		p.blob(union(dome, fringe), R.paper)
		for (const x of [-9, -3, 3, 9])
			p.line(20 + lean, cy - 12, 20 + x + lean, cy + 2, R.paper[0])
		// Scalloped edge.
		for (let x = 8; x < 34; x += 3) p.set(x + lean, cy + 3, R.paper[0])
		p.blob(rect(19 + lean, cy - 15, 2, 3), R.wood)

		// One huge eye and a lolling tongue.
		const ex = 22 + lean
		const ey = cy - 6
		p.fill(ellipse(ex, ey, 4, 3.6), 0xffffff)
		if (hurt)
			p.stamp(
				['k...k', '.k.k.', '..k..', '.k.k.', 'k...k'],
				ex - 2,
				ey - 2,
				{ k: C.black },
			)
		else p.fill(ellipse(ex + 1, ey, 1.8, 2.2), C.pupil)
		p.blob(capsule(23 + lean, cy, 26 + lean, cy + 6 + r(air * 2), 1.4), [
			0xa0234a,
			C.tongue,
			0xff9ab8,
		])
	},
}

/** Bakeneko: a two-tailed cat demon prowling on its hind legs. */
const bakeneko: CastMember = {
	key: 'bakeneko',
	w: 40,
	h: 40,
	footY: 37,
	bodyH: 32,
	runFrames: 8,
	runFps: 12,
	mirror: true,
	smoke: R.paper,
	draw(p, pose) {
		// Drawn two pixels forward so the swaying tails stay inside the frame.
		const art = new Pix(p.w, p.h)
		drawBakeneko(art, pose)
		p.paste(art, 2, 0)
	},
}

function drawBakeneko(p: Pix, { t, hurt }: Pose): void {
	const { s, c, bob } = gait(t)
	const oy = -r(bob * 1.2) + (hurt ? 1 : 0)
	const lean = hurt ? -3 : 0
	// Twin tails, forked and swaying.
	for (const [dx, ph] of [
		[0, 0],
		[3, 1.6],
	]) {
		const sway = Math.sin(t * TAU + ph) * 2
		const midX = 7 + dx + lean
		const midY = 24 + oy
		const tipX = 4 + dx + sway + lean
		const tipY = 15 + oy
		p.blob(
			union(
				capsule(13 + lean, 28 + oy, midX, midY, 1.3),
				capsule(midX, midY, tipX, tipY, 1.2),
			),
			R.cat,
		)
		// Ghost-fire at the tips.
		p.fill(ellipse(tipX + 0.5, tipY - 1, 1.4, 2), 0x8f7dff)
		p.set(tipX, tipY - 3, 0xc9beff)
	}
	for (const dir of [-1, 1]) {
		const fx = 18 + 5 * s * dir
		const fy = 36 - Math.max(0, 2 * c * dir)
		p.blob(
			capsule(17, 28 + oy, fx, fy, 2),
			dir < 0 ? [0x120d22, 0x241c3e, 0x352a56] : R.cat,
		)
	}
	p.blob(ellipse(18 + lean, 23 + oy, 6, 8), R.cat)
	p.blob(
		ellipse(20 + lean, 24 + oy, 2.6, 4.5),
		[0x6a5a9a, 0x9c8cc8, 0xc8bcef],
	)
	// Claws out.
	const ax = 25 + lean + r(1.5 * s)
	p.blob(capsule(21 + lean, 19 + oy, ax, 17 + oy, 1.6), R.cat)
	p.stamp(['w.w', '.w.'], ax, 14 + oy, { w: 0xffffff })
	// Red collar and a gold bell.
	p.fill(rect(15 + lean, 17 + oy, 9, 1), R.red[1])
	p.blob(ellipse(21 + lean, 18.5 + oy, 1.6, 1.6), R.gold)

	const hx = 20 + lean
	const hy = 11 + oy
	p.blob(tri(hx - 5, hy - 2, hx - 4, hy - 9, hx - 1, hy - 4), R.cat)
	p.blob(tri(hx + 1, hy - 4, hx + 4, hy - 9, hx + 5, hy - 2), R.cat)
	p.set(hx - 3, hy - 5, C.pink)
	p.set(hx + 3, hy - 5, C.pink)
	p.blob(ellipse(hx, hy, 5.8, 5), R.cat)
	p.stamp(
		hurt
			? ['k.k.k.k', '.k...k.', 'k.k.k.k', '...p...']
			: ['yy...yy', 'yk...yk', '.......', '...p...', '..w.w..'],
		hx - 3,
		hy - 2,
		{ y: C.eyeGold, k: C.black, p: C.pink, w: 0xffffff },
	)
}

/** Hitodama: a small spirit flame. Swarms come in these. */
const hitodama: CastMember = {
	key: 'hitodama',
	w: 40,
	h: 40,
	footY: 37,
	bodyH: 26,
	runFrames: 6,
	runFps: 12,
	mirror: true,
	smoke: R.wisp,
	draw(p, { t, hurt }) {
		const oy = r(Math.sin(t * TAU) * 2) - 3
		const flick = Math.sin(t * TAU * 2)
		const lean = hurt ? -2 : 0
		// A teardrop head with a flickering tail streaming back and up.
		const tail = union(
			capsule(20 + lean, 24 + oy, 12 + lean, 20 + oy + flick, 3.5),
			capsule(12 + lean, 20 + oy + flick, 5 + lean, 14 + oy - flick, 2),
			capsule(5 + lean, 14 + oy - flick, 3 + lean, 9 + oy, 1),
		)
		p.blob(union(tail, ellipse(22 + lean, 25 + oy, 6.5, 6)), R.wisp)
		p.fill(ellipse(23 + lean, 25 + oy, 3.5, 3.2), 0xdffaff)
		p.stamp(
			hurt ? ['k.k', '...', 'k.k'] : ['k.k', '...', '.k.'],
			22 + lean,
			23 + oy,
			{
				k: 0x123d66,
			},
		)
	},
}

/** Gashadokuro: a skeleton samurai in red armour under a crested helmet. */
const samurai: CastMember = {
	key: 'samurai',
	w: 40,
	h: 40,
	footY: 37,
	bodyH: 34,
	runFrames: 8,
	runFps: 9,
	mirror: true,
	smoke: R.wisp,
	draw(p, pose) {
		drawSamurai(p, pose, false)
	},
}

function drawSamurai(p: Pix, { t, hurt }: Pose, guard: boolean): void {
	const { s, c, bob } = gait(t)
	const stride = guard ? 0.35 : 1
	const oy = -r(bob * (guard ? 0.5 : 1)) + (hurt ? 1 : 0)
	const lean = hurt ? -2 : 0
	// Bone legs.
	for (const dir of [-1, 1]) {
		const fx = 19 + 5 * s * dir * stride
		const fy = 36 - Math.max(0, 2 * c * dir * stride)
		p.blob(capsule(19, 27 + oy, fx, fy, 1), R.bone)
		p.fill(rect(r(fx - 1), r(fy), 4, 1), R.bone[0])
	}
	// Armour: a skirt of lacquered plates and a cuirass laced with gold.
	p.blob(
		quad([
			[13 + lean, 24 + oy],
			[25 + lean, 24 + oy],
			[27 + lean, 30 + oy],
			[11 + lean, 30 + oy],
		]),
		R.lacquer,
	)
	for (let x = 13; x < 27; x += 3)
		p.line(x + lean, 25 + oy, x + lean, 29 + oy, R.gold[1])
	p.blob(rect(14 + lean, 15 + oy, 11, 10), R.lacquer)
	for (let y = 17; y < 25; y += 3)
		p.line(14 + lean, y + oy, 24 + lean, y + oy, R.gold[1])
	// Sword arm (hidden behind the shield when guarding).
	if (!guard) {
		const ax = 26 + lean + r(2 * s)
		p.blob(capsule(23 + lean, 16 + oy, ax, 22 + oy, 1), R.bone)
		p.line(ax, 22 + oy, ax + 7, 15 + oy, 0xd8dcf0)
		p.line(ax - 1, 23 + oy, ax + 1, 21 + oy, R.lacquer[0])
	}
	// Skull under a kabuto with a gold crescent crest.
	const hx = 20 + lean
	const hy = 10 + oy
	p.blob(ellipse(hx, hy + 1, 4.8, 4.8), R.bone)
	p.stamp(
		hurt ? ['k.k..k.k', '.k....k.', 'k.k..k.k'] : ['.kk..kk.', '.kr..kr.'],
		hx - 3,
		hy,
		{
			k: C.black,
			r: C.eyeRed,
		},
	)
	p.stamp(['k.k.k'], hx - 1, hy + 4, { k: C.black })
	p.blob(minus(ellipse(hx, hy - 1, 7, 5), rect(0, hy - 1, 40, 40)), R.iron)
	p.blob(rect(hx - 8, hy - 1, 16, 2), R.iron)
	p.stamp(['g.....g', '.ggggg.'], hx - 3, hy - 7, {
		g: R.gold[2],
	})

	if (guard) {
		// A tall wooden pavise with a tomoe crest.
		p.blob(rect(23 + lean, 12 + oy, 8, 22), R.wood)
		for (const y of [17, 23, 29])
			p.line(23 + lean, y + oy, 30 + lean, y + oy, R.wood[0])
		p.fill(ellipse(27 + lean, 21 + oy, 3, 3), R.red[1])
		p.fill(ellipse(27 + lean, 21 + oy, 1.3, 1.3), R.wood[2])
	}
}

/** The samurai's guard, shown while its shield holds. */
export const samuraiGuard = {
	frames: 4,
	fps: 8,
	draw(p: Pix, t: number): void {
		drawSamurai(p, { t, hurt: 0 }, true)
	},
}

/** Tanuki: the trickster with a leaf on its head. It scrambles words. */
const tanuki: CastMember = {
	key: 'tanuki',
	w: 40,
	h: 40,
	footY: 37,
	bodyH: 30,
	runFrames: 8,
	runFps: 11,
	mirror: true,
	smoke: R.leaf,
	draw(p, { t, hurt }) {
		const { s, bob } = gait(t)
		const oy = -r(bob * 1.4) + (hurt ? 1 : 0)
		const lean = hurt ? -2 : 0
		// Striped bushy tail.
		const tail = capsule(12 + lean, 30 + oy, 5 + lean, 24 + oy + r(s), 3.2)
		p.blob(tail, R.tanuki)
		p.line(7 + lean, 23 + oy + r(s), 9 + lean, 28 + oy + r(s), R.tanuki[0])
		for (const dir of [-1, 1]) {
			const fx = 19 + 3 * s * dir
			p.blob(
				capsule(19, 31 + oy, fx, 35, 2.2),
				dir < 0 ? [0x3a2414, 0x6a4524, 0x936338] : R.tanuki,
			)
			p.fill(rect(r(fx - 2), 36, 5, 1), R.tanuki[0])
		}
		// Round belly, sake flask held in front.
		p.blob(ellipse(19 + lean, 25 + oy, 8, 7.5), R.tanuki)
		p.blob(ellipse(21 + lean, 26 + oy, 5, 5.2), R.belly)
		const fx = 26 + lean + r(s)
		p.blob(
			union(ellipse(fx, 25 + oy, 2.6, 3), rect(fx - 1, 20 + oy, 2, 3)),
			R.sake,
		)
		p.fill(rect(fx - 1, 24 + oy, 3, 2), R.red[1])
		p.blob(capsule(22 + lean, 21 + oy, fx - 1, 24 + oy, 1.6), R.tanuki)

		const hx = 20 + lean
		const hy = 12 + oy
		p.blob(ellipse(hx - 4, hy - 4, 2.2, 2.2), R.tanuki)
		p.blob(ellipse(hx + 4, hy - 4, 2.2, 2.2), R.tanuki)
		p.blob(ellipse(hx, hy, 6, 5.2), R.tanuki)
		// The raccoon mask, white muzzle.
		p.fill(ellipse(hx - 2, hy, 2.2, 1.6), R.hair[1])
		p.fill(ellipse(hx + 3, hy, 2.2, 1.6), R.hair[1])
		p.fill(ellipse(hx + 1, hy + 3, 3, 1.8), R.belly[1])
		p.stamp(
			hurt ? ['k...k', '.....'] : ['w...w', 'k...k'],
			hx - 2,
			hy - 1,
			{
				w: 0xffffff,
				k: C.black,
			},
		)
		p.set(hx + 2, hy + 2, C.black)
		// The leaf.
		p.blob(capsule(hx - 1, hy - 5, hx + 3, hy - 7, 1.5), R.leaf)
		p.line(hx - 1, hy - 5, hx + 3, hy - 7, R.leaf[0])
	},
}

export const CAST = {
	hero,
	oni,
	kappa,
	kasa,
	bakeneko,
	hitodama,
	samurai,
	tanuki,
} as const
export type CastKey = keyof typeof CAST
