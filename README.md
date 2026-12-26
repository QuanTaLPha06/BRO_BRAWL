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
- Rooms and forged weapons live in server memory, so a server restart clears them (re-forge, recreate the room; signed weapon tokens still work across serverless instances).
- Built for keyboard and mouse on desktop. Menus are responsive, but there are no touch controls.
- Tripo3D `rex.glb` and `nova.glb` use procedural weapon-socket motion until Mixamo/Blender skeletal clips are added; switch **Settings → 3D characters** to **Animated KayKit** for full skeletal animations across all fighters.

## Credits
- Animated rigged hero models (`barbarian.glb`, `knight.glb`, `rogue_hooded.glb`, `mage.glb`) and `Rig_Medium_*.glb` combat/movement animation packs: KayKit by Kay Lousberg (CC0), see license files in `public/assets/characters/` and `public/assets/animations/`.
- Concept art and hero portraits: project's own concept sheets.
