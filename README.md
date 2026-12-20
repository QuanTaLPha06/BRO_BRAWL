# Bro Brawl — Fight. Team. Win.

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/QuanTaLPha06/BRO_BRAWL)

1v1 online 3D brawler: create a room, share the 4-letter code, pick a hero, fight.

- **3 heroes**: Rex (Powerhouse), Nova (Agile), Zen (Mystic), each with a basic attack + Q / E / R skills
- **Online multiplayer**: Socket.IO rooms with codes and invite links (`/?room=ABCD`), ready-up, countdown, 99s rounds, results, rematch, and a forfeit if someone disconnects
- **Authoritative server**: clients send only intents (move / jump / ability key). The server runs the 30 Hz simulation and owns HP, damage, cooldowns, hit detection and the winner.
- **Practice vs AI Swarm**: a server-side bot where an orchestrator hands control between Strategy, Combat and Defense agents (the HUD shows each handoff)
- **Chaos Events**: Low Gravity and Power Surge, chosen by the server so both players see the same event
- **Announcer**: browser SpeechSynthesis plus on-screen captions, with no API key
- **Weapon Roulette** chaos event, **reconnect within 20 s** mid-match (seat held, else forfeit), hitstun + combo counter
- **Settings** (mute, graphics quality, FPS), saved win/loss **profile**, client-side movement prediction
- **Reality Forge**: photo → Gemini vision → weapon (name, colour, 1 of 8 archetypes). The stats come from fixed, bounded archetype modifiers in `server/config.js` and never from the AI. A clearly labelled manual forge works without AI.

## Run locally
```bash
npm install
npm start            # http://localhost:3000
npm test             # 2-client end-to-end match, AI bot, forge validation
```
Open two browser windows (or one normal + one incognito) to play yourself.

## Controls
WASD / arrows move · Space jump · J / left-click basic · Q, E, R skills

## Environment
| Variable | Required | Notes |
|---|---|---|
| `GEMINI_API_KEY` | No | Turns on AI vision in Reality Forge. Server-side only. |
| `GEMINI_MODEL` | Recommended | Set to `gemini-3.1-flash-lite` (tested: ~2 s per photo). `gemini-2.5-flash` is retired for new keys. |
| `PORT` | No | Defaults to 3000 |

## Deploy (free)
Vercel serverless functions can't hold WebSocket connections, so deploy to a host that runs a long-lived Node server. **Render** free tier: New → Blueprint → select this repo (it uses `render.yaml`), then add `GEMINI_API_KEY` if you want AI forge. The free tier sleeps when idle, so the first load can take about 30 s. Railway or Fly.io also work.

## Layout
```
server/index.js   express + socket.io wiring, 30 Hz tick
server/game.js    Room / Player, authoritative simulation, combat, chaos events
server/bot.js     AI swarm (orchestrator + strategy/combat/defense agents)
server/forge.js   Reality Forge (Gemini vision + validation + manual fallback)
server/config.js  ALL hero + archetype numbers
public/js/        main.js (UI/net/input), render.js (Three.js), audio.js, forge.js
public/assets/    art cropped from the concept sheets
```

## Known limitations
- Rooms and forged weapons live in server memory, so a server restart clears them (re-forge, recreate the room).
- No reconnect-into-the-same-match: a disconnect mid-match counts as a forfeit.
- Fighters are procedural low-poly models styled after the concept art (the 2D art is used for portraits and menus).
- Built for keyboard and mouse on desktop. Menus are responsive, but there are no touch controls.

## Credits
- Hero models/animations available in `public/assets/characters` and `public/assets/animations`: KayKit by Kay Lousberg (CC0), see licence files there.
- Concept art and hero portraits: project's own concept sheets.
