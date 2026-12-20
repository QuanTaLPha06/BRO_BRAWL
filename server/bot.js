// AI Swarm opponent: an orchestrator hands control between three sub-agents.
//   Strategy agent - positioning (close the gap / kite / circle)
//   Combat agent   - picks the best attack that is in range and off cooldown
//   Defense agent  - evades, shields, or retreats when hurt or threatened
// The bot plays through the SAME validated intent API as humans (handleInput/handleAbility).
const { HEROES } = require('./config');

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
    const incoming = room.projectiles.some(p => p.owner === foe.id && Math.hypot(p.x - me.x, p.z - me.z) < 4);

    // ---- Orchestrator: decide which agent owns this moment ----
    if ((hpPct < 0.35 && (foeJustAttacked || incoming) ) || (incoming && dist > 3) || (foeJustAttacked && dist < 2.6 && Math.random() < 0.5)) {
      this.handoff('defense', hpPct < 0.35 ? 'low health' : 'threat detected');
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
      // sidestep / retreat
      mx = -ux * 0.6 + -uz * this.strafeDir * 0.8;
      mz = -uz * 0.6 + ux * this.strafeDir * 0.8;
      jump = incoming && Math.random() < 0.4;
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
