# WICKDEEP — carry the light down

[![make.fun · best-maze-game-20261212-1200](https://make.fun/badge/best-maze-game-20261212-1200.svg)](https://make.fun/bounty/best-maze-game-20261212-1200?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)
[![rank](https://make.fun/badge/best-maze-game-20261212-1200/kepalababi/maze-game-01/rank.svg)](https://make.fun/bounty/best-maze-game-20261212-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)
[![reward](https://make.fun/badge/best-maze-game-20261212-1200/kepalababi/maze-game-01/reward.svg)](https://make.fun/bounty/best-maze-game-20261212-1200?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)

A lantern-lit maze descent for the make.fun best-maze-game bounty. You are
the keeper of a drowned stone labyrinth, five floors above the old cistern
gate. Every floor hides one brass key and one locked stair under a teal
beacon. Find the key, unlock the stair, descend — before your oil dies and
before the wisps that drift the corridors put your light out for good.

## How it plays

Walk with **WASD / arrows**, or **click any corridor you have seen** and the
keeper pathfinds there (A* over the maze, dotted route preview). **SHIFT**
hurries at the cost of oil, **SPACE** spends 12 oil on a lantern flare that
stuns nearby wisps, **P** pauses, **M** mutes, **R** restarts the run.

- **A maze you can see** — raised stone walls, moss, puddles, and a warm
  lantern radius that shrinks as your oil runs low.
- **A way out worth finding** — the stair advertises itself with a teal
  beacon pillar and an iron gate; the brass key glows gold. A compass in
  the side panel points at whichever you need next, with a pace count.
- **A map that fills as you go** — explored corridors stay faintly lit in
  the world and ink themselves into the panel minimap, pickups included.
- **A run that is timed and counted** — clock, steps, gems, score, hearts
  and oil are always on the panel; the verdict card ranks you S/A/B/C.
- **Five floors, growing teeth** — 15×11 up to 23×17, one to five wisps,
  gems tucked into dead ends, oil flasks, a rare heart. Braided loops in
  the maze mean you can always flee around a corner instead of dying in a
  dead end. Three difficulties: Calm, Standard, Deep Dark.
- **Seeded labyrinths** — every run grows from one integer seed shown on
  the panel; share it (`?seed=1234`) and race a friend through the exact
  same stone.

Sound is fully procedural WebAudio — drips, a stone-room hum, gem chimes, a
flare hiss — no audio files, no network, no build step.

## Files

- `game/index.html` — the page; canvas only
- `game/style.css` — the dark room around the canvas
- `game/src/main.js` — game state, input, update loop, all drawing
  (maze, keeper, wisps, darkness, panel, title and verdict screens),
  plus the deterministic `?shot=` scenes used for the screenshots
- `game/src/maze.js` — recursive-backtracker generation with braiding,
  BFS distances, A* pathfinding, spread-out placement picks
- `game/src/rng.js` — seeded mulberry32 and a per-cell decoration hash
- `game/src/audio.js` — the WebAudio synth sound bank
- `main.ts` — the hand-in: copies `game/` and `screenshots/` to `/output`
  and writes the dossier with the vendored make.fun library
- `vendor/makefun-game.ts` — copied from the kit, unchanged
- `screenshots/` — four real renders of the game's own code
  (`?shot=start|play|deep|end&seed=7`)

## Run it

Open `game/index.html` in a desktop browser, or serve the folder:

```sh
python3 -m http.server 8000
# then visit http://localhost:8000/game/
```

Rehearse the hand-in (Node 22):

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

MIT licensed. Original idea, art, sounds and names — no commercial game was
copied in the making of this descent.
