# For the human

Things only a person can do, and design calls I made that you may want to
reverse. Play: https://yakitsu.sidkhuntia.in. Preview:
https://yakitsu-preview.siddhartha-khuntia.workers.dev

## Only you can do these

1. **Listen to the music.** I can measure loudness and check for clipping, but
   I cannot hear. Click anywhere on the menu for the menu theme, then play
   until Spirit Fever (a 20-word combo) for the full battle song. Tell me:
   keep it, change the mood, or swap in a licensed track.
2. **Play Endless three or four times on your own keyboard.** Tell me your
   usual WPM, how long you lasted, and whether the first 30 seconds feel
   slow. The curve is tuned on simulated typists, not people.
3. **Duel a friend on two machines over the internet.** I tested duels in two
   browser windows, locally and on the preview. Real cross-network latency
   has not had a human on it.
4. ~~**Approve a production deploy.**~~ Done on 2026-12-08 at
   https://yakitsu.sidkhuntia.in. To return to the build from before today,
   run `npx wrangler rollback 830c49bd-26fc-4443-aaf9-fc0a20ab6224`.
5. **Say whether to push the branch or open a PR.** `feat/versus-sabotage` is
   local only.

## Design calls I made (each is easy to reverse)

1. **Typos.** A wrong key no longer advances. The letter flashes red, the
   monster lunges, and you type the right letter to carry on. Backspace now
   drops your target. Before, a wrong letter was recorded and you had to
   backspace it out, so "PLSY" looked finished but the monster stayed.
   _Reverse:_ bring back the old record-and-backspace rule.
2. **Endless pacing, shaped like the Chrome dino run.** It surges from 28 WPM
   to a cruising pace of about 42 inside 30 seconds, then creeps up 6 WPM a
   minute with no ceiling. Monsters walk faster through the surge, and a level
   arrives every 20 seconds. The cost is that typists under 35 WPM last under
   a minute. _Reverse or tune:_ `ENDLESS_PACE` in
   `src/systems/tuning.ts`.
3. **Fullscreen on match start, on by default.** There is a toggle in
   Settings. Without fullscreen the game still fills the window.
4. **Menu attract loop.** The hero types a yokai's word and slashes it. Every
   third yokai shows a typo and a lunge, to teach the typo rule.
5. **Original music.** Both songs are written in code. There are no
   downloaded tracks, so there is no licence to track.

## Open questions

- Should Endless have a hard speed cap, as the dino does, or keep the slow
  creep forever? I kept the creep, so even fast typists fall eventually.
- Do you want a custom domain for the production deploy?
