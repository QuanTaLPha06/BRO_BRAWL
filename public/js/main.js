import * as R from './render.js';
import { sfx, announce, unlockAudio, setMuted } from './audio.js';
import { initForge, getArsenal, onArsenalChange } from './forge.js';

// announcer line -> caption on screen too
let captionTimer;
function say(event, data) {
  let line = null;
  try { line = announce(event, data); } catch { /* audio never breaks the game */ }
  if (!line) return;
  const el = document.getElementById('caption');
  el.textContent = line; el.classList.add('on');
  clearTimeout(captionTimer); captionTimer = setTimeout(() => el.classList.remove('on'), 2200);
}
// render exports are added concurrently by another module; never crash on a missing one
const safe = (fn, ...args) => { try { return typeof R[fn] === 'function' ? R[fn](...args) : undefined; } catch (e) { console.warn('render.' + fn, e); } };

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

// ---------- persisted settings / session / profile ----------
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : v; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};
const SESSION_KEY = 'bb_session';
const getSession = () => { try { return JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null'); } catch { return null; } };
const setSession = (v) => { try { sessionStorage.setItem(SESSION_KEY, JSON.stringify(v)); } catch { /* ignore */ } };
const clearSession = () => { try { sessionStorage.removeItem(SESSION_KEY); } catch { /* ignore */ } };

const nameInput = $('nameInput');
const getProfile = () => {
  const d = { wins: 0, losses: 0, draws: 0, matches: 0, bestCombo: 0, favouriteHero: '', heroCounts: {} };
  try { return { ...d, ...JSON.parse(store.get('bb_profile', '{}')) }; } catch { return d; }
};
function renderProfile() {
  const p = getProfile();
  const rate = p.matches ? Math.round(p.wins / p.matches * 100) + '%' : '-';
  const name = nameInput.value.trim() || store.get('bb_name', '') || 'Rookie';
  const fav = CFG?.heroes?.[p.favouriteHero]?.name || '-';
  $('profileCard').innerHTML = `<div class="pname">${esc(name)}</div>
    <div class="stat"><b>${p.wins}-${p.losses}</b><span>W / L</span></div>
    <div class="stat"><b>${rate}</b><span>Win rate</span></div>
    <div class="stat"><b>${p.bestCombo}</b><span>Best combo</span></div>
    <div class="stat"><b>${esc(fav)}</b><span>Main</span></div>`;
}
function recordMatch(r) {
  const p = getProfile();
  p.matches++;
  if (!r.winnerId) p.draws++; else if (r.winnerId === you) p.wins++; else p.losses++;
  p.bestCombo = Math.max(p.bestCombo, match?.bestCombo || 0);
  const mine = r.players.find(x => x.id === you);
  if (mine) {
    p.heroCounts[mine.hero] = (p.heroCounts[mine.hero] || 0) + 1;
    p.favouriteHero = Object.entries(p.heroCounts).sort((a, b) => b[1] - a[1])[0][0];
  }
  store.set('bb_profile', JSON.stringify(p));
  renderProfile();
}

// ---------- menu ----------
nameInput.value = store.get('bb_name', '');
nameInput.addEventListener('input', renderProfile);
const playerName = () => { const n = nameInput.value.trim() || 'Bro' + Math.floor(Math.random() * 900 + 100); store.set('bb_name', n); nameInput.value = n; renderProfile(); return n; };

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

// Fallback hero metadata so the menu renders INSTANTLY before the Socket.IO handshake / Render cold start finishes.
const FALLBACK_HEROES = {
  rex: {
    id: 'rex', name: 'Rex', title: 'The Powerhouse', blurb: 'Heavy attacks, high HP.', hp: 130, speed: 5.4,
    q: { name: 'Heavy Smash' }, e: { name: 'Bull Charge' }, r: { name: 'Berserk' },
  },
  nova: {
    id: 'nova', name: 'Nova', title: 'The Agile', blurb: 'Fast moves, dodges easily.', hp: 95, speed: 7.4,
    q: { name: 'Quick Dash' }, e: { name: 'Flurry' }, r: { name: 'Cyclone Kick' },
  },
  zen: {
    id: 'zen', name: 'Zen', title: 'The Mystic', blurb: 'Ranged spirit magic, shield & heal.', hp: 105, speed: 6.1,
    q: { name: 'Orb of Ruin' }, e: { name: 'Frost Nova' }, r: { name: 'Shield & Heal' },
  },
};

function heroImg(id) {
  const m = settings?.models || 'heroic';
  if (m === 'kaykit') return `/assets/${id}_kaykit.png`;
  if (m === 'kaykit_knight') return id === 'rex' ? '/assets/knight.png' : `/assets/${id}_kaykit.png`;
  return `/assets/${id}.png`;
}

function heroCard(h, opts = {}) {
  const pct = (v, max) => Math.round(v / max * 100) + '%';
  return `<div class="hero-card ${opts.sel ? 'sel' : ''}" data-hero="${h.id}" ${opts.pick ? 'tabindex="0" role="button"' : ''}>
    <img src="${heroImg(h.id)}" alt="${h.name}" loading="eager" decoding="async" />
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

// ---------- settings ----------
const keys = new Set();
const settings = {
  muted: store.get('bb_muted', '0') === '1',
  quality: ['low', 'medium', 'high', 'ultra'].includes(store.get('bb_quality', 'auto')) ? store.get('bb_quality', 'auto') : 'auto',
  models: ['heroic', 'kaykit', 'kaykit_knight', 'procedural'].includes(store.get('bb_models', 'heroic')) ? store.get('bb_models', 'heroic') : 'heroic',
  fps: store.get('bb_fps', '0') === '1',
};
let fpsTimer = null;
function refreshPortraits() {
  const heroes = CFG?.heroes || FALLBACK_HEROES;
  if ($('heroShowcase')) $('heroShowcase').innerHTML = Object.values(heroes).map(h => heroCard(h)).join('');
  if (lobby) renderLobby();
  if (match) buildHud();
}
function applySettings() {
  try { setMuted(settings.muted); } catch { /* ignore */ }
  safe('setQuality', settings.quality);
  safe('setModelStyle', settings.models);
  refreshPortraits();
  $('setMute').textContent = settings.muted ? 'Muted' : 'On';
  $('setMute').setAttribute('aria-pressed', String(settings.muted));
  $('setQuality').value = settings.quality;
  if ($('setModels')) $('setModels').value = settings.models;
  $('setFps').textContent = settings.fps ? 'On' : 'Off';
  $('setFps').setAttribute('aria-pressed', String(settings.fps));
  $('fpsBox').classList.toggle('on', settings.fps);
  clearInterval(fpsTimer);
  if (settings.fps) fpsTimer = setInterval(() => { const f = safe('getFps'); $('fpsBox').textContent = typeof f === 'number' ? Math.round(f) + ' FPS' : 'FPS n/a'; }, 500);
}
const settingsOpen = () => $('settingsModal').classList.contains('on');
function toggleSettings(on = !settingsOpen()) { if (on) keys.clear(); $('settingsModal').classList.toggle('on', on); }
$('btnSettings').onclick = () => toggleSettings(true);
$('btnGear').onclick = () => toggleSettings(true);
$('btnSettingsClose').onclick = () => toggleSettings(false);
$('settingsModal').addEventListener('mousedown', (e) => { if (e.target === $('settingsModal')) toggleSettings(false); });
$('setMute').onclick = () => { settings.muted = !settings.muted; store.set('bb_muted', settings.muted ? '1' : '0'); applySettings(); };
$('setFps').onclick = () => { settings.fps = !settings.fps; store.set('bb_fps', settings.fps ? '1' : '0'); applySettings(); };
$('setQuality').onchange = () => { settings.quality = $('setQuality').value; store.set('bb_quality', settings.quality); applySettings(); };
if ($('setModels')) $('setModels').onchange = () => { settings.models = $('setModels').value; store.set('bb_models', settings.models); applySettings(); };
// every button gets a click sound
document.addEventListener('click', (e) => { if (e.target.closest?.('button')) sfx('ui_click'); });

// ---------- connection / reconnection ----------
let rejoining = false;   // a rejoin request is in flight
let awaitView = false;   // after rejoin: pick the right screen from the first lobby event
let lastResult = null;
let dcTimer = null;

function setOverlay(on) { $('reconnectOverlay').classList.toggle('on', on); }
function hideDc() { clearInterval(dcTimer); $('dcBanner').classList.remove('on', 'ok'); }
function resetToMenu(msg) {
  lobby = null; match = null; lastState = null; lastResult = null; rejoining = false; awaitView = false;
  hideDc(); setOverlay(false);
  safe('clearFighters'); safe('setChaos', null); safe('setLowGravity', false);
  history.replaceState(null, '', '/');
  show('menu');
  if (msg) toast(msg);
}
function tryRejoin() {
  const s = getSession();
  if (!s) return;
  rejoining = true; awaitView = true;
  setOverlay(true);
  socket.emit('rejoin', { code: s.code, token: s.token, name: s.name });
}
$('btnGiveUp').onclick = () => { clearSession(); resetToMenu(); };

socket.on('connect', () => {
  $('connStatus').textContent = 'Online'; $('connStatus').className = 'conn ok';
  tryRejoin();
});
socket.on('disconnect', (reason) => {
  if (reason === 'io server disconnect') {
    // kicked by the server (e.g. this seat was taken over by another tab): do not auto-rejoin
    $('connStatus').textContent = 'Disconnected'; $('connStatus').className = 'conn bad';
    clearSession(); resetToMenu('You were disconnected (opened in another tab?). Reload to reconnect.');
    return;
  }
  $('connStatus').textContent = 'Disconnected - reconnecting…'; $('connStatus').className = 'conn bad';
  if (getSession() || lobby) { setOverlay(true); keys.clear(); }
});
socket.on('config', (cfg) => {
  CFG = cfg;
  $('heroShowcase').innerHTML = Object.values(cfg.heroes).map(h => heroCard(h)).join('');
  renderProfile();
});
socket.on('errorMsg', (m) => {
  if (rejoining) { clearSession(); resetToMenu(); }
  $('menuError').textContent = m; toast(m);
});

socket.on('joined', ({ code, you: id, practice, token }) => {
  you = id;
  const wasRejoin = rejoining;
  rejoining = false;
  setOverlay(false);
  setSession({ code, token, name: getSession()?.name || nameInput.value.trim() || store.get('bb_name', 'Bro'), practice: !!practice });
  $('menuError').textContent = '';
  $('roomCode').textContent = code;
  $('inviteLink').value = practice ? '' : `${location.origin}/?room=${code}`;
  document.querySelector('.invite').style.display = practice ? 'none' : '';
  history.replaceState(null, '', practice ? '/' : `/?room=${code}`);
  if (!wasRejoin) show('lobby');
  pushWeapon();
});

socket.on('lobby', (l) => {
  lobby = l;
  renderLobby();
  if (awaitView) {
    // after a rejoin the server follows with matchStart(resume) if a match is running
    if (l.status === 'lobby') { awaitView = false; show('lobby'); }
    else if (l.status === 'finished') { awaitView = false; show(lastResult ? 'results' : 'lobby'); }
    else setTimeout(() => { if (awaitView) { awaitView = false; if (!match) show('lobby'); } }, 2500);
  }
  if (l.status === 'finished') renderRematch();
});

socket.on('opponentLeft', ({ name }) => {
  toast(`${name} left the room.`);
  hideDc();
  if (match) { match = null; }
  if (lobby && lobby.status !== 'finished') { safe('clearFighters'); show('lobby'); }
});
socket.on('opponentDisconnected', ({ name, grace }) => {
  const el = $('dcBanner'); let left = Math.round(grace ?? 20);
  clearInterval(dcTimer);
  const paint = () => { el.classList.remove('ok'); el.textContent = `${name || 'Opponent'} disconnected — forfeit in ${Math.max(0, left)}s`; el.classList.add('on'); };
  paint();
  dcTimer = setInterval(() => { left--; if (left < 0) { clearInterval(dcTimer); return; } paint(); }, 1000);
});
socket.on('opponentReconnected', ({ name }) => {
  clearInterval(dcTimer);
  const el = $('dcBanner'); el.textContent = `${name || 'Opponent'} is back!`; el.classList.add('on', 'ok');
  setTimeout(() => el.classList.remove('on', 'ok'), 2000);
});

socket.on('matchStart', (m) => {
  awaitView = false;
  match = {
    players: m.players, maxHp: Object.fromEntries(m.players.map(p => [p.id, p.maxHp])),
    critical: new Set(), comeback: new Set(), lastCount: null, bestCombo: 0, resume: !!m.resume,
  };
  lastState = null; lastResult = null;
  safe('setFighters', m.players, you);
  safe('setLowGravity', false); safe('setChaos', null);
  for (const p of m.players) if (p.weapon) safe('setWeapon', p.id, p.weapon);
  buildHud();
  hideDc();
  $('eventBanner').classList.remove('on');
  $('countdown').textContent = '';
  show('hud');
  if (!m.resume) say('matchStart');
  else match.lastCount = -1;
});

socket.on('weapons', (map) => {
  if (!match || !map) return;
  for (const p of match.players) {
    if (!(p.id in map)) continue;
    p.weapon = map[p.id] || null;
    safe('setWeapon', p.id, p.weapon);
  }
  refreshWeaponSlot();
  if (lastState) updateHud(lastState);
  else match.players.forEach((p, i) => { const el = $('hudP' + i)?.querySelector('.status'); if (el) el.textContent = p.weapon ? '🗡 ' + p.weapon.name : ''; });
});

socket.on('ultReady', ({ id, name }) => {
  if (!match) return;
  if (id === you) { toast(`⚡ ${name} ULT READY — press F!`); sfx('ult_ready'); say('special'); }
});

socket.on('go', () => { $('countdown').textContent = 'FIGHT!'; pop($('countdown')); sfx('go'); say('go'); setTimeout(() => { $('countdown').textContent = ''; }, 800); });

socket.on('state', (st) => {
  if (!match) return;
  lastState = st;
  safe('applyState', st);
  updateHud(st);
});

socket.on('fx', (fx) => {
  if (!match) return;
  safe('onFx', fx);
  if (fx.kind === 'aoe' && fx.phase === 'impact') sfx('heavy');
  else if (fx.kind === 'projectile') sfx('projectile');
  else if (fx.kind === 'melee' || fx.kind === 'flurry' || fx.kind === 'dash' || fx.kind === 'blink') sfx('whoosh');
  else if (fx.kind === 'rage' || fx.kind === 'shield') sfx('shield');
  if (fx.key === 'r' && !fx.phase) say('special');
});

socket.on('hit', (h) => {
  if (!match) return;
  // comeback: attacker was under 25% HP and this hit lifts them above the opponent's HP%
  const att = lastState?.p.find(p => p.id === h.by);
  if (att && !match.comeback.has(h.by)) {
    const aPct = att.hp / (match.maxHp[h.by] || att.mhp || 100), dPct = h.hp / (match.maxHp[h.to] || 100);
    if (aPct > 0 && aPct < 0.25 && aPct > dPct) { match.comeback.add(h.by); say('comeback'); }
  }
  safe('onHit', h);
  sfx(h.dmg >= 18 ? 'heavy' : 'hit', { combo: h.combo });
  if (h.first) say('firstHit');
  if (h.by === you && h.combo >= 2) {
    match.bestCombo = Math.max(match.bestCombo, h.combo);
    const el = $('comboPop'); el.textContent = `${h.combo} HIT COMBO!`;
    el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
  }
  const max = match.maxHp[h.to] || 100;
  if (h.hp > 0 && h.hp / max < 0.2 && !match.critical.has(h.to)) { match.critical.add(h.to); say('lowHealth'); }
});

socket.on('chaos', ({ type }) => {
  if (!match) return;
  const b = $('eventBanner');
  safe('setLowGravity', type === 'lowgrav');
  safe('setChaos', type || null);
  if (!type) { b.classList.remove('on'); return; }
  b.textContent = type === 'lowgrav' ? '🌙 CHAOS: LOW GRAVITY' : type === 'roulette' ? '🎰 CHAOS: WEAPON ROULETTE' : '⚡ CHAOS: POWER SURGE (+50% DMG)';
  b.classList.add('on');
  say('chaos_' + type);
  sfx(type === 'roulette' ? 'roulette' : 'chaos');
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
  hideDc();
  lastResult = r;
  recordMatch(r);
  sfx('ko');
  if (r.reason === 'ko') say('ko');
  setTimeout(() => {
    if (lastResult !== r) return;
    say(draw ? 'draw' : won ? 'victory' : 'defeat');
    sfx(draw ? 'ko' : won ? 'victory' : 'defeat');
    $('resultTitle').textContent = draw ? 'DRAW' : won ? 'VICTORY' : 'DEFEAT';
    $('resultTitle').className = won ? '' : 'lose';
    $('resultSub').textContent = r.reason === 'ko' ? `K.O. at ${r.time}s` : r.reason === 'time' ? 'Time up - decided on remaining health' : 'Opponent left the match';
    $('resultStats').innerHTML = `<tr><th>Bro</th><th>Hero</th><th>HP left</th><th>Damage</th><th>Hits</th><th>Skills</th></tr>` +
      r.players.map(p => `<tr><td>${esc(p.name)}${p.id === r.winnerId ? ' 👑' : ''}</td><td>${esc(CFG.heroes[p.hero].name)}</td><td>${p.hp}/${p.maxHp}</td><td>${p.damage}</td><td>${p.hits}</td><td>${p.skills}</td></tr>`).join('');
    renderRematch();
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
      el.innerHTML = lobby.practice ? 'Summoning AI…' : `Waiting for a bro to join…<br/>Share code <b>&nbsp;${esc(lobby.code)}&nbsp;</b>`;
      continue;
    }
    const h = CFG.heroes[p.hero];
    const on = p.connected !== false;
    el.className = 'slot' + (p.ready ? ' ready' : '');
    el.innerHTML = `<img src="${heroImg(h.id)}" alt="" /><div>
      <div class="muted"><span class="cdot ${on ? 'on' : 'off'}" title="${on ? 'connected' : 'disconnected'}"></span>P${i + 1}${p.id === you ? ' · YOU' : ''}${p.isBot ? ' · AI SWARM' : ''}${on ? '' : ' · RECONNECTING'}</div>
      <div class="nm">${esc(p.name)}</div>
      <div>${h.name} <span class="muted">${h.title}</span></div>
      ${p.weapon ? `<div class="wpn">🗡 ${esc(p.weapon.name)} <span class="muted">(${esc(p.weapon.archetypeLabel)})</span></div>` : ''}
      <span class="tag ${p.ready ? 'ready' : ''}">${p.ready ? 'READY' : 'NOT READY'}</span></div>`;
  }
  $('heroPicker').innerHTML = Object.values(CFG.heroes).map(h => heroCard(h, { sel: me && me.hero === h.id, pick: true })).join('');
  for (const c of $('heroPicker').querySelectorAll('.hero-card')) {
    const pick = () => { if (!me?.ready) socket.emit('pickHero', { hero: c.dataset.hero }); };
    c.onclick = pick;
    c.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } };
  }
  const ready = !!(me && me.ready);
  const full = lobby.players.length >= 2;
  $('btnReady').textContent = ready ? 'READY ✓ (cancel)' : 'READY';
  $('btnReady').classList.toggle('on', ready);
  $('btnReady').disabled = !full && !ready;
  $('lobbyHint').textContent = !full ? 'Waiting for a second player. READY unlocks when both are in.' : ready ? 'Waiting for your opponent…' : 'Press READY when you are set.';
  if (lobby.status === 'lobby' && document.querySelector('.screen.active')?.id === 'results') show('lobby');
}
$('btnReady').onclick = () => { const me = lobby?.players.find(p => p.id === you); socket.emit('ready', { ready: !(me && me.ready) }); };
$('btnLeave').onclick = () => { socket.emit('leaveRoom'); clearSession(); resetToMenu(); };
$('btnCopy').onclick = async () => {
  const link = $('inviteLink').value || `${location.origin}/?room=${lobby?.code}`;
  try { await navigator.clipboard.writeText(link); toast('Invite link copied!'); }
  catch { $('inviteLink').select(); try { document.execCommand('copy'); toast('Invite link copied!'); } catch { toast(`Code: ${lobby?.code}`); } }
};
$('inviteLink').addEventListener('focus', (e) => e.target.select());

function refreshWeaponSelect() {
  const sel = $('weaponSelect'), cur = store.get('bb_equipped', '');
  sel.innerHTML = '<option value="">Bare fists (default)</option>' + getArsenal().map(w => `<option value="${esc(w.id)}">${esc(w.name)} - ${esc(w.archetypeLabel || w.archetype)}${w.source === 'manual' ? ' (manual)' : ''}</option>`).join('');
  sel.value = getArsenal().some(w => w.id === cur) ? cur : '';
}
$('weaponSelect').onchange = () => { store.set('bb_equipped', $('weaponSelect').value); pushWeapon(); };
function pushWeapon() {
  refreshWeaponSelect();
  const id = $('weaponSelect').value || null;
  const entry = id && getArsenal().find(w => w.id === id);
  socket.emit('equipWeapon', { weaponId: id, token: entry ? entry.token : null });
}
onArsenalChange(() => { refreshWeaponSelect(); if (lobby) pushWeapon(); });

// ---------- results ----------
function renderRematch() {
  if (!lobby) return;
  const me = lobby.players.find(p => p.id === you);
  const others = lobby.players.filter(p => p.id !== you);
  const forfeit = lastResult?.reason === 'forfeit' || lobby.players.length < 2;
  $('rematchState').innerHTML = lobby.players.map(p => {
    const yes = p.isBot || p.wantsRematch;
    return `<span class="chip ${yes ? 'yes' : ''}">${esc(p.id === you ? 'You' : p.name)}: ${p.isBot ? 'always ready' : yes ? 'Rematch requested ✓' : 'deciding…'}</span>`;
  }).join('');
  $('btnRematch').disabled = forfeit || !!me?.wantsRematch;
  $('btnRematch').textContent = me?.wantsRematch ? 'Rematch requested ✓' : 'Rematch';
  $('rematchHint').textContent = forfeit ? 'Your opponent has left.' : me?.wantsRematch ? 'Waiting for opponent to accept the rematch…' : others.some(p => p.wantsRematch && !p.isBot) ? 'Your opponent wants a rematch!' : '';
}
$('btnRematch').onclick = () => socket.emit('rematch');
$('btnToLobby').onclick = () => { socket.emit('toLobby'); safe('clearFighters'); match = null; show('lobby'); };
$('btnToMenu').onclick = () => $('btnLeave').click();

// ---------- HUD ----------
function buildHud() {
  match.players.forEach((p, i) => {
    $('hudP' + i).innerHTML = `<img class="pf" src="${heroImg(p.hero)}" alt="" /><div class="col">
      <div class="nm">${i === 0 ? 'P1' : 'P2'}<small>${CFG.heroes[p.hero].name}</small>${esc(p.name)}${p.id === you ? ' (you)' : ''}</div>
      <div class="hpbar"><div class="lag"></div><div class="fill"></div><div class="num"></div></div>
      <div class="status">${p.weapon ? '🗡 ' + esc(p.weapon.name) : ''}</div></div>`;
  });
  const me = match.players.find(p => p.id === you);
  const h = CFG.heroes[me.hero];
  $('abilityBar').innerHTML = [['basic', 'J'], ['q', 'Q'], ['e', 'E'], ['r', 'R']].map(([k, key]) =>
    `<button type="button" class="ab" id="ab-${k}" data-ab="${k}"><span class="key">${key}</span><span class="icon">${ICONS[h[k].type] || '✦'}</span><span class="ab-lbl">${h[k].name}</span><div class="cdv"></div><div class="cdt"></div></button>`).join('');
  for (const btn of $('abilityBar').querySelectorAll('[data-ab]')) {
    btn.onclick = () => { if (inMatch()) socket.emit('ability', { key: btn.dataset.ab }); };
  }
  refreshWeaponSlot();
  $('swarmTag').classList.remove('on');
  $('timer').textContent = CFG.game.roundTime;
  $('lowHpVignette')?.classList.remove('on');
  $('ultBanner')?.classList.remove('on');
}

function refreshWeaponSlot() {
  const bar = $('abilityBar'); if (!bar || !match) return;
  $('ab-f')?.remove();
  const me = match.players.find(p => p.id === you);
  const w = me && me.weapon;
  const wrap = $('ultWrap');
  if (!w) {
    bar.insertAdjacentHTML('beforeend', `<button type="button" class="ab ab-weapon locked" id="ab-f" title="Forge & equip a weapon in Reality Forge to unlock F"><span class="key">F</span><span class="icon">🔧</span><span class="ab-lbl">FORGE ULT</span><div class="cdv"></div><div class="cdt">LOCK</div></button>`);
    $('ab-f').onclick = () => toast('Equip a weapon in Reality Forge (or wait for Weapon Roulette!) to unlock F.');
    if (wrap) {
      wrap.classList.add('locked');
      wrap.classList.remove('charged');
      wrap.style.setProperty('--wc', '#8b5cff');
      $('ultName').textContent = 'WEAPON ULT · EQUIP IN REALITY FORGE';
      $('ultText').textContent = 'LOCKED';
      $('ultFill').style.width = '0%';
    }
    $('ultBanner')?.classList.remove('on');
    return;
  }
  const wa = (CFG.weaponAttacks || {})[w.archetype] || {};
  bar.insertAdjacentHTML('beforeend', `<button type="button" class="ab ab-weapon" id="ab-f" style="--wc:${esc(w.color)};border-color:${esc(w.color)};box-shadow:0 0 18px ${esc(w.color)}"><span class="key">F</span><span class="icon">${wa.icon || '🗡'}</span><span class="ab-lbl">${esc(w.name)}</span><div class="cdv"></div><div class="cdt"></div></button>`);
  $('ab-f').onclick = () => { if (inMatch()) socket.emit('ability', { key: 'f' }); };
  if (wrap) {
    wrap.classList.remove('locked');
    wrap.style.setProperty('--wc', w.color || '#ffb020');
    $('ultName').textContent = `${w.name} · ${w.ability || 'ULT'}`;
  }
}

function pop(el) { el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop'); }

function updateHud(st) {
  st.p.forEach((p, i) => {
    const el = $('hudP' + i); if (!el) return;
    const pct = Math.max(0, p.hp / p.mhp * 100) + '%';
    el.querySelector('.fill').style.width = pct;
    el.querySelector('.lag').style.width = pct;
    el.querySelector('.num').textContent = `${p.hp} / ${p.mhp}`;
    const tags = [p.dc && '📡 DISCONNECTED', p.sh && '🛡 SHIELD', p.rg && '🔥 BERSERK', p.sl && '❄ SLOWED', p.hs && '💫 STUNNED'].filter(Boolean).join('  ');
    const mp = match.players.find(x => x.id === p.id) || match.players[i];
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
    const lowHp = st.s === 'active' && me.hp > 0 && me.hp / Math.max(1, me.mhp) <= 0.28;
    $('lowHpVignette')?.classList.toggle('on', lowHp);
    const myW = match.players.find(p => p.id === you).weapon;
    const h = CFG.heroes[match.players.find(p => p.id === you).hero];
    for (const k of ['basic', 'q', 'e', 'r', 'f']) {
      const el = $('ab-' + k); if (!el) continue;
      const cd = me.cd[k] || 0;
      const maxCd = k === 'f' ? ((CFG.weaponAttacks || {})[myW?.archetype]?.cd || 1) : h[k].cd;
      if (k === 'f') {
        const wrap = $('ultWrap');
        const ban = $('ultBanner');
        if (!myW) {
          el.querySelector('.cdv').style.height = '100%';
          el.querySelector('.cdt').textContent = 'LOCK';
          el.classList.remove('ready', 'ult-ready');
          wrap?.classList.add('locked');
          wrap?.classList.remove('charged');
          ban?.classList.remove('on');
          continue;
        }
        const need = CFG.game.ultCharge || 20, uc = me.uc || 0;
        const charged = uc >= need;
        const readyNow = charged && cd <= 0;
        el.querySelector('.cdv').style.height = charged ? (cd > 0 ? Math.min(100, cd / maxCd * 100) + '%' : '0') : (100 - uc / need * 100) + '%';
        el.querySelector('.cdt').textContent = charged ? (cd > 0.05 ? Math.ceil(cd) : '') : `${uc}/${need}`;
        el.classList.toggle('ready', readyNow);
        el.classList.toggle('ult-ready', readyNow);
        if (wrap) {
          wrap.classList.remove('locked');
          wrap.classList.toggle('charged', readyNow);
          wrap.style.setProperty('--wc', myW.color || '#ffb020');
          $('ultFill').style.width = charged ? (cd > 0 ? Math.max(0, 100 - cd / maxCd * 100) : 100) + '%' : Math.min(100, Math.round(uc / need * 100)) + '%';
          $('ultText').textContent = readyNow ? 'READY · PRESS F!' : charged ? `COOLDOWN ${Math.ceil(cd)}s` : `${uc} / ${need} DMG`;
        }
        if (ban) {
          ban.classList.toggle('on', readyNow && st.s === 'active');
          ban.style.setProperty('--wc', myW.color || '#ffb020');
          if (readyNow) ban.innerHTML = `⚡ ${esc(myW.name)} READY — PRESS <kbd>F</kbd>`;
        }
        continue;
      }
      el.querySelector('.cdv').style.height = cd > 0 ? Math.min(100, cd / maxCd * 100) + '%' : '0';
      el.querySelector('.cdt').textContent = cd > 0.05 && k !== 'basic' ? Math.ceil(cd) : '';
      el.classList.toggle('ready', cd <= 0);
    }
  }
}

// ---------- input ----------
const KEYMAP = { KeyW: 'up', ArrowUp: 'up', KeyS: 'down', ArrowDown: 'down', KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right', Space: 'jump' };
const ABILITY = { KeyJ: 'basic', KeyQ: 'q', KeyE: 'e', KeyR: 'r', KeyK: 'q', KeyL: 'e', KeyF: 'f' };
const inMatch = () => match && document.querySelector('.screen.active')?.id === 'hud' && !settingsOpen() && !$('reconnectOverlay').classList.contains('on');

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (settingsOpen()) { toggleSettings(false); return; }
    if ($('howModal').classList.contains('on')) { $('howModal').classList.remove('on'); return; }
    if (match && document.querySelector('.screen.active')?.id === 'hud') toggleSettings(true);
    return;
  }
  if (!inMatch() || e.target.tagName === 'INPUT') return;
  if (KEYMAP[e.code]) {
    if (e.code === 'Space' && !e.repeat) sfx('jump');
    keys.add(KEYMAP[e.code]); e.preventDefault();
  }
  if (ABILITY[e.code] && !e.repeat) { socket.emit('ability', { key: ABILITY[e.code] }); }
});
window.addEventListener('keyup', (e) => { if (KEYMAP[e.code]) keys.delete(KEYMAP[e.code]); });
window.addEventListener('blur', () => keys.clear());
$('game').addEventListener('mousedown', (e) => { if (inMatch() && e.button === 0) socket.emit('ability', { key: 'basic' }); });
$('hud').addEventListener('contextmenu', (e) => e.preventDefault());

// speed the local fighter can move at right now (mirrors server rules) for client-side prediction
function localSpeed() {
  if (!match || !lastState || !CFG) return 0;
  const me = lastState.p.find(p => p.id === you);
  const mp = match.players.find(p => p.id === you);
  if (!me || !mp || lastState.s !== 'active' || me.hs || me.hp <= 0) return 0;
  const arch = CFG.archetypes?.[mp.weapon?.archetype];
  return (CFG.heroes[mp.hero]?.speed || 0) * (arch?.speedMul ?? 1) * (me.sl ? 0.5 : 1);
}

let lastSent = '';
let lastSentAt = 0;
setInterval(() => {
  if (!inMatch()) return;
  const rawX = (keys.has('right') ? 1 : 0) - (keys.has('left') ? 1 : 0);
  const rawZ = (keys.has('down') ? 1 : 0) - (keys.has('up') ? 1 : 0);
  // Transform input relative to the active third-person camera basis (fallback: -z is forward)
  const basis = safe('getCameraBasis');
  let mx = rawX, mz = rawZ;
  if (basis) {
    // up = -rawZ along cam forward; right = +rawX along cam right
    mx = basis.fx * (-rawZ) + basis.rx * rawX;
    mz = basis.fz * (-rawZ) + basis.rz * rawX;
  }
  const len = Math.hypot(mx, mz);
  if (len > 1) { mx /= len; mz /= len; }
  const inp = {
    mx: Math.round(mx * 1000) / 1000,
    mz: Math.round(mz * 1000) / 1000,
    jump: keys.has('jump'),
  };
  const s = JSON.stringify(inp);
  if (s !== lastSent || performance.now() - lastSentAt > 250) { socket.emit('input', inp); lastSent = s; lastSentAt = performance.now(); }
  safe('setLocalInput', inp.mx, inp.mz, localSpeed());
}, 33);

// ---------- boot ----------
// Render the 3 hero cards immediately on frame 0 so the menu is never empty while connecting
$('heroShowcase').innerHTML = Object.values(FALLBACK_HEROES).map(h => heroCard(h)).join('');
renderProfile();
safe('initRenderer', $('game'));
initForge({ toast });
refreshWeaponSelect();
applySettings();
if (getSession()) setOverlay(true); // a saved session means we try to rejoin as soon as the socket connects
(function loop() { safe('renderFrame'); requestAnimationFrame(loop); })();
