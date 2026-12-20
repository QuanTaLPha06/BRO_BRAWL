import { initRenderer, renderFrame, setFighters, applyState, onFx, onHit, setLowGravity, clearFighters } from './render.js';
import { sfx, announce, unlockAudio } from './audio.js';

// announcer line -> caption on screen too
let captionTimer;
function say(event, data) {
  const line = announce(event, data);
  if (!line) return;
  const el = document.getElementById('caption');
  el.textContent = line; el.classList.add('on');
  clearTimeout(captionTimer); captionTimer = setTimeout(() => el.classList.remove('on'), 2200);
}
import { initForge, getArsenal, onArsenalChange } from './forge.js';

const $ = (id) => document.getElementById(id);
const socket = io({ transports: ['websocket', 'polling'] });
let CFG = null;
let you = null;
let lobby = null;
let match = null; // {players, startedAt}
let lastState = null;
const ICONS = { melee: '👊', aoe: '💥', dash: '🐂', blink: '💨', flurry: '🌪', projectile: '🔮', rage: '🔥', shield: '🛡' };

// ---------- screens ----------
function show(id) {
  for (const s of document.querySelectorAll('.screen')) s.classList.toggle('active', s.id === id);
  $('bg').classList.toggle('hidden', id === 'hud');
}
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), 2600); }
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- menu ----------
const nameInput = $('nameInput');
nameInput.value = localStorage.getItem('bb_name') || '';
const playerName = () => { const n = nameInput.value.trim() || 'Bro' + Math.floor(Math.random() * 900 + 100); localStorage.setItem('bb_name', n); nameInput.value = n; return n; };

$('btnCreate').onclick = () => { unlockAudio(); socket.emit('createRoom', { name: playerName() }); };
$('btnPractice').onclick = () => { unlockAudio(); socket.emit('practice', { name: playerName() }); };
$('btnJoin').onclick = () => {
  unlockAudio();
  const code = $('codeInput').value.trim().toUpperCase();
  if (code.length !== 4) { $('menuError').textContent = 'Room codes are 4 characters.'; return; }
  socket.emit('joinRoom', { code, name: playerName() });
};
$('codeInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('btnJoin').click(); });
$('btnHow').onclick = () => $('howModal').classList.add('on');
$('btnHowClose').onclick = () => $('howModal').classList.remove('on');
let forgeReturn = 'menu';
$('btnForge').onclick = () => { forgeReturn = 'menu'; show('forge'); };
$('btnLobbyForge').onclick = () => { forgeReturn = 'lobby'; show('forge'); };
$('btnForgeBack').onclick = () => show(forgeReturn);

// support invite links: ?room=ABCD
const urlRoom = new URLSearchParams(location.search).get('room');
if (urlRoom) $('codeInput').value = urlRoom.toUpperCase().slice(0, 4);

function heroCard(h, opts = {}) {
  const pct = (v, max) => Math.round(v / max * 100) + '%';
  return `<div class="hero-card ${opts.sel ? 'sel' : ''}" data-hero="${h.id}">
    <img src="/assets/${h.id}.png" alt="${h.name}" />
    <div class="info">
      <h3>${h.name}</h3><div class="title">${h.title}</div>
      <div class="muted">${h.blurb}</div>
      <div class="statbar">HP <i style="--v:${pct(h.hp, 130)}"></i></div>
      <div class="statbar">SPD <i style="--v:${pct(h.speed, 7.4)}"></i></div>
      <ul class="skills">
        <li><b>Q</b> ${h.q.name}</li><li><b>E</b> ${h.e.name}</li><li><b>R</b> ${h.r.name}</li>
      </ul>
    </div></div>`;
}

// ---------- socket ----------
socket.on('connect', () => { $('connStatus').textContent = 'Online'; $('connStatus').className = 'conn ok'; });
socket.on('disconnect', () => {
  $('connStatus').textContent = 'Disconnected - reconnecting…'; $('connStatus').className = 'conn bad';
  if (lobby) { lobby = null; match = null; clearFighters(); show('menu'); toast('Connection lost. Rejoin the room with its code.'); }
});
socket.on('config', (cfg) => {
  CFG = cfg;
  $('heroShowcase').innerHTML = Object.values(cfg.heroes).map(h => heroCard(h)).join('');
});
socket.on('errorMsg', (m) => { $('menuError').textContent = m; toast(m); });

socket.on('joined', ({ code, you: id, practice }) => {
  you = id;
  $('menuError').textContent = '';
  $('roomCode').textContent = code;
  history.replaceState(null, '', practice ? '/' : `/?room=${code}`);
  show('lobby');
  pushWeapon();
});

socket.on('lobby', (l) => {
  lobby = l;
  renderLobby();
  if (l.status === 'finished') renderRematchHint();
});

socket.on('opponentLeft', ({ name }) => {
  toast(`${name} left the room.`);
  if (match) { match = null; }
  if (lobby && lobby.status !== 'finished') { clearFighters(); show('lobby'); }
});

socket.on('matchStart', (m) => {
  match = { players: m.players, maxHp: Object.fromEntries(m.players.map(p => [p.id, p.maxHp])), critical: new Set(), lastCount: null };
  setFighters(m.players, you);
  setLowGravity(false);
  buildHud();
  show('hud');
  say('matchStart');
  $('eventBanner').classList.remove('on');
});

socket.on('go', () => { $('countdown').textContent = 'FIGHT!'; pop($('countdown')); sfx('go'); say('go'); setTimeout(() => { $('countdown').textContent = ''; }, 800); });

socket.on('state', (st) => {
  if (!match) return;
  lastState = st;
  applyState(st);
  updateHud(st);
});

socket.on('fx', (fx) => {
  if (!match) return;
  onFx(fx);
  if (fx.kind === 'aoe' && fx.phase === 'impact') sfx('heavy');
  else if (fx.kind === 'projectile') sfx('projectile');
  else if (fx.kind === 'melee' || fx.kind === 'flurry' || fx.kind === 'dash' || fx.kind === 'blink') sfx('whoosh');
  else if (fx.kind === 'rage' || fx.kind === 'shield') sfx('shield');
  if (fx.key === 'r' && !fx.phase) say('special');
});

socket.on('hit', (h) => {
  if (!match) return;
  onHit(h);
  sfx(h.dmg >= 18 ? 'heavy' : 'hit');
  if (h.first) say('firstHit');
  const max = match.maxHp[h.to] || 100;
  if (h.hp > 0 && h.hp / max < 0.2 && !match.critical.has(h.to)) { match.critical.add(h.to); say('lowHealth'); }
});

socket.on('chaos', ({ type, duration }) => {
  if (!match) return;
  const b = $('eventBanner');
  setLowGravity(type === 'lowgrav');
  if (!type) { b.classList.remove('on'); return; }
  b.textContent = type === 'lowgrav' ? '🌙 CHAOS: LOW GRAVITY' : '⚡ CHAOS: POWER SURGE (+50% DMG)';
  b.classList.add('on');
  say('chaos_' + type);
  sfx('shield');
});

socket.on('swarm', ({ agent, reason }) => {
  const el = $('swarmTag');
  el.textContent = `🤖 AI Swarm → ${agent.toUpperCase()} agent (${reason})`;
  el.classList.add('on');
  if (agent !== 'strategy') say('swarmHandoff', { agent: agent.toUpperCase() + ' AGENT' });
});

socket.on('matchEnd', (r) => {
  const won = r.winnerId === you;
  const draw = !r.winnerId;
  sfx('ko');
  if (r.reason === 'ko') say('ko');
  setTimeout(() => {
    say(draw ? 'draw' : won ? 'victory' : 'defeat');
    $('resultTitle').textContent = draw ? 'DRAW' : won ? 'VICTORY' : 'DEFEAT';
    $('resultTitle').className = won ? '' : 'lose';
    $('resultSub').textContent = r.reason === 'ko' ? `K.O. at ${r.time}s` : r.reason === 'time' ? 'Time up - decided on remaining health' : 'Opponent left the match';
    $('resultStats').innerHTML = `<tr><th>Bro</th><th>Hero</th><th>HP left</th><th>Damage</th><th>Hits</th><th>Skills</th></tr>` +
      r.players.map(p => `<tr><td>${esc(p.name)}${p.id === r.winnerId ? ' 👑' : ''}</td><td>${esc(CFG.heroes[p.hero].name)}</td><td>${p.hp}/${p.maxHp}</td><td>${p.damage}</td><td>${p.hits}</td><td>${p.skills}</td></tr>`).join('');
    $('btnRematch').disabled = r.reason === 'forfeit';
    renderRematchHint();
    show('results');
  }, 1800);
});

// ---------- lobby ----------
function renderLobby() {
  if (!lobby || !CFG) return;
  const me = lobby.players.find(p => p.id === you);
  for (let i = 0; i < 2; i++) {
    const p = lobby.players[i], el = $('slot' + i);
    if (!p) {
      el.className = 'slot empty';
      el.innerHTML = lobby.practice ? 'Summoning AI…' : `Waiting for a bro to join…<br/>Share code <b>&nbsp;${lobby.code}&nbsp;</b>`;
      continue;
    }
    const h = CFG.heroes[p.hero];
    el.className = 'slot' + (p.ready ? ' ready' : '');
    el.innerHTML = `<img src="/assets/${h.id}.png" alt="" /><div>
      <div class="muted">P${i + 1}${p.id === you ? ' · YOU' : ''}${p.isBot ? ' · AI SWARM' : ''}</div>
      <div class="nm">${esc(p.name)}</div>
      <div>${h.name} <span class="muted">${h.title}</span></div>
      ${p.weapon ? `<div class="wpn">🗡 ${esc(p.weapon.name)} <span class="muted">(${esc(p.weapon.archetypeLabel)})</span></div>` : ''}
      <span class="tag ${p.ready ? 'ready' : ''}">${p.ready ? 'READY' : 'NOT READY'}</span></div>`;
  }
  $('heroPicker').innerHTML = Object.values(CFG.heroes).map(h => heroCard(h, { sel: me && me.hero === h.id })).join('');
  for (const c of $('heroPicker').querySelectorAll('.hero-card')) c.onclick = () => { if (!me?.ready) socket.emit('pickHero', { hero: c.dataset.hero }); };
  const ready = !!(me && me.ready);
  $('btnReady').textContent = ready ? 'READY ✓ (cancel)' : 'READY';
  $('btnReady').classList.toggle('on', ready);
  $('lobbyHint').textContent = lobby.players.length < 2 ? 'The match starts when both players are ready.' : ready ? 'Waiting for your opponent…' : 'Press READY when you are set.';
  if (lobby.status === 'lobby' && document.querySelector('.screen.active')?.id === 'results') show('lobby');
}
$('btnReady').onclick = () => { const me = lobby?.players.find(p => p.id === you); socket.emit('ready', { ready: !(me && me.ready) }); };
$('btnLeave').onclick = () => { socket.emit('leaveRoom'); lobby = null; match = null; clearFighters(); history.replaceState(null, '', '/'); show('menu'); };
$('btnCopy').onclick = async () => {
  const link = `${location.origin}/?room=${lobby?.code}`;
  try { await navigator.clipboard.writeText(link); toast('Invite link copied!'); } catch { toast(`Code: ${lobby?.code}`); }
};

function refreshWeaponSelect() {
  const sel = $('weaponSelect'), cur = localStorage.getItem('bb_equipped') || '';
  sel.innerHTML = '<option value="">Bare fists (default)</option>' + getArsenal().map(w => `<option value="${w.id}">${esc(w.name)} - ${esc(w.archetypeLabel || w.archetype)}${w.source === 'manual' ? ' (manual)' : ''}</option>`).join('');
  sel.value = getArsenal().some(w => w.id === cur) ? cur : '';
}
$('weaponSelect').onchange = () => { localStorage.setItem('bb_equipped', $('weaponSelect').value); pushWeapon(); };
function pushWeapon() { refreshWeaponSelect(); socket.emit('equipWeapon', { weaponId: $('weaponSelect').value || null }); }
onArsenalChange(() => { refreshWeaponSelect(); if (lobby) pushWeapon(); });

// ---------- results ----------
function renderRematchHint() {
  if (!lobby) return;
  const others = lobby.players.filter(p => p.id !== you);
  const me = lobby.players.find(p => p.id === you);
  $('rematchHint').textContent = me?.wantsRematch ? 'Waiting for opponent to accept the rematch…' : others.some(p => p.wantsRematch && !p.isBot) ? 'Your opponent wants a rematch!' : '';
}
$('btnRematch').onclick = () => socket.emit('rematch');
$('btnToLobby').onclick = () => { socket.emit('toLobby'); clearFighters(); match = null; show('lobby'); };
$('btnToMenu').onclick = () => $('btnLeave').click();

// ---------- HUD ----------
function buildHud() {
  match.players.forEach((p, i) => {
    $('hudP' + i).innerHTML = `<img class="pf" src="/assets/${p.hero}.png" alt="" /><div class="col">
      <div class="nm">${i === 0 ? 'P1' : 'P2'}<small>${CFG.heroes[p.hero].name}</small>${esc(p.name)}${p.id === you ? ' (you)' : ''}</div>
      <div class="hpbar"><div class="lag"></div><div class="fill"></div><div class="num"></div></div>
      <div class="status">${p.weapon ? '🗡 ' + esc(p.weapon.name) : ''}</div></div>`;
  });
  const me = match.players.find(p => p.id === you);
  const h = CFG.heroes[me.hero];
  $('abilityBar').innerHTML = [['basic', 'J'], ['q', 'Q'], ['e', 'E'], ['r', 'R']].map(([k, key]) =>
    `<div class="ab" id="ab-${k}"><span class="key">${key}</span><span class="icon">${ICONS[h[k].type] || '✦'}</span>${h[k].name}<div class="cdv"></div><div class="cdt"></div></div>`).join('');
  $('swarmTag').classList.remove('on');
  $('timer').textContent = CFG.game.roundTime;
}

function pop(el) { el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop'); }

function updateHud(st) {
  st.p.forEach((p, i) => {
    const el = $('hudP' + i); if (!el) return;
    const pct = Math.max(0, p.hp / p.mhp * 100) + '%';
    el.querySelector('.fill').style.width = pct;
    el.querySelector('.lag').style.width = pct;
    el.querySelector('.num').textContent = `${p.hp} / ${p.mhp}`;
    const tags = [p.sh && '🛡 SHIELD', p.rg && '🔥 BERSERK', p.sl && '❄ SLOWED'].filter(Boolean).join('  ');
    const mp = match.players[i];
    el.querySelector('.status').textContent = tags || (mp.weapon ? '🗡 ' + mp.weapon.name : '');
  });
  if (st.s === 'countdown') {
    const n = Math.ceil(st.cd);
    if (n !== match.lastCount && n > 0) { match.lastCount = n; $('countdown').textContent = n; pop($('countdown')); sfx('countdown'); }
  }
  const left = Math.max(0, Math.ceil(CFG.game.roundTime - st.t));
  $('timer').textContent = st.s === 'countdown' ? CFG.game.roundTime : left;
  $('timer').classList.toggle('low', st.s === 'active' && left <= 10);
  const me = st.p.find(p => p.id === you);
  if (me) {
    const h = CFG.heroes[match.players.find(p => p.id === you).hero];
    for (const k of ['basic', 'q', 'e', 'r']) {
      const el = $('ab-' + k); if (!el) continue;
      const cd = me.cd[k];
      el.querySelector('.cdv').style.height = cd > 0 ? Math.min(100, cd / h[k].cd * 100) + '%' : '0';
      el.querySelector('.cdt').textContent = cd > 0.05 && k !== 'basic' ? Math.ceil(cd) : '';
      el.classList.toggle('ready', cd <= 0);
    }
  }
}

// ---------- input ----------
const keys = new Set();
const KEYMAP = { KeyW: 'up', ArrowUp: 'up', KeyS: 'down', ArrowDown: 'down', KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right', Space: 'jump' };
const ABILITY = { KeyJ: 'basic', KeyQ: 'q', KeyE: 'e', KeyR: 'r', KeyK: 'q', KeyL: 'e' };
const inMatch = () => match && document.querySelector('.screen.active')?.id === 'hud';

window.addEventListener('keydown', (e) => {
  if (!inMatch() || e.target.tagName === 'INPUT') return;
  if (KEYMAP[e.code]) { keys.add(KEYMAP[e.code]); e.preventDefault(); }
  if (ABILITY[e.code] && !e.repeat) { socket.emit('ability', { key: ABILITY[e.code] }); }
});
window.addEventListener('keyup', (e) => { if (KEYMAP[e.code]) keys.delete(KEYMAP[e.code]); });
window.addEventListener('blur', () => keys.clear());
$('game').addEventListener('mousedown', (e) => { if (inMatch() && e.button === 0) socket.emit('ability', { key: 'basic' }); });
$('hud').addEventListener('contextmenu', (e) => e.preventDefault());

let lastSent = '';
let lastSentAt = 0;
setInterval(() => {
  if (!inMatch()) return;
  // camera looks toward -z, so "up" on screen is -z
  const inp = {
    mx: (keys.has('right') ? 1 : 0) - (keys.has('left') ? 1 : 0),
    mz: (keys.has('down') ? 1 : 0) - (keys.has('up') ? 1 : 0),
    jump: keys.has('jump'),
  };
  const s = JSON.stringify(inp);
  if (s !== lastSent || performance.now() - lastSentAt > 250) { socket.emit('input', inp); lastSent = s; lastSentAt = performance.now(); }
}, 33);

// ---------- boot ----------
initRenderer($('game'));
initForge({ toast });
refreshWeaponSelect();
(function loop() { renderFrame(); requestAnimationFrame(loop); })();
