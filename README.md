<p align="center">
  <img src="docs/hero.svg" alt="Inkfall: a shot knocks the crown off a hand-drawn tower" width="880">
</p>

# Inkfall

A free 2D browser game. Draw a tower in black ink, balance a crown on top, and knock down your opponent's crown before they knock down yours. Best of three rounds.

It runs on phone and desktop, needs no sign-up, and the physics is **deterministic**: the same drawing and the same shots give the same result on every machine, which is what lets a server verify a match later.

> **Status:** solo mode is playable. Live multiplayer is being built next (see the [roadmap](#roadmap)).

## How to play

1. **Draw.** You have 20 seconds and a limited ink budget to sketch a tower. Your opponent can't see it.
2. **Crown.** Drop the crown anywhere that is not a red zone. Both towers are revealed and you watch the crowns fall and settle during a 3-2-1.
3. **Fire.** Drag back and release to shoot. The first crown to fall loses the round.

### Rules

- Best of 3 rounds. Each round gives more ink and more shots.
- Keep your crown above the **red line**. Below it for 2 seconds and you lose the round.
- **Red zones** are random boxes, the same for both players. A crown resting inside one for 2 seconds loses. Round 1 has one zone, round 2 two, round 3 three.
- You have 45 seconds to shoot. A crown that touches the ground loses at once.
- If both sides run out of shots and nothing is moving, the round is a tie and nobody scores. If both crowns fall together, the round is replayed.
- The next round starts automatically after 3 seconds.

## How it works

- **Physics:** [Rapier 2D](https://rapier.rs) compiled to WebAssembly in its deterministic build, stepped at a fixed 60 Hz.
- **Determinism:** no platform math in the simulation (own sine and cosine, rounded-box colliders built with square roots only), integer shot inputs (angle and power), and a hash of every body on every tick. A test runs the same fixtures in Node, Chromium and Firefox and requires the hashes to match bit for bit. Safari was checked by hand.
- **Inputs are only shots.** Because the simulation is deterministic, two clients can each simulate both towers from the drawings and the shot list, and a server can re-run the match to confirm the result.
- **Strokes:** your drawing is simplified and turned into rounded bars. Strokes that truly overlap are welded into one rigid body (separate overlapping bodies get shoved apart by the solver). Strokes that only rest on each other stay separate and can tip or fall.
- **Solo mode:** the opponent is one of 12 hand-built towers from a bank, one per difficulty tier per round. Nothing is stored from players.

## Roadmap

| Phase | What | State |
| --- | --- | --- |
| P0 | Monorepo, deterministic simulation, cross-browser determinism test | Done |
| P1 | Playable sandbox: draw, crown, shoot | Done |
| P2 | Home page, solo best-of-three, tower bank, flags, red zones | Done |
| Next | Smarter solo bot: simulate practice shots on a copy of your tower, then pick one, with handicaps per difficulty | Planned |
| P3 | Multiplayer server (Node, Fastify, WebSocket). P3a skeleton, P3b matchmaking (queue, invite codes) with the best-of-three match flow, P3c shot relay with input delay, P3d the referee (the server replays every round and its verdict wins), P3e reconnects and P3f the multiplayer screens (play online, invite links, rejoin after refresh, tested with two real browsers) are done; next: deploying the server and measuring real latency | In progress |
| P4 | Postgres for results and ratings only, Redis, rate limits, load tests | Planned |
| P5 | Polish and public launch | Planned |

Scale and accuracy numbers will only be published once they are measured by load tests.

## Run it

Needs a current Node (developed on v20.20.0).

```bash
npm install
npm run dev -w @inkfall/client      # http://localhost:5173
```

```bash
npm test                            # simulation and server tests (Vitest)
npm run dev:server                  # multiplayer server on :8080 (health at /health, WebSocket at /ws)
npm run typecheck                   # TypeScript, all packages
npm run e2e                         # cross-browser determinism (Playwright; install browsers first with: npx playwright install chromium firefox)
```

To try it on your phone over Wi-Fi, run `npm run dev -w @inkfall/client -- --host` and open the address it prints.

## Repository layout

```
packages/
  sim/      the deterministic simulation and shared rules (used by the client and the server)
  server/   the multiplayer server (Fastify + ws)
  client/   the browser game (Vite, TypeScript, hand-written canvas, no framework)
  e2e/      Playwright determinism test and Node reference
docs/       README artwork
```

## Deploy the front end (Vercel)

The front end is a static site, so no server is needed yet. `vercel.json` already holds the settings:

```bash
npm install
npm run build -w @inkfall/client    # output: packages/client/dist
```

Import the repository in Vercel with the project root as the repository root and framework preset "Other" or "Vite"; the install, build and output settings come from `vercel.json`.
