// Bro Brawl server: static client + Socket.IO rooms + authoritative 30 Hz simulation.
const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const { HEROES, ARCHETYPES, GAME, WEAPON_ATTACKS, ARENA_OBSTACLES } = require('./config');
const { Room, Player, makeCode, sanitizeName, DT } = require('./game');
const { SwarmBot } = require('./bot');
const { forgeRouter, getWeapon: getGeminiWeapon } = require('./forge');
const { claudeForge, getClaudeWeapon } = require('./forge-claude');
const getWeapon = (id) => getClaudeWeapon(id) || getGeminiWeapon(id);
const { signWeapon, verifyWeapon } = require('./weapon-sign');

// optional .env loader (no dependency); real deployments set env vars in the host dashboard
try { process.loadEnvFile && process.loadEnvFile(path.join(__dirname, '..', '.env')); } catch { /* no .env */ }

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '5mb' }));
app.use(express.static(path.join(__dirname, '..', 'public')));
app.use('/vendor/three', express.static(path.join(__dirname, '..', 'node_modules', 'three', 'build')));
app.use('/vendor/three-addons', express.static(path.join(__dirname, '..', 'node_modules', 'three', 'examples', 'jsm')));
app.get('/api/health', (_req, res) => res.json({ ok: true, rooms: rooms.size }));
app.get('/api/forge/status', (_req, res) => res.json({
  ai: !!(process.env.ANTHROPIC_API_KEY || process.env.GEMINI_API_KEY),
  provider: process.env.ANTHROPIC_API_KEY ? 'claude' : 'gemini',
  archetypes: Object.fromEntries(Object.entries(ARCHETYPES).map(([k, v]) => [k, v.label])),
  archetypeStats: ARCHETYPES,
}));
// attach a signed token to every forged weapon so any server instance can accept it on equip
app.use('/api/forge', (req, res, next) => {
  const json = res.json.bind(res);
  res.json = (body) => { if (body && body.weapon && body.weapon.id) body.weapon.token = signWeapon(body.weapon); return json(body); };
  next();
});
app.use(claudeForge(express)); // Claude first; falls through to Gemini on error
app.use(forgeRouter(express));

const server = http.createServer(app);
const io = new Server(server, { cors: { origin: false } });
const rooms = new Map();
const HERO_IDS = Object.keys(HEROES);

// Socket ids change on reconnect, so each socket maps to a stable player id (socket.data.pid).
function dropPlayer(room, pid) {
  room.removePlayer(pid);
  if (!room.players.some(p => !p.isBot)) rooms.delete(room.code);
}

// holdSeat: a dropped connection mid-match keeps the seat for GAME.reconnectGrace seconds.
function leave(socket, { holdSeat = false } = {}) {
  const code = socket.data.room, pid = socket.data.pid;
  socket.data.room = null;
  socket.data.pid = null;
  if (!code) return;
  socket.leave('room:' + code);
  const room = rooms.get(code);
  if (!room) return;
  if (holdSeat && room.canHoldSeat(pid)) {
    room.disconnectPlayer(pid, () => { if (rooms.get(code) === room) dropPlayer(room, pid); });
  } else {
    dropPlayer(room, pid);
  }
}

function sendJoined(socket, room, p) {
  socket.emit('joined', { code: room.code, you: p.id, practice: room.practice, token: p.token });
}

io.on('connection', (socket) => {
  socket.emit('config', { heroes: HEROES, archetypes: ARCHETYPES, game: GAME, weaponAttacks: WEAPON_ATTACKS, obstacles: ARENA_OBSTACLES });

  // throttle per-socket messages (simple flood guard)
  let budget = 120;
  const refill = setInterval(() => { budget = 120; }, 1000);
  const ok = () => budget-- > 0;

  function join(room, name) {
    leave(socket);
    const p = new Player(null, name);
    p.hero = HERO_IDS[room.players.length % HERO_IDS.length];
    if (!room.addPlayer(p)) return socket.emit('errorMsg', 'That room is full.');
    p.socketId = socket.id;
    socket.join(room.channel);
    socket.data.room = room.code;
    socket.data.pid = p.id;
    sendJoined(socket, room, p);
    room.broadcastLobby();
  }

  socket.on('createRoom', ({ name } = {}) => {
    if (!ok()) return;
    const room = new Room(makeCode(rooms), io);
    rooms.set(room.code, room);
    join(room, name);
  });

  socket.on('practice', ({ name } = {}) => {
    if (!ok()) return;
    const room = new Room(makeCode(rooms), io, { practice: true });
    rooms.set(room.code, room);
    join(room, name);
    const botP = new Player('bot-' + room.code, 'Swarm AI', true);
    botP.hero = HERO_IDS[Math.floor(Math.random() * HERO_IDS.length)];
    botP.ready = true;
    room.bot = new SwarmBot(room, botP);
    room.addPlayer(botP);
  });

  socket.on('joinRoom', ({ code, name } = {}) => {
    if (!ok()) return;
    const room = rooms.get(String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, ''));
    if (!room) return socket.emit('errorMsg', 'Room not found. Check the code.');
    if (room.practice) return socket.emit('errorMsg', 'That is a private practice room.');
    if (room.players.length >= 2) return socket.emit('errorMsg', 'That room is full.');
    join(room, name);
  });

  // reattach to a held seat (or take it over from a stale socket) using the secret token
  socket.on('rejoin', ({ code, token, name } = {}) => {
    if (!ok()) return;
    const room = rooms.get(String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, ''));
    const p = room && room.findByToken(String(token || ''));
    if (!p) return socket.emit('errorMsg', 'Could not rejoin that match - it may have ended.');
    if (socket.data.room === room.code && socket.data.pid === p.id) return; // already attached
    // detach a stale socket still holding this seat (e.g. the server hasn't noticed it died yet)
    const old = p.socketId && p.socketId !== socket.id && io.sockets.sockets.get(p.socketId);
    if (old) { old.leave(room.channel); old.data.room = null; old.data.pid = null; old.disconnect(true); }
    if (socket.data.room) leave(socket);
    p.socketId = socket.id;
    socket.join(room.channel);
    socket.data.room = room.code;
    socket.data.pid = p.id;
    if (name && p.name === 'Bro') p.name = sanitizeName(name);
    const wasDisconnected = !p.connected;
    if (wasDisconnected) room.reconnectPlayer(p.id);
    sendJoined(socket, room, p);
    room.broadcastLobby();
    if (room.status === 'countdown' || room.status === 'active') {
      socket.emit('matchStart', room.resumePayload());
      socket.emit('weapons', room.publicWeapons());
      if (room.event) socket.emit('chaos', { type: room.event.type, duration: Math.max(0, room.event.until - room.t) });
    }
  });

  const inRoom = (fn) => (data) => {
    if (!ok()) return;
    const room = rooms.get(socket.data.room);
    if (room && socket.data.pid) fn(room, socket.data.pid, data || {});
  };

  socket.on('pickHero', inRoom((room, pid, { hero }) => room.setHero(pid, hero)));
  socket.on('equipWeapon', inRoom((room, pid, { weaponId, token }) => {
    // trusted lookup: registry first, else a server-signed token (works across instances); stats come from config
    let w = weaponId ? getWeapon(weaponId) : null;
    if (!w && weaponId) { const t = verifyWeapon(token); if (t && t.id === weaponId) w = t; }
    room.setWeapon(pid, w);
  }));
  socket.on('ready', inRoom((room, pid, { ready }) => room.setReady(pid, ready)));
  socket.on('input', inRoom((room, pid, inp) => room.handleInput(pid, inp)));
  socket.on('ability', inRoom((room, pid, { key }) => room.handleAbility(pid, key)));
  socket.on('rematch', inRoom((room, pid) => room.voteRematch(pid)));
  socket.on('toLobby', inRoom((room, pid) => room.backToLobby(pid)));
  socket.on('leaveRoom', () => leave(socket));
  socket.on('disconnect', () => { clearInterval(refill); leave(socket, { holdSeat: true }); });
});

setInterval(() => {
  for (const room of rooms.values()) {
    try { room.tick(); } catch (e) { console.error('[tick]', room.code, e); }
  }
}, DT * 1000);

const PORT = process.env.PORT !== undefined ? Number(process.env.PORT) : 3000;
if (!process.env.VERCEL) server.listen(PORT, () => {
  console.log(`Bro Brawl running on http://localhost:${PORT}  (Reality Forge AI: ${process.env.GEMINI_API_KEY ? 'ON' : 'OFF - set GEMINI_API_KEY'})`);
});

module.exports = { server, rooms };
