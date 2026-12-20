// End-to-end: two real Socket.IO clients play a match against the authoritative server.
// Run: npm test   (starts its own server on a random port)
const { test } = require('node:test');
const assert = require('node:assert');
const { io } = require('socket.io-client');

process.env.PORT = '0';
const { GAME } = require('../server/config');
const { server } = require('../server/index.js');
const DEFAULT_GRACE = GAME.reconnectGrace;
const DEFAULT_CHAOS = { times: GAME.chaosTimes, events: GAME.chaosEvents };

const url = () => `http://localhost:${server.address().port}`;
const wait = (sock, ev, pred = () => true, ms = 8000) => new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error('timeout waiting for ' + ev)), ms);
  const h = (d) => { if (pred(d)) { clearTimeout(t); sock.off(ev, h); res(d); } };
  sock.on(ev, h);
});
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

test('two clients: create, join, fight, server-validated damage, KO, rematch', { timeout: 60000 }, async () => {
  await new Promise(r => server.listening ? r() : server.once('listening', r));
  const a = io(url(), { transports: ['websocket'] });
  const b = io(url(), { transports: ['websocket'] });
  try {
    a.emit('createRoom', { name: 'Alice' });
    const { code, you: aId, token } = await wait(a, 'joined');
    assert.match(code, /^[A-Z2-9]{4}$/);
    assert.ok(typeof token === 'string' && token.length >= 16, 'reconnect token issued');
    assert.notStrictEqual(aId, a.id, 'player id is stable, not the socket id');

    b.emit('joinRoom', { code: 'zzzz', name: 'Bob' });
    assert.match(await wait(b, 'errorMsg'), /not found/i);

    const lobbyP = wait(a, 'lobby', l => l.players.length === 2);
    b.emit('joinRoom', { code: code.toLowerCase(), name: 'Bob' });
    await wait(b, 'joined');
    const lobby = await lobbyP;
    assert.deepStrictEqual(lobby.players.map(p => p.name), ['Alice', 'Bob']);

    // a third player cannot join
    const c = io(url(), { transports: ['websocket'] });
    c.emit('joinRoom', { code, name: 'Carl' });
    assert.match(await wait(c, 'errorMsg'), /full/i);
    c.close();

    a.emit('pickHero', { hero: 'rex' });
    b.emit('pickHero', { hero: 'nova' });
    // bogus equip: client cannot inject stats, unknown id -> no weapon
    b.emit('equipWeapon', { weaponId: 'fake', dmgMul: 99 });
    await sleep(100);
    const msP = wait(a, 'matchStart'), goP = wait(a, 'go');
    a.emit('ready', { ready: true });
    b.emit('ready', { ready: true });
    const ms = await msP;
    assert.strictEqual(ms.players[0].maxHp, 130);
    assert.strictEqual(ms.players[1].weapon, null);
    await goP;

    // both clients see the same authoritative state; move Alice toward Bob
    a.emit('input', { mx: 50, mz: 0 }); // over-length vector gets normalised
    const st1 = await wait(b, 'state', s => s.p[0].x > -3);
    assert.ok(st1.p[0].x <= 1, 'movement speed is server-limited');
    await wait(a, 'state', s => Math.abs(s.p[0].x - s.p[1].x) < 2);
    a.emit('input', { mx: 0, mz: 0 });

    // spam basic attacks: cooldown must cap how many land
    let hits = 0;
    const combos = [];
    const onHit = (h) => { if (h.by === aId) { hits++; combos.push(h.combo); } };
    b.on('hit', onHit);
    for (let i = 0; i < 20; i++) a.emit('ability', { key: 'basic' });
    await sleep(400);
    assert.strictEqual(hits, 1, 'spammed attacks are rate-limited by server cooldown');
    assert.deepStrictEqual(combos, [1], 'combo counter starts at 1');
    const st2 = await wait(b, 'state');
    assert.strictEqual(st2.p[1].hp, 95 - 11, 'damage computed by server');

    // fight to KO: keep Alice glued to Bob and attacking
    const end = wait(b, 'matchEnd', () => true, 40000);
    const loop = setInterval(() => {
      a.emit('input', { mx: 1, mz: 0 });
      for (const k of ['basic', 'q', 'e', 'r']) a.emit('ability', { key: k });
    }, 100);
    const result = await end;
    clearInterval(loop);
    b.off('hit', onHit);
    assert.ok(Math.max(...combos) >= 2, 'consecutive hits build a combo');
    assert.strictEqual(result.winnerId, aId);
    assert.strictEqual(result.reason, 'ko');

    // rematch requires both votes and resets HP
    a.emit('rematch');
    await sleep(200);
    const ms2P = wait(a, 'matchStart'), go2P = wait(a, 'go', () => true, 10000);
    b.emit('rematch');
    const ms2 = await ms2P;
    assert.strictEqual(ms2.players.length, 2);
    const st3 = await wait(a, 'state');
    assert.strictEqual(st3.p[1].hp, 95);

    // explicit leave mid-match -> remaining player wins by forfeit immediately, room returns to lobby
    await go2P;
    const finP = wait(a, 'matchEnd'), l2P = wait(a, 'lobby', l => l.players.length === 1 && l.status === 'lobby');
    b.emit('leaveRoom');
    const fin = await finP;
    assert.strictEqual(fin.reason, 'forfeit');
    assert.strictEqual(fin.winnerId, aId);
    const l2 = await l2P;
    assert.strictEqual(l2.status, 'lobby');
  } finally {
    a.close(); b.close();
  }
});

// helper: two connected clients in a fresh room, match running
async function startDuel() {
  const a = io(url(), { transports: ['websocket'] });
  const b = io(url(), { transports: ['websocket'] });
  a.emit('createRoom', { name: 'Alice' });
  const ja = await wait(a, 'joined');
  b.emit('joinRoom', { code: ja.code, name: 'Bob' });
  const jb = await wait(b, 'joined');
  const goP = wait(a, 'go');
  a.emit('ready', { ready: true });
  b.emit('ready', { ready: true });
  await goP;
  return { a, b, ja, jb };
}

test('reconnect: dropped player rejoins mid-match with token, seat + hp preserved', { timeout: 30000 }, async () => {
  GAME.reconnectGrace = DEFAULT_GRACE;
  const { a, b, ja, jb } = await startDuel();
  let b2;
  try {
    // land one hit on Bob so we can check hp survives the reconnect
    a.emit('input', { mx: 1, mz: 0 });
    await wait(a, 'state', s => Math.abs(s.p[0].x - s.p[1].x) < 2);
    a.emit('input', { mx: 0, mz: 0 });
    const hitP = wait(a, 'hit', h => h.to === jb.you);
    a.emit('ability', { key: 'basic' });
    await hitP;
    const before = (await wait(a, 'state')).p[1].hp;
    assert.ok(before < (await wait(a, 'state')).p[1].mhp);

    const dcP = wait(a, 'opponentDisconnected');
    b.close();
    const dc = await dcP;
    assert.strictEqual(dc.name, 'Bob');
    assert.strictEqual(dc.grace, DEFAULT_GRACE);
    const st = await wait(a, 'state', s => s.p[1].dc === true);
    assert.strictEqual(st.s, 'active', 'match keeps running during grace');
    const lob = await wait(a, 'lobby', () => true, 500).catch(() => null);
    if (lob) assert.strictEqual(lob.players[1].connected, false);

    // wrong token is rejected
    b2 = io(url(), { transports: ['websocket'] });
    b2.emit('rejoin', { code: ja.code, token: 'nope', name: 'Bob' });
    assert.match(await wait(b2, 'errorMsg'), /could not rejoin/i);

    const recP = wait(a, 'opponentReconnected');
    const joinedP = wait(b2, 'joined'), msP = wait(b2, 'matchStart'), wP = wait(b2, 'weapons');
    b2.emit('rejoin', { code: ja.code, token: jb.token, name: 'Bob' });
    const j2 = await joinedP;
    assert.strictEqual(j2.you, jb.you, 'same stable player id after rejoin');
    assert.strictEqual(j2.token, jb.token);
    const ms = await msP;
    assert.strictEqual(ms.resume, true);
    const w = await wP;
    assert.ok(jb.you in w && ja.you in w);
    assert.strictEqual((await recP).name, 'Bob');

    const st2 = await wait(b2, 'state', s => s.p[1].dc === false);
    assert.strictEqual(st2.s, 'active');
    assert.strictEqual(st2.p[1].hp, before, 'hp preserved across reconnect');
    // rejoined socket controls the same fighter
    const x0 = st2.p[1].x;
    b2.emit('input', { mx: 1, mz: 0 });
    await wait(b2, 'state', s => s.p[1].x > x0 + 0.5);
  } finally { a.close(); b.close(); if (b2) b2.close(); }
});

test('reconnect grace expiry forfeits the match to the connected player', { timeout: 20000 }, async () => {
  GAME.reconnectGrace = 0.5;
  const { a, b, ja, jb } = await startDuel();
  try {
    const dcP = wait(a, 'opponentDisconnected');
    const endP = wait(a, 'matchEnd');
    const leftP = wait(a, 'opponentLeft');
    b.close();
    assert.strictEqual((await dcP).grace, 0.5);
    const end = await endP;
    assert.strictEqual(end.reason, 'forfeit');
    assert.strictEqual(end.winnerId, ja.you);
    await leftP;
    // seat is gone: the old token can no longer rejoin
    const b2 = io(url(), { transports: ['websocket'] });
    b2.emit('rejoin', { code: ja.code, token: jb.token });
    assert.match(await wait(b2, 'errorMsg'), /could not rejoin/i);
    b2.close();
  } finally { GAME.reconnectGrace = DEFAULT_GRACE; a.close(); b.close(); }
});

test('weapon roulette chaos swaps both weapons and restores them', { timeout: 30000 }, async () => {
  const saved = { dur: GAME.chaosDuration };
  GAME.chaosTimes = [0.3];
  GAME.chaosEvents = ['roulette'];
  GAME.chaosDuration = 1.5;
  const { a, b, ja, jb } = await startDuel();
  try {
    const seen = [];
    a.on('weapons', w => seen.push(w));
    const chaos = await wait(a, 'chaos', c => c.type === 'roulette');
    assert.strictEqual(chaos.duration, 1.5);
    while (seen.length < 1) await sleep(20);
    const w1 = seen[0];
    for (const id of [ja.you, jb.you]) {
      assert.ok(w1[id], 'player got a roulette weapon');
      assert.strictEqual(w1[id].source, 'roulette');
      assert.match(w1[id].id, /^roulette-[a-z_]+-\d+$/);
      assert.ok(w1[id].archetypeLabel);
      assert.strictEqual(w1[id].dmgMul, undefined, 'stats are not leaked to clients');
    }
    const t0 = Date.now();
    while (seen.length < 2 && Date.now() - t0 < 5000) await sleep(20);
    const w2 = seen[1];
    assert.ok(w2, 'weapons restored at end of event');
    assert.strictEqual(w2[ja.you], null, 'original (no) weapon restored');
    assert.strictEqual(w2[jb.you], null);
  } finally {
    GAME.chaosTimes = DEFAULT_CHAOS.times; GAME.chaosEvents = DEFAULT_CHAOS.events; GAME.chaosDuration = saved.dur;
    a.close(); b.close();
  }
});

test('practice room: AI swarm bot fights back', { timeout: 30000 }, async () => {
  const a = io(url(), { transports: ['websocket'] });
  try {
    const lp = wait(a, 'lobby', l => l.players.length === 2 && l.players[1].isBot);
    const jP = wait(a, 'joined');
    a.emit('practice', { name: 'Solo' });
    const { you } = await jP;
    await lp;
    // equip a forged weapon by id; server looks up the trusted stats
    const fr = await fetch(url() + '/api/forge/manual', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ archetype: 'heavy_melee', name: 'Throne Breaker' }) });
    const { weapon } = await fr.json();
    const eq = wait(a, 'lobby', l => l.players[0].weapon && l.players[0].weapon.id === weapon.id);
    a.emit('equipWeapon', { weaponId: weapon.id });
    await eq;
    const msP = wait(a, 'matchStart');
    const goP = wait(a, 'go');
    a.emit('ready', { ready: true });
    const ms = await msP;
    assert.strictEqual(ms.players[0].weapon.name, 'THRONE BREAKER');
    await goP;
    const agents = new Set();
    a.on('swarm', s => agents.add(s.agent));
    const hit = await wait(a, 'hit', h => h.to === you, 20000); // stand still, bot must come hit us
    assert.ok(hit.dmg > 0);
    assert.ok(agents.size >= 1, 'swarm handoffs reported');
  } finally { a.close(); }
});

test('forge rejects bad input and manual forge is clearly labelled', async () => {
  const r1 = await fetch(url() + '/api/forge/manual', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ archetype: 'nuke' }) });
  assert.strictEqual(r1.status, 400);
  const r2 = await fetch(url() + '/api/forge/manual', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ archetype: 'sonic', name: 'Boom<script>' , dmgMul: 50 }) });
  const { weapon } = await r2.json();
  assert.strictEqual(weapon.source, 'manual');
  assert.ok(!/[<>]/.test(weapon.name));
  assert.strictEqual(weapon.dmgMul, undefined);
  const r3 = await fetch(url() + '/api/forge', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ image: 'data:text/plain;base64,aGVsbG8=' }) });
  assert.ok([400, 503].includes(r3.status));
});

test.after(async () => {
  if (server.closeAllConnections) server.closeAllConnections();
  await new Promise((resolve) => server.close(() => resolve()));
  const timer = setTimeout(() => process.exit(0), 50);
  timer.unref();
});
