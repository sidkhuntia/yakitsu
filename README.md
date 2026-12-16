# Yakitsku

A pixel-art typing game set at a moonlit shrine. Monsters walk four lanes
toward the shrine's lanterns; type the word over one to cut it down. Play
**Endless** alone until the lanterns go out, or **duel** a friend live, where
every flawless word sends a monster across to them.

Built with Phaser 3, TypeScript and Vite, hosted on Cloudflare Workers.

**Play:** https://yakitsu.sidkhuntia.in

## Modes

| Mode          | What it is                                                                   |
| ------------- | ---------------------------------------------------------------------------- |
| Endless       | Solo. The wave speeds up with the clock and never stops. Beat your HI.       |
| Duel a Friend | Live, two players, one room code. Same monsters for both. Last one standing. |
| Duel the Bot  | The duel against a bot that types and attacks. Easy, Medium or Hard.         |

On the menu, press <kbd>1</kbd>, <kbd>2</kbd> or <kbd>3</kbd>.

## How to play

- Type the first letter of a word to lock onto that monster, then finish the
  word to strike it. Any monster, any order.
- A wrong letter flashes red and the monster lunges. The caret waits for the
  right letter, so there is nothing to delete. <kbd>Backspace</kbd> drops your
  target so you can switch to another monster.
- A monster that reaches a lantern costs a heart.
- A 20-word combo starts **Spirit Fever**: the ward burns gold.
- <kbd>Esc</kbd> pauses Endless. <kbd>Space</kbd> on the results card runs again.

**Duel rules.** Both players are dealt the same wave from a shared seed. A
flawless word of 4+ letters sends a monster to your rival. 8+ letters sends a
scrambled one, and five flawless words in a row also send a shielded one that
takes two words to kill. Your sends cancel anything queued against you first;
otherwise attacks land three seconds after they are sent.

## Quick start

```bash
npm install
npm run dev          # http://localhost:5173, Endless and the bot work as-is
npm run dev:server   # the room server, for Duel a Friend (wrangler on :8787)
npm run verify       # typecheck + lint + tests + production build
```

| Script               | Purpose                                            |
| -------------------- | -------------------------------------------------- |
| `npm run dev`        | Vite dev server; proxies `/api` to the room server |
| `npm run dev:server` | The Worker and its Durable Object, locally         |
| `npm run test`       | Unit tests (Vitest)                                |
| `npm run verify`     | Everything CI should run                           |
| `npm run deploy`     | Build and deploy to the `yakitsu` Worker           |

Production serves at `yakitsu.sidkhuntia.in`, a custom domain attached to the
`yakitsu` Worker in the Cloudflare dashboard. It stays attached across deploys.

To deploy a throwaway preview without touching production:

```bash
npm run build && npx wrangler deploy --name yakitsu-preview
```

## Architecture

```
src/
├─ main.ts                 Game config, canvas fitting, screen switching
├─ menu.ts                 Landing menu, modals, the painted panorama
├─ menuStage.ts            The menu's attract loop: a yokai typed down and slain
├─ menuMusic.ts            The menu theme: starts on the first gesture, fades into a match
├─ lobby.ts                Friend lobby and /?room=CODE deep links
├─ scenes/
│  ├─ Boot.ts              Preload with a progress bar
│  └─ Horde.ts             The battlefield: input and presentation only
├─ systems/
│  ├─ versus/arena.ts      All game rules, Phaser-free
│  ├─ versus/spawner.ts    The seeded wave, and Endless's pace curve
│  ├─ versus/sendRules.ts  What a finished word sends
│  ├─ scenery/paint.ts     The shrine, painted procedurally as pixel art
│  ├─ scenery/Scenery.ts   Parallax, lanterns, fireflies, fever
│  ├─ sprites/             The hero and the yokai, painted in code
│  ├─ horde/               EnemyView, HordeHud, RunOverlay, Fx
│  ├─ sfx.ts               Procedural chiptune cues (Web Audio)
│  ├─ music.ts             The procedural score, tempo follows the pace
│  ├─ tuning.ts            Every balance constant
│  └─ persistence.ts       Endless record, duel record, settings
├─ net/                    protocol, roomLogic (pure), botLink, roomClient
worker/                    Cloudflare Worker + Room Durable Object
tools/                     Dev pages: sprite gallery, favicon and social image
```

`Arena`, the spawner and `roomLogic` import neither Phaser nor Workers, so the
rules, the pacing and the lobby lifecycle are unit tested in plain Node.

### Loading

`index.html` opens on a splash with its own inline styles, so it paints before
any script or stylesheet arrives. At build time a small plugin in
`vite.config.ts` removes Vite's script and stylesheet tags and writes each
bundle file's URL and byte size into the page. The splash fetches those files
as streams and lights its lanterns as the bytes arrive, then hands them to the
browser, which takes them from the cache. The menu lifts the splash once its
fonts are in. Hashed files live under `/build`, which `public/_headers` caches
for a year. The dev server keeps Vite's own tags, so there the bar just sweeps.

### The backdrop

There is no background image. `paint.ts` draws the sky, moon, mountain ranges,
pagoda, torii, stone lanterns and the four lanes onto half-resolution canvases
with whole-pixel rects and ordered dithering, and the arena shows them at 2x
with nearest-neighbour scaling. The ranges are sums of integer-frequency sines,
so they tile seamlessly for parallax. The menu paints the same scene.

### The cast

The sprites are code too. `sprites/cast.ts` draws each character as a pure
function of its animation phase, from shaded shapes (lit from the upper right,
then outlined) plus a few hand-placed pixels for faces. `sprites/bake.ts` turns
each one into run, hit and death strips at load. The death is shared: a white
flash, then the body breaks up on an ordered-dither threshold and rises into
smoke.

| Who                 | What it is                              | In the game     |
| ------------------- | --------------------------------------- | --------------- |
| The hero            | A kitsune-masked shrine guardian        | You             |
| Oni                 | A red ogre with an iron club            | Normal wave     |
| Kappa               | A river imp with a shell and beak       | Normal wave     |
| Kasa-obake          | A one-eyed hopping umbrella             | Normal wave     |
| Bakeneko            | A two-tailed cat demon                  | Normal wave     |
| Hitodama            | A spirit flame                          | Swarm (sent)    |
| Gashadokuro samurai | A skeleton in red armour, with a pavise | Shield (sent)   |
| Tanuki              | A trickster with a leaf on its head     | Scramble (sent) |

Run `npm run dev` and open `/tools/gallery.html` to see every strip zoomed in.
`src/systems/sprites/__tests__/bake.test.ts` checks that every frame stays
inside its frame and that walkers stand on their foot row.

### Sound

There are no audio files. `sfx.ts` synthesizes every cue on the Web Audio
clock. `music.ts` plays two songs written out bar by bar in the miyako-bushi
scale (D Eb G A Bb):

- **Lantern path**, the menu theme, at 76 BPM. Four bars of koto and drone,
  the tune twice on a shakuhachi-like lead, then a B section with soft taiko.
  It starts on the first click or key, since browsers lock audio until then,
  and fades out when a match starts (`menuMusic.ts`).
- **Shrine at night**, the battle song: sixteen bars in A, A', B, B'. Koto and
  drone at the countdown; taiko, wood block, bass and the lead once the run
  starts; the lead doubles an octave up with hats during spirit fever. In
  Endless the tempo rises with the pace.

A tempo-synced echo gives the plucks and the lead some room, and a limiter
keeps the mix under the sound effects.

### Endless progression

Select vocabulary difficulty before starting. Easy keeps familiar words throughout.
Medium adds longer common words, Hard introduces uncommon spellings, and I am God
starts with challenging vocabulary. All four share the same pace and three lives.

Oni surge on mistakes. Kappa accelerate from level 4. Kasa resist knockback
and briefly block it after mistakes from level 7. Bakeneko dash on mistakes
from level 11. At level 15 the wave mixes all four equally. Five flawless
words grant +15% points until the streak breaks. Every tenth grants one
reaction shield, capped at one. Duels keep their original seeded rules.

### Endless pacing

Endless takes its shape from the Chrome dino run. The wave's speed comes from
the clock, not from words dealt:

```
wpm(t) = 28 + 14 × (1 − e^(−t / 12 s)) + 6 × minutes
```

The surge reaches a cruising pace of about 42 WPM inside the first half minute,
so nobody waits around for monsters. After that the pace creeps up with no
ceiling, so everyone falls eventually. Monsters also walk faster through the
surge: their crossing time drops from 2.8 to 2.2 word budgets. The scenery
scroll and the music tempo follow the pace, and a new level arrives every 20
seconds with a chime. Monsters arrive in clusters of one to three, with a
breather after, at the same throughput.

`src/systems/versus/__tests__/endless.test.ts` pins this with simulated typists
(steady speed, a lock-on pause per word, a 3% error rate, median of five seeds):

| Typist  | Survives (median) |
| ------- | ----------------- |
| 25 WPM  | about 25 seconds  |
| 35 WPM  | about 45 seconds  |
| 45 WPM  | about 2 minutes   |
| 60 WPM  | about 4.5 minutes |
| 80 WPM  | about 8 minutes   |
| 100 WPM | about 11 minutes  |

A balance change that breaks the curve fails the test.

### Duels

The server is a relay, not a referee. Each client simulates its own board from
the shared seed; the Room Durable Object seats players, starts the match, relays
typing progress, sends and lives, and names the winner. A dropped connection
reconnects and keeps its seat for 10 seconds mid-match; a refreshed tab cannot
resume a board, so it forfeits. Hosting fits Cloudflare's free plan: static
assets are free, and the Durable Object is the SQLite-backed kind.

## Testing

- `npm run test` runs the unit tests: the arena rules, the duel send rules, the
  Endless survival curve, the room lifecycle and the reconnecting client.
- Gameplay was also checked end to end in headless Chrome against the deployed
  preview: an Endless run to game over and restart, a bot duel, and a two-browser
  online duel through the real room server. Load any page with `?debug` to expose
  the live scene as `window.__horde` for such scripts.

## Licence

MIT. See [LICENSE](./LICENSE). Every sprite, backdrop and sound is generated by
this repository's code. The two fonts, [Silkscreen](https://fonts.google.com/specimen/Silkscreen)
and [Jersey 10](https://fonts.google.com/specimen/Jersey+10), are self-hosted
under the SIL Open Font License; the licence texts sit next to the font files in
`public/assets/fonts/`.
