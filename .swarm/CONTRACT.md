# Swarm round 2 — locked interface contract

File ownership (do NOT edit files you don't own):
| Owner | Files |
|---|---|
| Server agent | server/game.js, server/config.js, server/bot.js, server/index.js, test/multiplayer.test.js |
| Render agent | public/js/render.js (+ new public/js/render-*.js helpers if needed) |
| Client agent | public/js/main.js, public/index.html, public/style.css, public/js/forge.js |
| Antigravity (external, NEVER touch) | server/forge.js, public/js/forge-ui.js, public/forge.css, public/js/audio.js |

## Socket protocol additions (server -> client)
- `joined` payload gains `token: string` (reconnect token, opaque). Payload: `{ code, you, practice, token }`.
- `lobby.players[i]` gains `connected: boolean`.
- `state.p[i]` gains `dc: boolean` (player temporarily disconnected) and `hs: boolean` (in hitstun).
- `hit` payload gains `combo: number` (consecutive hits by attacker without being hit back, starting at 1).
- `chaos` payload: `{ type: 'lowgrav' | 'surge' | 'roulette' | null, duration? }`. New type `roulette` = Weapon Roulette.
- NEW `weapons` event: `{ [playerId]: publicWeapon | null }` — emitted whenever any player's active weapon changes (roulette start/end). publicWeapon shape = existing `publicWeapon()` in game.js: `{ id, name, archetype, archetypeLabel, color, object, ability, source }`.
- NEW `opponentDisconnected` `{ name, grace }` (seconds until forfeit) and `opponentReconnected` `{ name }`.
- `matchStart` payload gains `resume: boolean` (true when sent to a reconnecting player mid-match; countdown may be 0).

## Client -> server additions
- `rejoin` `{ code, token, name }` — reattach to an existing seat within the grace window (20 s). On success the server re-emits `joined`, `lobby`, and if a match is in progress `matchStart` (resume:true) + `weapons`. On failure emits `errorMsg` 'Could not rejoin…'.

## Render module exports (public/js/render.js) — client agent calls these
Existing (keep signatures): `initRenderer(canvas)`, `renderFrame()`, `setFighters(list, youId)`, `applyState(st)`, `onFx(fx)`, `onHit(h)`, `setLowGravity(on)`, `clearFighters()`.
New:
- `setWeapon(playerId, weapon|null)` — rebuild that fighter's held weapon mesh.
- `setChaos(type|null)` — environment reaction (e.g. roulette sparkle, surge red tint, lowgrav floating debris).
- `setLocalInput(mx, mz, speed)` — client-side prediction for the local player (`youId` from setFighters); speed in world units/s already including weapon/slow mods; render smoothly reconciles to server state.
- `setQuality('high' | 'low')` — high = bloom/post + shadows 2048; low = no post, shadows 1024, pixelRatio 1.
- `getFps()` — rolling average FPS number.
