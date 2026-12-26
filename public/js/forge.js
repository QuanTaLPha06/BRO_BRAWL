// Reality Forge UI: capture/upload/drag-drop -> downscale -> POST /api/forge -> weapon card -> arsenal (localStorage).
import { sfx } from './audio.js';
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let archetypes = {};
let archetypeStats = {};
let imageData = null;
let toast = () => {};
const listeners = [];

export function getArsenal() { try { return JSON.parse(localStorage.getItem('bb_arsenal') || '[]'); } catch { return []; } }
function saveArsenal(list) { localStorage.setItem('bb_arsenal', JSON.stringify(list.slice(0, 20))); listeners.forEach(f => f()); }
export function onArsenalChange(fn) { listeners.push(fn); }

function addToArsenal(w) {
  const pub = {
    id: w.id, name: w.name, archetype: w.archetype, archetypeLabel: archetypes[w.archetype] || w.archetype,
    color: w.color, ability: w.ability, source: w.source, object: w.object?.name || w.object || '', token: w.token || null,
  };
  // replace an older forge of the same object + name instead of duplicating it
  const list = getArsenal().filter(x => !(x.name === pub.name && x.object === pub.object));
  list.unshift(pub);
  saveArsenal(list);
  localStorage.setItem('bb_equipped', pub.id);
}

function renderArsenal() {
  const list = getArsenal();
  const equipped = localStorage.getItem('bb_equipped');
  $('arsenal').innerHTML = list.length ? list.map(w => `<div class="item">
      <span class="dot" style="background:${esc(w.color)}"></span>
      <span class="grow">${esc(w.name)} <span class="muted">· ${esc(w.archetypeLabel)}${w.source === 'manual' ? ' · manual' : ''}</span></span>
      <button class="btn small ${w.id === equipped ? 'on' : ''}" data-eq="${esc(w.id)}">${w.id === equipped ? 'Equipped' : 'Equip'}</button>
      <button class="btn ghost small" data-del="${esc(w.id)}">✕</button></div>`).join('')
    : '<p class="muted">No weapons yet. Forge one!</p>';
  for (const b of $('arsenal').querySelectorAll('[data-eq]')) b.onclick = () => { localStorage.setItem('bb_equipped', b.dataset.eq); sfx('equip'); listeners.forEach(f => f()); };
  for (const b of $('arsenal').querySelectorAll('[data-del]')) b.onclick = () => saveArsenal(getArsenal().filter(w => w.id !== b.dataset.del));
}

function statBadges(arch) {
  const m = archetypeStats[arch];
  if (!m) return '';
  const fmt = (label, val) => {
    const pct = Math.round((val - 1) * 100);
    const cls = pct > 0 ? 'up' : pct < 0 ? 'dn' : '';
    const txt = pct === 0 ? 'BASE' : `${pct > 0 ? '+' : ''}${pct}%`;
    return `<span class="stat-chip ${cls}"><b>${label}</b> ${txt}</span>`;
  };
  return `<div class="stat-chips">${fmt('DMG', m.dmgMul ?? 1)}${fmt('SPD', m.speedMul ?? 1)}${fmt('KNOCK', m.knockMul ?? 1)}${fmt('RANGE', m.rangeMul ?? 1)}</div>`;
}

function renderWeapon(w) {
  const el = $('forgeResult');
  el.className = 'weapon-card';
  el.style.setProperty('--wc', w.color);
  const conf = w.object?.confidence;
  el.innerHTML = `
    <span class="src ${w.source === 'manual' ? '' : 'ai'}">${w.source === 'manual' ? 'MANUAL FORGE · NO AI' : (w.source === 'claude' ? 'AI ANALYSIS · CLAUDE' : 'AI ANALYSIS · GEMINI')}</span>
    <h3>${esc(w.name)}</h3>
    <p>${esc(w.description)}</p>
    <dl>
      <dt>Object</dt><dd>${esc(w.object?.name || '-')}${conf != null ? ` <span class="muted">(${Math.round(conf * 100)}% confident)</span>` : ''}</dd>
      ${w.object?.materials?.length ? `<dt>Materials</dt><dd>${esc(w.object.materials.join(', '))}</dd>` : ''}
      <dt>Class</dt><dd>${esc(archetypes[w.archetype] || w.archetype)}</dd>
      <dt>Special</dt><dd>${esc(w.ability)}</dd>
    </dl>
    ${statBadges(w.archetype)}
    <p class="muted" style="font-size:13px;margin-bottom:0">Equipped! Stats use the fixed, balanced ${esc(archetypes[w.archetype] || w.archetype)} profile.</p>`;
}

function downscale(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const max = 1024, s = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That file is not a readable image.')); };
    img.src = url;
  });
}

async function post(url, body) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  let data = {};
  try { data = await res.json(); } catch { /* non-json */ }
  if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { status: res.status });
  return data;
}

export async function initForge(opts) {
  toast = opts.toast;
  try {
    const st = await (await fetch('/api/forge/status')).json();
    archetypes = st.archetypes || {};
    archetypeStats = st.archetypeStats || {};
    if (!st.ai) {
      $('forgeStatus').textContent = 'AI vision is not configured on this server (GEMINI_API_KEY missing). Use the manual forge below.';
      $('manualBox').open = true;
    }
  } catch { /* offline */ }
  const fallbackArch = { heavy_melee: 'Heavy Melee', light_melee: 'Light Melee', projectile: 'Projectile', energy: 'Energy Cannon', sonic: 'Sonic', shield: 'Shield', gravity: 'Gravity', precision: 'Precision' };
  const archList = Object.keys(archetypes).length ? archetypes : fallbackArch;
  $('manualArch').innerHTML = Object.entries(archList).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');

  const handleFile = async (file) => {
    if (!file) return;
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) { $('forgeStatus').textContent = 'Please choose a JPEG, PNG or WebP image.'; return; }
    if (file.size > 15 * 1024 * 1024) { $('forgeStatus').textContent = 'That image is too large (max 15 MB before compression).'; return; }
    try {
      imageData = await downscale(file);
      $('forgePreview').src = imageData; $('forgePreview').classList.add('show');
      $('btnAnalyse').disabled = false;
      $('forgeStatus').textContent = 'Ready to forge.';
    } catch (err) { $('forgeStatus').textContent = err.message; }
  };

  $('fileInput').onchange = (e) => handleFile(e.target.files[0]);
  const dz = $('dropZone');
  if (dz) {
    dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('drag'); });
    dz.addEventListener('dragleave', () => dz.classList.remove('drag'));
    dz.addEventListener('drop', (e) => {
      e.preventDefault(); dz.classList.remove('drag');
      const file = e.dataTransfer?.files?.[0];
      if (file) handleFile(file);
    });
  }

  $('btnAnalyse').onclick = async () => {
    if (!imageData) return;
    $('btnAnalyse').disabled = true;
    $('scanLine').classList.add('on');
    $('forgeStatus').textContent = 'Scanning object… analysing materials… forging weapon…';
    try {
      const { weapon } = await post('/api/forge', { image: imageData });
      renderWeapon(weapon); addToArsenal(weapon); renderArsenal();
      sfx('forge_done');
      $('forgeStatus').textContent = 'Weapon forged and equipped!';
      toast(`Forged ${weapon.name}!`);
    } catch (err) {
      $('forgeStatus').textContent = err.status === 503 ? 'AI vision is not configured on this server. Use the manual forge below.' : err.message;
      if (err.status === 503) $('manualBox').open = true;
    } finally {
      $('scanLine').classList.remove('on');
      $('btnAnalyse').disabled = false;
    }
  };

  $('btnManual').onclick = async () => {
    try {
      const obj = $('manualObject').value.trim();
      const { weapon } = await post('/api/forge/manual', { archetype: $('manualArch').value, name: obj ? `${obj} ${archList[$('manualArch').value] || ''}` : '', color: $('manualColor').value });
      if (obj) weapon.object = { name: obj, confidence: null, materials: [] };
      renderWeapon(weapon); addToArsenal(weapon); renderArsenal();
      sfx('forge_done');
      toast(`Forged ${weapon.name} (manual)`);
    } catch (err) { $('forgeStatus').textContent = err.message; }
  };

  onArsenalChange(renderArsenal);
  renderArsenal();
}
