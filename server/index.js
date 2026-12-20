// Bro Brawl server: static client + Socket.IO rooms + authoritative 30 Hz simulation.
const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const { HEROES, ARCHETYPES, GAME } = require('./config');
const { Room, Player, makeCode, DT } = require('./game');
const { SwarmBot } = require('./bot');
const { forgeRouter, getWeapon } = require('./forge');

// optional .env loader (no dependency); real deployments set env vars in the host dashboard
try { process.loadEnvFile && process.loadEnvFile(path.join(__dirname, '..', '.env')); } catch { /* no .env */ }

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '5mb' }));
app.use(express.static(path.join(__dirname, '..', 'public')));
app.use('/vendor/three', express.static(path.join(__dirname, '..', 'node_modules', 'three', 'build')));
app.use('/vendor/three-addons', express.static(path.join(__dirname, '..', 'node_modules', 'three', 'examples', 'jsm')));
app.get('/api/health', (_req, res) => res.json({ ok: true, rooms: rooms.size }));
app.get('/api/forge/status', (_req, res) => res.json({ ai: !!process.env.GEMINI_API_KEY, archetypes: Object.fromEntries(Object.entries(ARCHETYPES).map(([k, v]) => [k, v.label])) }));
app.use(forgeRouter(express));

const server = http.createServer(app);
const io = new Server(server, { cors: { origin: false } });
const rooms = new Map();
const HERO_IDS = Object.keys(HEROES);

function leave(socket) {
  const code = socket.data.room;
  if (!code) return;
  const room = rooms.get(code);
  socket.leave('room:' + code);
  socket.data.room = null;
  if (!room) return;
  room.removePlayer(socket.id);
  if (!room.players.some(p => !p.isBot)) rooms.delete(code);
}

io.on('connection', (socket) => {
  socket.emit('config', { heroes: HEROES, archetypes: ARCHETYPES, game: GAME });

  // throttle per-socket messages (simple flood guard)
  let budget = 120;
  const refill = setInterval(() => { budget = 120; }, 1000);
  const ok = () => budget-- > 0;

  function join(room, name) {
    leave(socket);
    const p = new Player(socket.id, name);
    p.hero = HERO_IDS[room.players.length % HERO_IDS.length];
    if (!room.addPlayer(p)) return socket.emit('errorMsg', 'That room is full.');
    socket.join(room.channel);
    socket.data.room = room.code;
    socket.emit('joined', { code: room.code, you: socket.id, practice: room.practice });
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

  const inRoom = (fn) => (data) => {
    if (!ok()) return;
    const room = rooms.get(socket.data.room);
    if (room) fn(room, data || {});
  };

  socket.on('pickHero', inRoom((room, { hero }) => room.setHero(socket.id, hero)));
  socket.on('equipWeapon', inRoom((room, { weaponId }) => {
    // trusted lookup: the client sends only an id; stats come from the server registry
    room.setWeapon(socket.id, weaponId ? getWeapon(weaponId) : null);
  }));
  socket.on('ready', inRoom((room, { ready }) => room.setReady(socket.id, ready)));
  socket.on('input', inRoom((room, inp) => room.handleInput(socket.id, inp)));
  socket.on('ability', inRoom((room, { key }) => room.handleAbility(socket.id, key)));
  socket.on('rematch', inRoom((room) => room.voteRematch(socket.id)));
  socket.on('toLobby', inRoom((room) => room.backToLobby(socket.id)));
  socket.on('leaveRoom', () => leave(socket));
  socket.on('disconnect', () => { clearInterval(refill); leave(socket); });
});

setInterval(() => {
  for (const room of rooms.values()) {
    try { room.tick(); } catch (e) { console.error('[tick]', room.code, e); }
  }
}, DT * 1000);

const PORT = process.env.PORT !== undefined ? Number(process.env.PORT) : 3000;
server.listen(PORT, () => {
  console.log(`Bro Brawl running on http://localhost:${PORT}  (Reality Forge AI: ${process.env.GEMINI_API_KEY ? 'ON' : 'OFF - set GEMINI_API_KEY'})`);
});

module.exports = { server, rooms };
