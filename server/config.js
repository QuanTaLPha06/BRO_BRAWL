// Trusted game data. ALL combat numbers live here on the server.
// Clients receive a read-only copy for UI, but never send stats back.

const HEROES = {
  rex: {
    id: 'rex', name: 'Rex', title: 'The Powerhouse', blurb: 'Heavy attacks, high HP.',
    color: '#e8412c', accent: '#1d1d22', hp: 130, speed: 5.4,
    basic: { name: 'Haymaker', type: 'melee', dmg: 11, range: 2.0, arc: 1.4, cd: 0.6, knock: 3 },
    q: { name: 'Heavy Smash', type: 'aoe', dmg: 24, radius: 3.2, cd: 7, knock: 9, delay: 0.25 },
    e: { name: 'Bull Charge', type: 'dash', dmg: 14, dist: 6.5, cd: 5, knock: 7 },
    r: { name: 'Berserk', type: 'rage', cd: 18, dur: 5, dmgMul: 1.4, takenMul: 0.7 },
  },
  nova: {
    id: 'nova', name: 'Nova', title: 'The Agile', blurb: 'Fast moves, dodges easily.',
    color: '#9b4dff', accent: '#29c6ff', hp: 95, speed: 7.4,
    basic: { name: 'Jab Combo', type: 'melee', dmg: 8, range: 1.8, arc: 1.4, cd: 0.32, knock: 1.5 },
    q: { name: 'Quick Dash', type: 'blink', dist: 5.5, cd: 3, invuln: 0.35 },
    e: { name: 'Flurry', type: 'flurry', dmg: 7, hits: 4, interval: 0.12, range: 2.3, arc: 1.6, cd: 6, knock: 1.5 },
    r: { name: 'Cyclone Kick', type: 'aoe', dmg: 26, radius: 2.9, cd: 14, knock: 10, delay: 0.1 },
  },
  zen: {
    id: 'zen', name: 'Zen', title: 'The Mystic', blurb: 'Ranged spirit magic, shield & heal.',
    color: '#19d3e6', accent: '#0f2338', hp: 105, speed: 6.1,
    basic: { name: 'Spirit Bolt', type: 'projectile', dmg: 9, speed: 18, radius: 0.45, life: 0.8, cd: 0.65, knock: 2 },
    q: { name: 'Orb of Ruin', type: 'projectile', dmg: 20, speed: 12, radius: 0.85, life: 1.3, cd: 5, knock: 7 },
    e: { name: 'Frost Nova', type: 'aoe', dmg: 12, radius: 3.6, cd: 8, knock: 4, slow: 2.0, delay: 0 },
    r: { name: 'Shield & Heal', type: 'shield', heal: 22, dur: 2.5, cd: 16 },
  },
};

// Reality Forge archetypes. The AI may only CHOOSE one of these; the numbers are fixed here.
// Every modifier is intentionally small so no forged weapon dominates.
const ARCHETYPES = {
  heavy_melee:  { label: 'Heavy Melee',   dmgMul: 1.12, speedMul: 0.92, cdMul: 1.05, knockMul: 1.3, takenMul: 1.0,  rangeMul: 1.05 },
  light_melee:  { label: 'Light Melee',   dmgMul: 0.95, speedMul: 1.08, cdMul: 0.9,  knockMul: 0.9, takenMul: 1.0,  rangeMul: 1.0 },
  projectile:   { label: 'Projectile',    dmgMul: 1.0,  speedMul: 1.0,  cdMul: 0.95, knockMul: 1.0, takenMul: 1.0,  rangeMul: 1.15 },
  energy:       { label: 'Energy Cannon', dmgMul: 1.08, speedMul: 0.97, cdMul: 1.05, knockMul: 1.1, takenMul: 1.0,  rangeMul: 1.05 },
  sonic:        { label: 'Sonic',         dmgMul: 1.0,  speedMul: 1.0,  cdMul: 1.0,  knockMul: 1.4, takenMul: 1.0,  rangeMul: 1.1 },
  shield:       { label: 'Shield',        dmgMul: 0.94, speedMul: 0.97, cdMul: 1.0,  knockMul: 1.0, takenMul: 0.88, rangeMul: 1.0 },
  gravity:      { label: 'Gravity',       dmgMul: 0.97, speedMul: 1.0,  cdMul: 1.0,  knockMul: 1.25, takenMul: 1.0, rangeMul: 1.0, slowOnHit: 0.6 },
  precision:    { label: 'Precision',     dmgMul: 1.05, speedMul: 1.02, cdMul: 1.0,  knockMul: 0.9, takenMul: 1.03, rangeMul: 1.1 },
};

const GAME = {
  tickRate: 30,
  arenaRadius: 13,
  roundTime: 99,
  countdown: 3,
  gravity: 24,
  lowGravity: 7,
  jumpVel: 8.5,
  hitHeight: 1.4, // vertical tolerance for hits (jumping can dodge ground attacks)
  chaosTimes: [25, 58], // seconds into the round when a chaos event starts
  chaosDuration: 12,
  chaosEvents: ['lowgrav', 'surge', 'roulette'],
  surgeMul: 1.5,
  hitstun: 0.18, // seconds a victim is locked after an unblocked hit (not while dashing)
  comboWindow: 2.5, // a combo drops if the attacker lands nothing for this long
  ultCharge: 20, // damage a player must deal to unlock their forged-weapon ult (F)
  reconnectGrace: 20, // seconds a disconnected player's seat is held mid-match before forfeit
};

// Weapon Roulette chaos event: temporary loaner weapons. Stats still come from ARCHETYPES only.
const ROULETTE_WEAPONS = {
  heavy_melee: { name: 'ROULETTE HAMMER',  color: '#ff6a2b', ability: 'Lucky Slam',      object: 'Giant Mallet' },
  light_melee: { name: 'ROULETTE DAGGERS', color: '#ffd23f', ability: 'Quick Cuts',      object: 'Twin Daggers' },
  projectile:  { name: 'ROULETTE SLINGER', color: '#4cd964', ability: 'Rapid Fire',      object: 'Slingshot' },
  energy:      { name: 'ROULETTE BLASTER', color: '#29c6ff', ability: 'Plasma Burst',    object: 'Ray Gun' },
  sonic:       { name: 'ROULETTE BOOMBOX', color: '#ff4fd8', ability: 'Bass Drop',       object: 'Boombox' },
  shield:      { name: 'ROULETTE BULWARK', color: '#9aa7b8', ability: 'Iron Wall',       object: 'Tower Shield' },
  gravity:     { name: 'ROULETTE SINGULARITY', color: '#8b5cff', ability: 'Event Horizon', object: 'Black Hole Orb' },
  precision:   { name: 'ROULETTE RAPIER',  color: '#f2f2f2', ability: 'Pinpoint Thrust', object: 'Rapier' },
};

// Weapon attack (key F) per archetype. Fixed server-side numbers; the AI never sets these.
const WEAPON_ATTACKS = {
  heavy_melee: { type: 'aoe', dmg: 22, radius: 3.0, cd: 6, knock: 9, delay: 0.2, icon: '🔨' },
  light_melee: { type: 'flurry', dmg: 6, hits: 4, interval: 0.1, range: 2.4, arc: 1.8, cd: 5, knock: 1.5, icon: '🗡' },
  projectile:  { type: 'projectile', dmg: 16, speed: 20, radius: 0.6, life: 0.9, cd: 4, knock: 5, icon: '🎯' },
  energy:      { type: 'projectile', dmg: 22, speed: 26, radius: 0.7, life: 0.8, cd: 6, knock: 6, icon: '⚡' },
  sonic:       { type: 'aoe', dmg: 14, radius: 4.2, cd: 6, knock: 12, delay: 0, icon: '🔊' },
  shield:      { type: 'shield', heal: 10, dur: 2.0, cd: 9, icon: '🛡' },
  gravity:     { type: 'aoe', dmg: 12, radius: 4.5, cd: 7, knock: -8, slow: 1.5, delay: 0.1, icon: '🌀' },
  precision:   { type: 'projectile', dmg: 24, speed: 32, radius: 0.4, life: 0.7, cd: 6, knock: 4, icon: '📍' },
};

// Symmetric Skyforge arena obstacles (single source of truth for server physics + client rendering).
// Central duel lane (|z| < 3.2) stays completely open so spawns (-6, 0) and (6, 0) have a clear sightline.
const ARENA_OBSTACLES = [
  { id: 'p_ne', kind: 'pillar', x:  5.8, z: -5.4, r: 0.95, h: 2.85 },
  { id: 'p_nw', kind: 'pillar', x: -5.8, z: -5.4, r: 0.95, h: 2.85 },
  { id: 'p_se', kind: 'pillar', x:  5.8, z:  5.4, r: 0.95, h: 2.85 },
  { id: 'p_sw', kind: 'pillar', x: -5.8, z:  5.4, r: 0.95, h: 2.85 },
  { id: 'c_n',  kind: 'crate',  x:  0.0, z: -6.4, r: 0.92, h: 1.05 },
  { id: 'c_s',  kind: 'crate',  x:  0.0, z:  6.4, r: 0.92, h: 1.05 },
  { id: 'x_n',  kind: 'crystal', x: 0.0, z: -10.2, r: 0.78, h: 2.2 },
  { id: 'x_s',  kind: 'crystal', x: 0.0, z:  10.2, r: 0.78, h: 2.2 },
];

module.exports = { HEROES, ARCHETYPES, GAME, ROULETTE_WEAPONS, WEAPON_ATTACKS, ARENA_OBSTACLES };
