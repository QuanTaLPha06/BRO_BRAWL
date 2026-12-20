// AI Swarm opponent: an orchestrator hands control between three sub-agents.
//   Strategy agent - positioning (close the gap / kite / circle)
//   Combat agent   - picks the best attack that is in range and off cooldown
//   Defense agent  - evades, shields, or retreats when hurt or threatened
// The bot plays through the SAME validated intent API as humans (handleInput/handleAbility).
const { HEROES, GAME, ARENA_OBSTACLES } = require('./config');

class SwarmBot {
  constructor(room, player) {
    this.room = room;
    this.player = player;
    this.reset();
  }

  reset() {
    this.agent = 'strategy';
    this.think = 0; // seconds until next decision
    this.strafeDir = Math.random() < 0.5 ? 1 : -1;
    this.lastHandoff = '';
  }

  handoff(agent, reason) {
    if (agent === this.agent) return;
    this.agent = agent;
    const msg = `${agent} agent`;
    if (msg !== this.lastHandoff) {
      this.lastHandoff = msg;
      this.room.emit('swarm', { agent, reason });
    }
  }

  update(dt) {
    const me = this.player, room = this.room;
    const foe = room.opponentOf(me);
    if (!foe || me.hp <= 0) return;
    this.think -= dt;
    if (this.think > 0) return;
    this.think = 0.12 + Math.random() * 0.1; // human-ish reaction time

    const hero = HEROES[me.hero];
    const dx = foe.x - me.x, dz = foe.z - me.z;
    const dist = Math.hypot(dx, dz) || 0.001;
    const ux = dx / dist, uz = dz / dist;
    const hpPct = me.hp / me.maxHp;
    const ranged = hero.basic.type === 'projectile';
    const foeJustAttacked = foe.lastAbility && room.t - foe.lastAbilityAt < 0.25;
    const lowGrav = !!(room.event && room.event.type === 'lowgrav');

    // Opponent dropped connection: don't farm a defenceless player, just idle around the centre.
    if (foe.connected === false) {
      this.handoff('strategy', 'opponent disconnected');
      const r = Math.hypot(me.x, me.z) || 1;
      room.handleInput(me.id, { mx: -uz * this.strafeDir * 0.3 - (r > 6 ? me.x / r : 0), mz: ux * this.strafeDir * 0.3 - (r > 6 ? me.z / r : 0), jump: false });
      return;
    }

    // Threat assessment: nearest foe projectile that is actually heading our way.
    let threat = null, threatD = Infinity;
    for (const p of room.projectiles) {
      if (p.owner !== foe.id) continue;
      const rx = me.x - p.x, rz = me.z - p.z, d = Math.hypot(rx, rz);
      if (d > 5.5 || rx * p.vx + rz * p.vz <= 0) continue; // too far or moving away
      if (d < threatD) { threat = { p, rx, rz }; threatD = d; }
    }
    const incoming = !!threat;
    // Foe's ultimate just went off close by (Cyclone Kick, Berserk, ...)
    const ultNearby = foe.lastAbility === 'r' && room.t - foe.lastAbilityAt < 0.45 && dist < 5;

    // ---- Orchestrator: decide which agent owns this moment ----
    if (ultNearby || (hpPct < 0.35 && (foeJustAttacked || incoming)) || (incoming && dist > 3) || (foeJustAttacked && dist < 2.6 && Math.random() < 0.5)) {
      this.handoff('defense', ultNearby ? 'ultimate incoming' : hpPct < 0.35 ? 'low health' : 'threat detected');
    } else if (this.inRangeOfSomething(me, hero, dist)) {
      this.handoff('combat', 'target in range');
    } else {
      this.handoff('strategy', 'repositioning');
    }

    // ---- Sub-agents ----
    let mx = 0, mz = 0, jump = false;
    if (this.agent === 'defense') {
      if (me.cds.r === 0 && hero.r.type === 'shield') room.handleAbility(me.id, 'r');
      else if (me.cds.q === 0 && hero.q.type === 'blink') { me.input.mx = -uz * this.strafeDir; me.input.mz = ux * this.strafeDir; room.handleAbility(me.id, 'q'); }
      else if (me.cds.r === 0 && hero.r.type === 'rage' && dist < 3) room.handleAbility(me.id, 'r');
      if (threat) {
        // sidestep perpendicular to the projectile's flight path, away from its line
        const vl = Math.hypot(threat.p.vx, threat.p.vz) || 1;
        let px = -threat.p.vz / vl, pz = threat.p.vx / vl;
        if (px * threat.rx + pz * threat.rz < 0) { px = -px; pz = -pz; }
        mx = px; mz = pz;
        jump = Math.random() < (lowGrav ? 0.5 : 0.3);
      } else {
        // sidestep / retreat (harder back-off when an ultimate is landing)
        const back = ultNearby ? 1 : 0.6;
        mx = -ux * back + -uz * this.strafeDir * 0.8;
        mz = -uz * back + ux * this.strafeDir * 0.8;
        jump = ultNearby && Math.random() < 0.5;
      }
      if (Math.random() < 0.1) this.strafeDir *= -1;
    } else if (this.agent === 'combat') {
      this.useBestAttack(me, hero, dist);
      // keep spacing while fighting
      const ideal = ranged ? 7 : 1.5;
      const push = dist > ideal ? 1 : (dist < ideal - 1 ? -1 : 0);
      mx = ux * push * 0.8 + -uz * this.strafeDir * 0.4;
      mz = uz * push * 0.8 + ux * this.strafeDir * 0.4;
    } else {
      // strategy: melee heroes close in, Zen kites at range
      const ideal = ranged ? 7.5 : 1.4;
      const dir = dist > ideal ? 1 : -1;
      mx = ux * dir + -uz * this.strafeDir * 0.35;
      mz = uz * dir + ux * this.strafeDir * 0.35;
      if (!ranged && dist > 6 && me.cds.e === 0 && hero.e.type === 'dash' && dist < 7) room.handleAbility(me.id, 'e');
      // stay off the arena edge
      const r = Math.hypot(me.x, me.z);
      if (r > 10) { mx -= me.x / r; mz -= me.z / r; }
    }
    // low gravity: floaty jumps are great for dodging, so hop around a lot more
    if (lowGrav && !jump && this.agent !== 'combat' && Math.random() < 0.3) jump = true;
    // steer smoothly around arena obstacles so the bot doesn't walk into cover
    for (const ob of ARENA_OBSTACLES) {
      const ox = me.x - ob.x, oz = me.z - ob.z;
      const od = Math.hypot(ox, oz) || 0.001;
      const avoid = ob.r + 1.45;
      if (od < avoid) {
        const push = (avoid - od) / avoid * 1.6;
        mx += (ox / od) * push;
        mz += (oz / od) * push;
      }
    }
    // keep away from the arena edge in every mode
    const er = Math.hypot(me.x, me.z);
    if (er > GAME.arenaRadius - 1.5) { mx -= me.x / er * 0.8; mz -= me.z / er * 0.8; }
    room.handleInput(me.id, { mx, mz, jump });
  }

  inRangeOfSomething(me, hero, dist) {
    if (hero.basic.type === 'projectile') return dist < 11;
    return dist < hero.basic.range + 0.6 || (hero.q.type === 'aoe' && dist < hero.q.radius);
  }

  useBestAttack(me, hero, dist) {
    const room = this.room;
    const tryKey = (k) => { if (me.cds[k] === 0) { room.handleAbility(me.id, k); return true; } return false; };
    const fits = (a) => {
      if (!a) return false;
      if (a.type === 'aoe') return dist < a.radius - 0.2;
      if (a.type === 'melee' || a.type === 'flurry') return dist < a.range + 0.3;
      if (a.type === 'projectile') return dist < a.speed * a.life;
      if (a.type === 'dash') return dist > 2 && dist < a.dist;
      if (a.type === 'rage') return dist < 3;
      return false;
    };
    // ultimate > skills > basic, with a little randomness so it isn't perfect
    for (const k of ['r', 'q', 'e']) {
      if (Math.random() < 0.55 && fits(hero[k]) && tryKey(k)) return;
    }
    if (fits(hero.basic)) tryKey('basic');
  }
}

module.exports = { SwarmBot };
