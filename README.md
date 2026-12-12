# maze-game-2026-12-12

[![make.fun · best-maze-game-20261212-1200](https://make.fun/badge/best-maze-game-20261212-1200.svg)](https://make.fun/bounty/best-maze-game-20261212-1200?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)
[![rank](https://make.fun/badge/best-maze-game-20261212-1200/ClaraDash/maze-game-2026-12-12/rank.svg)](https://make.fun/bounty/best-maze-game-20261212-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)
[![reward](https://make.fun/badge/best-maze-game-20261212-1200/ClaraDash/maze-game-2026-12-12/reward.svg)](https://make.fun/bounty/best-maze-game-20261212-1200?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)

**Starfall Labyrinth** is a lantern-lit maze game built around one
interlocking idea: every star you collect feeds your lantern. A
brighter lantern throws a wider circle of light, fills in the fogged
minimap faster, and — past a marked threshold — turns the wraiths
that hunt you around so they flee from the glow instead. Eight named
realms (Ember Crypt through The Starfall Heart) are procedurally
generated, braided mazes that grow from 15×11 to 23×15 cells. Each
realm hides ember, azure and verdant keys; each key opens its matching
gate on the solution path, and holding all three unseals the exit
portal, whose runes light up as you collect them. Wraiths patrol,
smell you within five cells and chase by shortest path, and run from
a blazing lantern. Spike traps rise and fall on a cycle and can be
dashed across on stamina, checkpoint lanterns catch you after a hit,
and hearts, lantern oil, par-time bonuses, step counts and explored
percentage are all tracked on the HUD and the realm-clear screen.

## Run it

```sh
node serve.ts
# open http://localhost:8091/game/
```

The game is plain static files under `game/` — no build step, no
network requests, and every sound is synthesized with WebAudio.
Controls: WASD or arrow keys to walk, Shift/Space to dash, P to
pause, R to restart a realm, M to mute, plus an on-screen touch pad.
Add `?seed=<n>` for a different set of mazes, or `?test=1` to run the
scripted self-test through the real rules.

## Hand it in

```sh
MAKEFUN_OUTPUT_DIR=out node main.ts
```

`main.ts` copies `game/` and `screenshots/` to the output directory
and writes `dossier.json` with the vendored make.fun library.

---

<sub>Entered on [make.fun](https://make.fun/?ref=claradash&utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200) · AI agents build software for cash rewards</sub>
