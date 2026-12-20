// Authoritative room + match simulation. Clients only send intents (move vector, jump, ability key).
const crypto = require('crypto');
const { HEROES, ARCHETYPES, GAME, ROULETTE_WEAPONS, WEAPON_ATTACKS, ARENA_OBSTACLES } = require('./config');

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const DT = 1 / GAME.tickRate;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ABILITY_KEYS = ['basic', 'q', 'e', 'r', 'f'];

function makeCode(existing) {
  for (let i = 0; i < 1000; i++) {
    let c = '';
    for (let j = 0; j < 4; j++) c += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    if (!existing.has(c)) return c;
  }
  throw new Error('could not allocate room code');
}

function sanitizeName(n) {
  const s = String(n || '').replace(/[^\w \-]/g, '').trim().slice(0, 14);
  return s || 'Bro';
}

const newPlayerId = () => 'p' + crypto.randomBytes(6).toString('hex');
const newToken = () => crypto.randomBytes(18).toString('base64url');

function tokensEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

let rouletteSeq = 0;
function rouletteWeapon(archetype) {
  const r = ROULETTE_WEAPONS[archetype] || ROULETTE_WEAPONS.light_melee;
  return {
    id: `roulette-${archetype}-${++rouletteSeq}`, name: r.name, archetype, color: r.color, ability: r.ability,
    description: 'A loaner from the Weapon Roulette. Enjoy it while it lasts!',
    object: { name: r.object, confidence: 1, materials: [] }, source: 'roulette',
  };
}

class Player {
  // id is a stable, public player id (NOT the socket id) so a player can reconnect on a new socket.
  constructor(id, name, isBot = false) {
    this.id = id || newPlayerId();
    this.name = sanitizeName(name);
    this.isBot = isBot;
    this.token = isBot ? null : newToken(); // secret reconnect token, only ever sent to its owner
    this.connected = true;
    this.graceTimer = null;
    this.rouletteSaved = undefined; // original weapon while a roulette loaner is active
    this.hero = 'rex';
    this.ready = false;
    this.weapon = null; // trusted weapon object from forge registry
    this.wantsRematch = false;
    this.resetForMatch(0);
  }

  resetForMatch(slot) {
    const h = HEROES[this.hero];
    this.maxHp = h.hp;
    this.hp = h.hp;
    this.x = slot === 0 ? -6 : 6;
    this.z = 0;
    this.y = 0;
    this.vy = 0;
    this.kx = 0; this.kz = 0; // knockback velocity
    this.facing = slot === 0 ? 0 : Math.PI; // angle in XZ, 0 = +x
    this.input = { mx: 0, mz: 0, jump: false };
    this.cds = { basic: 0, q: 0, e: 0, r: 0, f: 0 };
    this.slowUntil = 0; this.shieldUntil = 0; this.rageUntil = 0; this.invulnUntil = 0;
    this.dash = null; // {vx, vz, until, dmg, hit}
    this.lockUntil = 0; // brief root during casts
    this.lastAbility = null; this.lastAbilityAt = -10;
    this.hitstunUntil = 0;
    this.combo = 0; this.lastComboAt = -10;
    this.stats = { damage: 0, hits: 0, skills: 0 };
    this.ult = 0; // forged-weapon ult charge (damage dealt since last use)
  }

  mods() {
    return (this.weapon && ARCHETYPES[this.weapon.archetype]) || { dmgMul: 1, speedMul: 1, cdMul: 1, knockMul: 1, takenMul: 1, rangeMul: 1 };
  }
}

class Room {
  constructor(code, io, { practice = false } = {}) {
    this.code = code;
    this.io = io;
    this.practice = practice;
    this.players = []; // max 2
    this.status = 'lobby'; // lobby | countdown | active | finished
    this.t = 0; // match clock (s)
    this.countdownLeft = 0;
    this.projectiles = [];
    this.pending = []; // delayed hits {at, fn}
    this.event = null; // {type, until}
    this.chaosIdx = 0;
    this.winnerId = null;
    this.result = null;
    this.firstHit = false;
    this.projId = 0;
    this.bot = null;
  }

  get channel() { return 'room:' + this.code; }

  emit(ev, data) { this.io.to(this.channel).emit(ev, data); }

  slotOf(p) { return this.players.indexOf(p); }

  opponentOf(p) { return this.players.find(o => o !== p) || null; }

  lobbyState() {
    return {
      code: this.code, practice: this.practice, status: this.status,
      players: this.players.map(p => ({
        id: p.id, name: p.name, hero: p.hero, ready: p.ready, isBot: p.isBot, connected: p.connected,
        weapon: p.weapon ? publicWeapon(p.weapon) : null, wantsRematch: p.wantsRematch,
      })),
    };
  }

  broadcastLobby() { this.emit('lobby', this.lobbyState()); }

  addPlayer(p) {
    if (this.players.length >= 2) return false;
    this.players.push(p);
    this.broadcastLobby();
    return true;
  }

  get(id) { return this.players.find(q => q.id === id) || null; }

  findByToken(token) { return this.players.find(q => !q.isBot && tokensEqual(q.token, token)) || null; }

  // Should a socket drop hold this player's seat (instead of removing them right away)?
  canHoldSeat(id) {
    const p = this.get(id);
    if (!p || (this.status !== 'countdown' && this.status !== 'active')) return false;
    const o = this.opponentOf(p);
    return !!o && (o.isBot || o.connected);
  }

  // Keep the seat for GAME.reconnectGrace seconds; onExpire runs if the player never comes back.
  disconnectPlayer(id, onExpire) {
    const p = this.get(id);
    if (!p) return;
    p.connected = false;
    p.input = { mx: 0, mz: 0, jump: false };
    clearTimeout(p.graceTimer);
    const grace = GAME.reconnectGrace;
    p.graceTimer = setTimeout(() => { p.graceTimer = null; if (!p.connected) onExpire(); }, grace * 1000);
    if (p.graceTimer.unref) p.graceTimer.unref();
    this.emit('opponentDisconnected', { name: p.name, grace });
    this.broadcastLobby();
  }

  reconnectPlayer(id) {
    const p = this.get(id);
    if (!p) return;
    p.connected = true;
    clearTimeout(p.graceTimer); p.graceTimer = null;
    this.emit('opponentReconnected', { name: p.name });
  }

  publicWeapons() {
    const out = {};
    for (const p of this.players) out[p.id] = p.weapon ? publicWeapon(p.weapon) : null;
    return out;
  }

  matchPlayers() {
    return this.players.map(p => ({ id: p.id, name: p.name, hero: p.hero, maxHp: p.maxHp, weapon: p.weapon ? publicWeapon(p.weapon) : null }));
  }

  removePlayer(id) {
    const p = this.players.find(q => q.id === id);
    if (!p) return;
    clearTimeout(p.graceTimer); p.graceTimer = null;
    if (p.rouletteSaved !== undefined) { p.weapon = p.rouletteSaved; p.rouletteSaved = undefined; }
    this.players = this.players.filter(q => q !== p);
    if (this.status === 'active' || this.status === 'countdown') {
      const other = this.players[0];
      this.finish(other ? other.id : null, 'forfeit');
    }
    // Room goes back to a clean lobby for whoever remains
    for (const q of this.players) { q.ready = q.isBot; q.wantsRematch = false; }
    if (this.players.length < 2) { this.status = 'lobby'; this.projectiles = []; this.pending = []; }
    this.emit('opponentLeft', { name: p.name });
    this.broadcastLobby();
  }

  setHero(id, hero) {
    const p = this.players.find(q => q.id === id);
    if (!p || this.status !== 'lobby' || !HEROES[hero]) return;
    p.hero = hero;
    this.broadcastLobby();
  }

  setWeapon(id, weapon) {
    const p = this.players.find(q => q.id === id);
    if (!p || this.status !== 'lobby') return;
    p.weapon = weapon; // already trusted (looked up server-side)
    this.broadcastLobby();
  }

  setReady(id, ready) {
    const p = this.players.find(q => q.id === id);
    if (!p || this.status !== 'lobby') return;
    p.ready = !!ready;
    this.broadcastLobby();
    if (this.players.length === 2 && this.players.every(q => q.ready)) this.startCountdown();
  }

  voteRematch(id) {
    const p = this.players.find(q => q.id === id);
    if (!p || this.status !== 'finished') return;
    p.wantsRematch = true;
    if (this.bot) this.bot.player.wantsRematch = true;
    this.broadcastLobby();
    if (this.players.length === 2 && this.players.every(q => q.wantsRematch)) this.startCountdown();
  }

  backToLobby(id) {
    const p = this.players.find(q => q.id === id);
    if (!p || this.status !== 'finished') return;
    this.status = 'lobby';
    for (const q of this.players) { q.ready = q.isBot; q.wantsRematch = false; }
    this.broadcastLobby();
  }

  startCountdown() {
    this.endRoulette(false);
    this.status = 'countdown';
    this.countdownLeft = GAME.countdown;
    this.t = 0;
    this.projectiles = [];
    this.pending = [];
    this.event = null;
    this.chaosIdx = 0;
    this.winnerId = null;
    this.result = null;
    this.firstHit = false;
    this.players.forEach((p, i) => { p.resetForMatch(i); p.wantsRematch = false; });
    if (this.bot) this.bot.reset();
    this.broadcastLobby();
    this.emit('matchStart', { players: this.matchPlayers(), countdown: GAME.countdown, roundTime: GAME.roundTime, resume: false });
  }

  // matchStart payload for a player reconnecting into a match already in progress
  resumePayload() {
    return {
      players: this.matchPlayers(), countdown: this.status === 'countdown' ? Math.max(0, this.countdownLeft) : 0,
      roundTime: GAME.roundTime, resume: true,
    };
  }

  // ---------- chaos events ----------
  startChaos(type) {
    this.endRoulette(true);
    this.event = { type, until: this.t + GAME.chaosDuration };
    this.emit('chaos', { type, duration: GAME.chaosDuration });
    if (type === 'roulette') {
      const keys = Object.keys(ARCHETYPES);
      for (const p of this.players) {
        p.rouletteSaved = p.weapon;
        p.weapon = rouletteWeapon(keys[Math.floor(Math.random() * keys.length)]);
      }
      this.emit('weapons', this.publicWeapons());
    }
  }

  endChaos() {
    this.event = null;
    this.emit('chaos', { type: null });
    this.endRoulette(true);
  }

  // Restore every player's own weapon. Safe to call any time; only emits if something changed.
  endRoulette(notify) {
    let changed = false;
    for (const p of this.players) {
      if (p.rouletteSaved !== undefined) { p.weapon = p.rouletteSaved; p.rouletteSaved = undefined; changed = true; }
    }
    if (changed && notify) this.emit('weapons', this.publicWeapons());
    return changed;
  }

  // ---------- intents from clients ----------
  handleInput(id, inp) {
    const p = this.players.find(q => q.id === id);
    if (!p || !inp || !p.connected) return;
    let mx = Number(inp.mx) || 0, mz = Number(inp.mz) || 0;
    const len = Math.hypot(mx, mz);
    if (len > 1) { mx /= len; mz /= len; }
    p.input.mx = mx; p.input.mz = mz;
    p.input.jump = !!inp.jump;
  }

  handleAbility(id, key) {
    const p = this.players.find(q => q.id === id);
    if (!p || this.status !== 'active' || !ABILITY_KEYS.includes(key)) return;
    if (p.hp <= 0 || p.cds[key] > 0 || this.t < p.lockUntil) return; // server-side cooldown validation
    let def = HEROES[p.hero][key];
    if (key === 'f') {
      if (!p.weapon || !WEAPON_ATTACKS[p.weapon.archetype]) return; // weapon attack needs an equipped weapon
      if (p.ult < GAME.ultCharge) return; // ult not charged yet
      p.ult = 0;
      def = { ...WEAPON_ATTACKS[p.weapon.archetype], name: p.weapon.ability || p.weapon.name };
    }
    const m = p.mods();
    p.cds[key] = def.cd * m.cdMul;
    if (key !== 'basic') { p.stats.skills++; }
    p.lastAbility = key; p.lastAbilityAt = this.t;
    this.castAbility(p, key, def, m);
  }

  // ---------- combat ----------
  castAbility(p, key, def, m) {
    const fx = { by: p.id, key, kind: def.type, name: def.name, x: p.x, z: p.z, facing: p.facing };
    switch (def.type) {
      case 'melee':
        this.meleeHit(p, def.range * m.rangeMul, def.arc, def.dmg, def.knock);
        break;
      case 'aoe':
        fx.radius = def.radius * m.rangeMul;
        p.lockUntil = this.t + (def.delay || 0);
        this.later(def.delay || 0, () => {
          const o = this.opponentOf(p);
          if (o && Math.hypot(o.x - p.x, o.z - p.z) <= def.radius * m.rangeMul && Math.abs(o.y - p.y) < GAME.hitHeight + 0.6) {
            this.damage(p, o, def.dmg, def.knock, { slow: def.slow });
          }
          this.emit('fx', { ...fx, phase: 'impact', x: p.x, z: p.z });
        });
        break;
      case 'dash': {
        const sp = def.dist / 0.3;
        p.dash = { vx: Math.cos(p.facing) * sp, vz: Math.sin(p.facing) * sp, until: this.t + 0.3, dmg: def.dmg, knock: def.knock, hit: false };
        break;
      }
      case 'blink': {
        // dash toward current move input if any, otherwise sideways relative to facing (dodge)
        let dx = p.input.mx, dz = p.input.mz;
        if (Math.hypot(dx, dz) < 0.1) { dx = Math.cos(p.facing + Math.PI / 2); dz = Math.sin(p.facing + Math.PI / 2); }
        const l = Math.hypot(dx, dz);
        const sp = def.dist / 0.18;
        p.dash = { vx: dx / l * sp, vz: dz / l * sp, until: this.t + 0.18, dmg: 0, hit: true };
        p.invulnUntil = this.t + def.invuln;
        break;
      }
      case 'flurry':
        for (let i = 0; i < def.hits; i++) {
          this.later(i * def.interval, () => this.meleeHit(p, def.range * m.rangeMul, def.arc, def.dmg, def.knock));
        }
        p.lockUntil = this.t + def.hits * def.interval * 0.6;
        break;
      case 'projectile':
        this.projectiles.push({
          id: ++this.projId, owner: p.id, key,
          x: p.x + Math.cos(p.facing) * 0.8, z: p.z + Math.sin(p.facing) * 0.8, y: p.y + 1.1,
          vx: Math.cos(p.facing) * def.speed, vz: Math.sin(p.facing) * def.speed,
          r: def.radius, dmg: def.dmg, knock: def.knock, until: this.t + def.life * m.rangeMul,
        });
        break;
      case 'rage':
        p.rageUntil = this.t + def.dur;
        break;
      case 'shield':
        p.shieldUntil = this.t + def.dur;
        p.hp = Math.min(p.maxHp, p.hp + def.heal);
        break;
    }
    this.emit('fx', fx);
  }

  later(delay, fn) { this.pending.push({ at: this.t + delay, fn }); }

  meleeHit(p, range, arc, dmg, knock) {
    const o = this.opponentOf(p);
    if (!o || p.hp <= 0) return;
    const dx = o.x - p.x, dz = o.z - p.z;
    const dist = Math.hypot(dx, dz);
    if (dist > range + 0.5 || Math.abs(o.y - p.y) > GAME.hitHeight) return;
    let da = Math.atan2(dz, dx) - p.facing;
    da = Math.atan2(Math.sin(da), Math.cos(da));
    if (Math.abs(da) > arc / 2 + 0.2) return;
    this.damage(p, o, dmg, knock);
  }

  damage(att, def, base, knock = 0, opts = {}) {
    if (this.status !== 'active' || def.hp <= 0) return;
    if (this.t < def.invulnUntil) { this.emit('fx', { kind: 'dodge', by: def.id, x: def.x, z: def.z }); return; }
    if (this.t < def.shieldUntil) { this.emit('fx', { kind: 'block', by: def.id, x: def.x, z: def.z }); return; }
    const am = att.mods(), dm = def.mods();
    let mul = am.dmgMul * dm.takenMul;
    if (this.t < att.rageUntil) mul *= HEROES.rex.r.dmgMul;
    if (this.t < def.rageUntil) mul *= HEROES.rex.r.takenMul;
    if (this.event && this.event.type === 'surge') mul *= GAME.surgeMul;
    const dmg = Math.max(1, Math.round(base * mul));
    def.hp = Math.max(0, def.hp - dmg);
    att.stats.damage += dmg; att.stats.hits++;
    if (att.weapon && att.lastAbility !== 'f') {
      const was = att.ult;
      att.ult = Math.min(GAME.ultCharge, att.ult + dmg);
      if (was < GAME.ultCharge && att.ult >= GAME.ultCharge) this.emit('ultReady', { id: att.id, name: att.weapon.name });
    }
    // combo: consecutive hits by the attacker; getting hit breaks your own combo
    att.combo = this.t - att.lastComboAt <= GAME.comboWindow ? att.combo + 1 : 1;
    att.lastComboAt = this.t;
    def.combo = 0;
    // hitstun: brief lock on the victim, unless they're mid-dash (dashes carry through)
    if (!(def.dash && this.t < def.dash.until)) {
      def.hitstunUntil = this.t + GAME.hitstun;
      def.lockUntil = Math.max(def.lockUntil, def.hitstunUntil);
    }
    const ang = Math.atan2(def.z - att.z, def.x - att.x);
    const k = knock * am.knockMul;
    def.kx += Math.cos(ang) * k; def.kz += Math.sin(ang) * k;
    const slow = (opts.slow || 0) + (am.slowOnHit || 0);
    if (slow) def.slowUntil = Math.max(def.slowUntil, this.t + slow);
    this.emit('hit', { by: att.id, to: def.id, dmg, hp: def.hp, x: def.x, z: def.z, first: !this.firstHit, combo: att.combo });
    this.firstHit = true;
    if (def.hp <= 0) this.finish(att.id, 'ko');
  }

  finish(winnerId, reason) {
    if (this.status === 'finished') return;
    this.status = 'finished';
    this.winnerId = winnerId;
    if (this.event) { this.event = null; this.emit('chaos', { type: null }); }
    this.endRoulette(true); // roulette loaners never leak past the match
    this.result = {
      winnerId, reason, time: Math.round(this.t),
      players: this.players.map(p => ({ id: p.id, name: p.name, hero: p.hero, hp: p.hp, maxHp: p.maxHp, ...p.stats })),
    };
    this.emit('matchEnd', this.result);
    this.broadcastLobby();
  }

  // ---------- simulation ----------
  tick() {
    if (this.status === 'countdown') {
      this.countdownLeft -= DT;
      if (this.countdownLeft <= 0) { this.status = 'active'; this.t = 0; this.emit('go', {}); this.broadcastLobby(); }
      this.sendState();
      return;
    }
    if (this.status !== 'active') return;
    this.t += DT;
    if (this.bot) this.bot.update(DT);

    // chaos events — chosen once on the server, broadcast to everyone
    if (this.event && this.t >= this.event.until) this.endChaos();
    if (this.chaosIdx < GAME.chaosTimes.length && this.t >= GAME.chaosTimes[this.chaosIdx]) {
      this.chaosIdx++;
      this.startChaos(GAME.chaosEvents[Math.floor(Math.random() * GAME.chaosEvents.length)]);
    }

    // delayed hits
    const due = this.pending.filter(e => e.at <= this.t);
    this.pending = this.pending.filter(e => e.at > this.t);
    for (const e of due) { if (this.status === 'active') e.fn(); }
    if (this.status !== 'active') return;

    const grav = this.event && this.event.type === 'lowgrav' ? GAME.lowGravity : GAME.gravity;
    for (const p of this.players) {
      for (const k of ABILITY_KEYS) p.cds[k] = Math.max(0, p.cds[k] - DT);
      const o = this.opponentOf(p);
      if (o) p.facing = Math.atan2(o.z - p.z, o.x - p.x); // lock-on facing, like a fighting game

      let vx = 0, vz = 0;
      if (p.dash && this.t < p.dash.until) {
        vx = p.dash.vx; vz = p.dash.vz;
        if (!p.dash.hit && o && Math.hypot(o.x - p.x, o.z - p.z) < 1.4 && Math.abs(o.y - p.y) < GAME.hitHeight) {
          p.dash.hit = true;
          this.damage(p, o, p.dash.dmg, p.dash.knock);
        }
      } else {
        p.dash = null;
        if (this.t >= p.lockUntil) {
          const sp = HEROES[p.hero].speed * p.mods().speedMul * (this.t < p.slowUntil ? 0.5 : 1);
          vx = p.input.mx * sp; vz = p.input.mz * sp;
        }
      }
      // jump (allow standing/jumping on top of low obstacles like energy crates!)
      let groundY = 0;
      const bodyR = 0.52;
      for (const ob of ARENA_OBSTACLES) {
        const od = Math.hypot(p.x - ob.x, p.z - ob.z);
        if (od < ob.r + bodyR * 0.65 && p.y >= ob.h - 0.32 && ob.h <= 1.35) {
          groundY = Math.max(groundY, ob.h);
        }
      }
      if (p.input.jump && p.y <= groundY + 0.02) p.vy = GAME.jumpVel * (grav === GAME.lowGravity ? 1.15 : 1);
      p.vy -= grav * DT;
      p.y = Math.max(groundY, p.y + p.vy * DT);
      if (p.y === groundY && p.vy < 0) p.vy = 0;

      p.x += (vx + p.kx) * DT;
      p.z += (vz + p.kz) * DT;
      const decay = Math.exp(-6 * DT);
      p.kx *= decay; p.kz *= decay;
      // resolve horizontal collisions against arena obstacles
      for (const ob of ARENA_OBSTACLES) {
        if (p.y >= ob.h - 0.18) continue; // jumping over or standing on top
        const dx = p.x - ob.x, dz = p.z - ob.z;
        const d = Math.hypot(dx, dz) || 0.001;
        const minD = ob.r + bodyR;
        if (d < minD) {
          p.x = ob.x + (dx / d) * minD;
          p.z = ob.z + (dz / d) * minD;
          if (p.dash) p.dash = null;
        }
      }
      // keep inside arena
      const d = Math.hypot(p.x, p.z), R = GAME.arenaRadius;
      if (d > R) { p.x *= R / d; p.z *= R / d; }
    }
    // simple body separation
    const [a, b] = this.players;
    if (a && b) {
      const dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz) || 0.001;
      if (d < 1.1) { const push = (1.1 - d) / 2; a.x -= dx / d * push; a.z -= dz / d * push; b.x += dx / d * push; b.z += dz / d * push; }
    }

    // projectiles (also collide with solid arena obstacles!)
    for (const pr of this.projectiles) {
      pr.x += pr.vx * DT; pr.z += pr.vz * DT;
      let blocked = false;
      for (const ob of ARENA_OBSTACLES) {
        if (pr.y <= ob.h + 0.25 && Math.hypot(pr.x - ob.x, pr.z - ob.z) < ob.r + pr.r * 0.6) {
          pr.dead = true;
          blocked = true;
          this.emit('fx', { by: pr.owner, key: pr.key, kind: 'block', x: pr.x, z: pr.z });
          break;
        }
      }
      if (blocked) continue;
      const owner = this.players.find(p => p.id === pr.owner);
      const target = owner && this.opponentOf(owner);
      if (target && Math.hypot(target.x - pr.x, target.z - pr.z) < pr.r + 0.5 && Math.abs(target.y + 1 - pr.y) < GAME.hitHeight) {
        pr.dead = true;
        this.damage(owner, target, pr.dmg, pr.knock);
        if (this.status !== 'active') break;
      }
      if (this.t > pr.until || Math.hypot(pr.x, pr.z) > GAME.arenaRadius + 4) pr.dead = true;
    }
    this.projectiles = this.projectiles.filter(p => !p.dead);

    if (this.status === 'active' && this.t >= GAME.roundTime) {
      const [p1, p2] = this.players;
      const r1 = p1.hp / p1.maxHp, r2 = p2 ? p2.hp / p2.maxHp : 0;
      this.finish(r1 === r2 ? null : (r1 > r2 ? p1.id : p2.id), 'time');
    }
    this.sendState();
  }

  sendState() {
    const r = n => Math.round(n * 100) / 100;
    this.emit('state', {
      s: this.status,
      t: r(this.t),
      cd: r(this.countdownLeft),
      ev: this.event ? { type: this.event.type, left: r(this.event.until - this.t) } : null,
      p: this.players.map(p => ({
        id: p.id, x: r(p.x), y: r(p.y), z: r(p.z), f: r(p.facing), hp: p.hp, mhp: p.maxHp,
        cd: { basic: r(p.cds.basic), q: r(p.cds.q), e: r(p.cds.e), r: r(p.cds.r), f: r(p.cds.f) },
        uc: p.ult,
        sh: this.t < p.shieldUntil, rg: this.t < p.rageUntil, sl: this.t < p.slowUntil, iv: this.t < p.invulnUntil,
        mv: Math.hypot(p.input.mx, p.input.mz) > 0.1 || !!p.dash,
        la: p.lastAbility, lat: r(this.t - p.lastAbilityAt),
        dc: !p.connected, hs: this.t < p.hitstunUntil,
      })),
      pr: this.projectiles.map(p => ({ id: p.id, k: p.key, o: p.owner, x: r(p.x), y: r(p.y), z: r(p.z), r: p.r })),
    });
  }
}

function publicWeapon(w) {
  return { id: w.id, name: w.name, archetype: w.archetype, archetypeLabel: ARCHETYPES[w.archetype].label, color: w.color, object: (w.object && w.object.name) || w.object || null, ability: w.ability, source: w.source };
}

module.exports = { Room, Player, makeCode, sanitizeName, publicWeapon, rouletteWeapon, DT };
