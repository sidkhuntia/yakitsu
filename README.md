# Yakitsku

A pixel-art typing game set at a moonlit shrine. Monsters walk four lanes
toward the shrine's lanterns; type the word over one to cut it down. Play
**Endless** alone until the lanterns go out, or **duel** a friend live, where
every flawless word sends a monster across to them.

Built with Phaser 3, TypeScript and Vite, hosted on Cloudflare Workers.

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
- A wrong letter turns red and the monster lunges. <kbd>Backspace</kbd> fixes it.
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

To deploy a throwaway preview without touching production:

```bash
npm run build && npx wrangler deploy --name yakitsu-preview
```

## Architecture

```
src/
├─ main.ts                 Game config, canvas fitting, screen switching
├─ menu.ts                 Landing menu, modals, the painted panorama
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
│  ├─ horde/               EnemyView, HordeHud, RunOverlay, Fx
│  ├─ sfx.ts               Procedural chiptune cues (Web Audio)
│  ├─ tuning.ts            Every balance constant
│  └─ persistence.ts       Endless record, duel record, settings
├─ net/                    protocol, roomLogic (pure), botLink, roomClient
worker/                    Cloudflare Worker + Room Durable Object
```

`Arena`, the spawner and `roomLogic` import neither Phaser nor Workers, so the
rules, the pacing and the lobby lifecycle are unit tested in plain Node.

### The backdrop

There is no background image. `paint.ts` draws the sky, moon, mountain ranges,
pagoda, torii, stone lanterns and the four lanes onto half-resolution canvases
with whole-pixel rects and ordered dithering, and the arena shows them at 2x
with nearest-neighbour scaling. The ranges are sums of integer-frequency sines,
so they tile seamlessly for parallax. The menu paints the same scene.

### Endless pacing

Endless sets the wave's speed from the clock, not from words dealt:

```
wpm(t) = 22 + 26 × (1 − e^(−t / 80 s)) + 7 × minutes
```

A quick early climb keeps a good typist busy within a minute; the linear term
has no ceiling, so everyone falls eventually. Monsters arrive in clusters of one
to three with a breather after, at the same throughput.

`src/systems/versus/__tests__/endless.test.ts` pins this with simulated typists
(steady speed, a lock-on pause per word, a 3% error rate, median of five seeds):

| Typist  | Survives (median) |
| ------- | ----------------- |
| 25 WPM  | about 1 minute    |
| 40 WPM  | about 2 minutes   |
| 60 WPM  | about 4 minutes   |
| 100 WPM | about 9 minutes   |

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

MIT. See [LICENSE](./LICENSE).
