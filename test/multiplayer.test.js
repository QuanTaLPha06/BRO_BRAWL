// End-to-end: two real Socket.IO clients play a match against the authoritative server.
// Run: npm test   (starts its own server on a random port)
const { test } = require('node:test');
const assert = require('node:assert');
const { io } = require('socket.io-client');

process.env.PORT = '0';
const { server } = require('../server/index.js');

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
    const { code } = await wait(a, 'joined');
    assert.match(code, /^[A-Z2-9]{4}$/);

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
    const onHit = (h) => { if (h.by === a.id) hits++; };
    b.on('hit', onHit);
    for (let i = 0; i < 20; i++) a.emit('ability', { key: 'basic' });
    await sleep(400);
    assert.strictEqual(hits, 1, 'spammed attacks are rate-limited by server cooldown');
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
    assert.strictEqual(result.winnerId, a.id);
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

    // disconnect mid-match -> remaining player wins by forfeit, room returns to lobby
    await go2P;
    const finP = wait(a, 'matchEnd'), l2P = wait(a, 'lobby', l => l.players.length === 1 && l.status === 'lobby');
    b.close();
    const fin = await finP;
    assert.strictEqual(fin.reason, 'forfeit');
    const l2 = await l2P;
    assert.strictEqual(l2.status, 'lobby');
  } finally {
    a.close(); b.close();
  }
});

test('practice room: AI swarm bot fights back', { timeout: 30000 }, async () => {
  const a = io(url(), { transports: ['websocket'] });
  try {
    const lp = wait(a, 'lobby', l => l.players.length === 2 && l.players[1].isBot);
    a.emit('practice', { name: 'Solo' });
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
    const hit = await wait(a, 'hit', h => h.to === a.id, 20000); // stand still, bot must come hit us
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

test.after(() => { server.close(); setTimeout(() => process.exit(0), 100); });
