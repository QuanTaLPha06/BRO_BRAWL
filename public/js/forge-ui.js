// Reality Forge UI module for Bro Brawl.
// Exports: mountForge(container, { onEquip })
// All CSS classes are prefixed with "forge-". All dynamic text uses textContent (no XSS).

const MAX_DIM = 768;
const JPEG_QUALITY = 0.85;

const ARCHETYPES = [
  { id: 'heavy_melee', label: 'Heavy Melee', icon: '🔨' },
  { id: 'light_melee', label: 'Light Melee', icon: '🗡️' },
  { id: 'projectile', label: 'Projectile', icon: '🎯' },
  { id: 'energy', label: 'Energy Cannon', icon: '⚡' },
  { id: 'sonic', label: 'Sonic', icon: '🔊' },
  { id: 'shield', label: 'Shield', icon: '🛡️' },
  { id: 'gravity', label: 'Gravity', icon: '🌀' },
  { id: 'precision', label: 'Precision', icon: '📍' },
];

const ARCHETYPE_MAP = Object.fromEntries(ARCHETYPES.map((a) => [a.id, a]));

function el(tag, className, attrs = {}) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'text') node.textContent = v;
    else if (v !== undefined && v !== null) node.setAttribute(k, v);
  }
  return node;
}

function isSafeHex(color) {
  return typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color.trim());
}

/**
 * Downscale a File/Blob image client-side to fit within MAX_DIM x MAX_DIM
 * and encode as JPEG (quality 0.85) data URL.
 */
function downscaleImageToJpeg(file) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type || !file.type.startsWith('image/')) {
      reject(new Error('Please select a valid image file (JPEG, PNG, or WebP).'));
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        let width = img.naturalWidth || img.width;
        let height = img.naturalHeight || img.height;
        if (!width || !height) {
          throw new Error('Image appears to be empty or corrupted.');
        }

        if (width > MAX_DIM || height > MAX_DIM) {
          const scale = MAX_DIM / Math.max(width, height);
          width = Math.max(1, Math.round(width * scale));
          height = Math.max(1, Math.round(height * scale));
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          throw new Error('Canvas 2D context is unavailable in this browser.');
        }
        // Dark neutral backing so transparent PNG/WebP objects stay clearly visible
        ctx.fillStyle = '#120e30';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);

        const dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
        resolve(dataUrl);
      } catch (err) {
        reject(err);
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Could not read that image. Try a JPEG, PNG, or WebP file.'));
    };
    img.src = objectUrl;
  });
}

export function mountForge(container, { onEquip } = {}) {
  if (!container) {
    throw new Error('mountForge requires a container element.');
  }

  let selectedDataUrl = null;
  let currentWeapon = null;
  let equippedId = null;
  let isBusy = false;
  const arsenal = [];

  container.innerHTML = '';

  const root = el('div', 'forge-root');

  // Header
  const header = el('div', 'forge-header');
  const titleWrap = el('div', 'forge-title-wrap');
  const title = el('h2', 'forge-title', { text: 'REALITY FORGE' });
  const subtitle = el('p', 'forge-subtitle', {
    text: 'Snap or upload any everyday object. AI identifies it and forges a balanced brawler weapon from fixed archetypes.',
  });
  titleWrap.append(title, subtitle);
  header.append(titleWrap);

  // Main 2-column grid
  const grid = el('div', 'forge-grid');

  // LEFT PANEL — capture, preview, scan, manual fallback
  const inputPanel = el('div', 'forge-panel');

  const previewFrame = el('div', 'forge-preview-frame');
  const previewImg = el('img', 'forge-preview-img', { alt: 'Selected object preview' });
  const placeholder = el('div', 'forge-placeholder');
  placeholder.append(
    el('div', 'forge-placeholder-icon', { text: '⚡' }),
    el('div', 'forge-placeholder-title', { text: 'DROP OR CAPTURE AN OBJECT' }),
    el('div', 'forge-placeholder-sub', { text: 'JPEG, PNG, or WebP · auto-resized to 768px' }),
  );
  const scanOverlay = el('div', 'forge-scan-overlay', { 'aria-hidden': 'true' });
  scanOverlay.append(
    el('div', 'forge-scan-grid'),
    el('div', 'forge-scan-line'),
    el('div', 'forge-scan-label', { text: 'SCANNING OBJECT…' }),
  );
  previewFrame.append(previewImg, placeholder, scanOverlay);

  // Hidden file inputs: gallery upload + camera capture
  const uploadInput = el('input', 'forge-file-input', {
    type: 'file',
    accept: 'image/jpeg,image/png,image/webp',
    tabindex: '-1',
  });
  const cameraInput = el('input', 'forge-file-input', {
    type: 'file',
    accept: 'image/*',
    capture: 'environment',
    tabindex: '-1',
  });

  // Action buttons row
  const pickRow = el('div', 'forge-pick-row');
  const uploadBtn = el('button', 'forge-btn forge-btn-secondary', {
    type: 'button',
    text: '📁 UPLOAD PHOTO',
  });
  const cameraBtn = el('button', 'forge-btn forge-btn-secondary', {
    type: 'button',
    text: '📷 USE CAMERA',
  });
  pickRow.append(uploadBtn, cameraBtn);

  const forgeBtn = el('button', 'forge-btn forge-btn-primary', {
    type: 'button',
    text: '⚒️ FORGE WEAPON',
    disabled: 'disabled',
  });

  const statusBox = el('div', 'forge-status', { role: 'status', 'aria-live': 'polite' });
  const errorBox = el('div', 'forge-error', { role: 'alert' });

  // Manual fallback box (auto-opens on 503)
  const manualSection = el('div', 'forge-manual');
  const manualToggle = el('button', 'forge-manual-toggle', {
    type: 'button',
    text: 'Manual Forge (no AI) ▾',
  });
  const manualBody = el('div', 'forge-manual-body');
  const manualNotice = el('div', 'forge-manual-notice', {
    text: 'AI not configured — pick an archetype and name your weapon manually. No AI is used.',
  });
  manualNotice.hidden = true;

  const manualArchLabel = el('label', 'forge-label', { text: 'Archetype' });
  const manualArchSelect = el('select', 'forge-select');
  for (const arch of ARCHETYPES) {
    const opt = el('option', '', { value: arch.id, text: `${arch.icon} ${arch.label}` });
    manualArchSelect.append(opt);
  }
  manualArchLabel.append(manualArchSelect);

  const manualNameLabel = el('label', 'forge-label', { text: 'Weapon Name' });
  const manualNameInput = el('input', 'forge-input', {
    type: 'text',
    maxlength: '24',
    placeholder: 'e.g. HYDRO BLASTER',
    autocomplete: 'off',
  });
  manualNameLabel.append(manualNameInput);

  const manualSubmitBtn = el('button', 'forge-btn forge-btn-accent', {
    type: 'button',
    text: '🛠️ FORGE MANUALLY (NO AI)',
  });

  manualBody.append(manualNotice, manualArchLabel, manualNameLabel, manualSubmitBtn);
  manualSection.append(manualToggle, manualBody);

  inputPanel.append(
    previewFrame,
    uploadInput,
    cameraInput,
    pickRow,
    forgeBtn,
    statusBox,
    errorBox,
    manualSection,
  );

  // RIGHT PANEL — weapon result card + session arsenal
  const outputPanel = el('div', 'forge-panel');
  const resultSlot = el('div', 'forge-result-slot');
  const emptyCard = el('div', 'forge-card-empty');
  emptyCard.append(
    el('div', 'forge-card-empty-icon', { text: '🛡️' }),
    el('div', 'forge-card-empty-title', { text: 'NO WEAPON FORGED YET' }),
    el('div', 'forge-card-empty-sub', {
      text: 'Upload or snap a photo on the left, then hit Forge Weapon to inspect its stats and equip it.',
    }),
  );
  resultSlot.append(emptyCard);

  const arsenalWrap = el('div', 'forge-arsenal-wrap');
  const arsenalTitle = el('h3', 'forge-arsenal-title', { text: 'SESSION ARSENAL' });
  const arsenalList = el('div', 'forge-arsenal-list');
  const arsenalEmpty = el('div', 'forge-arsenal-empty', {
    text: 'Forged weapons appear here so you can swap quickly.',
  });
  arsenalList.append(arsenalEmpty);
  arsenalWrap.append(arsenalTitle, arsenalList);

  outputPanel.append(resultSlot, arsenalWrap);

  grid.append(inputPanel, outputPanel);
  root.append(header, grid);
  container.append(root);

  function setError(message) {
    errorBox.textContent = message || '';
    errorBox.classList.toggle('forge-error-visible', Boolean(message));
  }

  function setStatus(message) {
    statusBox.textContent = message || '';
    statusBox.classList.toggle('forge-status-visible', Boolean(message));
  }

  function setScanning(scanning) {
    isBusy = scanning;
    root.classList.toggle('forge-is-scanning', scanning);
    previewFrame.classList.toggle('forge-scanning', scanning);
    uploadBtn.disabled = scanning;
    cameraBtn.disabled = scanning;
    forgeBtn.disabled = scanning || !selectedDataUrl;
    manualSubmitBtn.disabled = scanning;
  }

  function openManualFallback(showNotConfiguredNotice) {
    manualSection.classList.add('forge-manual-open');
    if (showNotConfiguredNotice) {
      manualNotice.hidden = false;
    }
  }

  function renderArsenal() {
    arsenalList.innerHTML = '';
    if (arsenal.length === 0) {
      arsenalList.append(arsenalEmpty);
      return;
    }
    for (const weapon of arsenal) {
      const row = el('button', 'forge-arsenal-item', { type: 'button' });
      if (currentWeapon && currentWeapon.id === weapon.id) {
        row.classList.add('forge-arsenal-active');
      }
      const dot = el('span', 'forge-arsenal-dot');
      dot.style.background = isSafeHex(weapon.color) ? weapon.color : '#ffb020';
      const meta = el('span', 'forge-arsenal-meta');
      meta.append(el('span', 'forge-arsenal-name', { text: weapon.name }));
      const archInfo = ARCHETYPE_MAP[weapon.archetype];
      const srcTag = weapon.source === 'manual' ? 'MANUAL (no AI)' : 'AI';
      meta.append(
        el('span', 'forge-arsenal-sub', {
          text: `${archInfo ? archInfo.label : weapon.archetype} · ${srcTag}`,
        }),
      );
      const badge = el(
        'span',
        'forge-arsenal-badge',
        { text: equippedId === weapon.id ? 'EQUIPPED' : 'VIEW' },
      );
      if (equippedId === weapon.id) badge.classList.add('forge-arsenal-badge-eq');
      row.append(dot, meta, badge);
      row.addEventListener('click', () => {
        currentWeapon = weapon;
        renderWeaponCard(weapon);
        renderArsenal();
      });
      arsenalList.append(row);
    }
  }

  function renderWeaponCard(weapon) {
    resultSlot.innerHTML = '';
    const color = isSafeHex(weapon.color) ? weapon.color : '#ffb020';
    const archInfo = ARCHETYPE_MAP[weapon.archetype] || { label: weapon.archetype, icon: '⚔️' };
    const isManual = weapon.source === 'manual';

    const card = el('div', 'forge-card');
    card.style.setProperty('--forge-wc', color);

    const cardTop = el('div', 'forge-card-top');
    const sourceBadge = el(
      'span',
      isManual ? 'forge-badge forge-badge-manual' : 'forge-badge forge-badge-ai',
      { text: isManual ? 'MANUAL (no AI)' : 'AI FORGED · GEMINI' },
    );
    const archBadge = el('span', 'forge-badge forge-badge-arch', {
      text: `${archInfo.icon} ${archInfo.label.toUpperCase()}`,
    });
    cardTop.append(sourceBadge, archBadge);

    const weaponName = el('h3', 'forge-weapon-name', { text: weapon.name });
    const desc = el('p', 'forge-weapon-desc', { text: weapon.description || '' });

    const details = el('div', 'forge-details');

    const abilityRow = el('div', 'forge-detail-row');
    abilityRow.append(
      el('span', 'forge-detail-key', { text: 'ABILITY' }),
      el('span', 'forge-detail-val forge-detail-ability', { text: weapon.ability || 'BRO POWER' }),
    );

    const objectName = weapon.object && weapon.object.name ? weapon.object.name : 'Unknown';
    const confValue = weapon.object && typeof weapon.object.confidence === 'number'
      ? Math.round(weapon.object.confidence * 100)
      : null;
    const objectRow = el('div', 'forge-detail-row');
    const objValWrap = el('div', 'forge-object-val');
    objValWrap.append(
      el('span', 'forge-detail-val', {
        text: confValue !== null ? `${objectName} (${confValue}%)` : objectName,
      }),
    );
    if (confValue !== null) {
      const confTrack = el('div', 'forge-conf-track');
      const confFill = el('div', 'forge-conf-fill');
      confFill.style.width = `${Math.max(0, Math.min(100, confValue))}%`;
      confTrack.append(confFill);
      objValWrap.append(confTrack);
    }
    objectRow.append(el('span', 'forge-detail-key', { text: 'DETECTED OBJECT' }), objValWrap);

    const colorRow = el('div', 'forge-detail-row');
    const swatchWrap = el('div', 'forge-swatch-wrap');
    const swatch = el('span', 'forge-swatch');
    swatch.style.background = color;
    swatchWrap.append(swatch, el('code', 'forge-swatch-hex', { text: color.toUpperCase() }));
    colorRow.append(el('span', 'forge-detail-key', { text: 'COLOR' }), swatchWrap);

    details.append(abilityRow, objectRow, colorRow);

    if (weapon.object && Array.isArray(weapon.object.materials) && weapon.object.materials.length > 0) {
      const matRow = el('div', 'forge-detail-row');
      const matTags = el('div', 'forge-materials');
      for (const mat of weapon.object.materials.slice(0, 4)) {
        matTags.append(el('span', 'forge-material-tag', { text: mat }));
      }
      matRow.append(el('span', 'forge-detail-key', { text: 'MATERIALS' }), matTags);
      details.append(matRow);
    }

    const equipBtn = el('button', 'forge-btn forge-btn-equip', {
      type: 'button',
      text: equippedId === weapon.id ? '✓ EQUIPPED' : '⚔️ EQUIP',
    });
    if (equippedId === weapon.id) {
      equipBtn.classList.add('forge-btn-equipped');
    }
    equipBtn.addEventListener('click', () => {
      equippedId = weapon.id;
      equipBtn.textContent = '✓ EQUIPPED';
      equipBtn.classList.add('forge-btn-equipped');
      renderArsenal();
      if (typeof onEquip === 'function') {
        onEquip(weapon);
      }
    });

    card.append(cardTop, weaponName, desc, details, equipBtn);
    resultSlot.append(card);
  }

  function acceptWeapon(weapon) {
    currentWeapon = weapon;
    const existingIdx = arsenal.findIndex((w) => w.id === weapon.id);
    if (existingIdx !== -1) arsenal.splice(existingIdx, 1);
    arsenal.unshift(weapon);
    if (arsenal.length > 20) arsenal.pop();
    renderWeaponCard(weapon);
    renderArsenal();
  }

  async function handleFileSelection(file) {
    if (!file) return;
    setError('');
    setStatus('Preparing image…');
    try {
      const dataUrl = await downscaleImageToJpeg(file);
      selectedDataUrl = dataUrl;
      previewImg.src = dataUrl;
      previewFrame.classList.add('forge-has-image');
      forgeBtn.disabled = isBusy;
      setStatus('Ready to forge! Hit "Forge Weapon".');
    } catch (err) {
      selectedDataUrl = null;
      previewImg.removeAttribute('src');
      previewFrame.classList.remove('forge-has-image');
      forgeBtn.disabled = true;
      setStatus('');
      setError(err.message || 'Could not process image.');
    }
  }

  async function submitForge() {
    if (!selectedDataUrl || isBusy) return;
    setError('');
    setStatus('Sending object to Reality Forge AI…');
    setScanning(true);

    try {
      const res = await fetch('/api/forge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: selectedDataUrl }),
      });

      let payload = null;
      try {
        payload = await res.json();
      } catch {
        payload = null;
      }

      if (res.status === 503) {
        setStatus('');
        setError('AI not configured — use the manual forge below.');
        openManualFallback(true);
        return;
      }

      if (!res.ok) {
        setStatus('');
        setError((payload && payload.error) || `Forge failed (HTTP ${res.status}).`);
        return;
      }

      if (!payload || !payload.weapon) {
        setStatus('');
        setError('Server returned an unexpected response.');
        return;
      }

      acceptWeapon(payload.weapon);
      setStatus(`Forged "${payload.weapon.name}"! Click EQUIP to bring it into battle.`);
    } catch {
      setStatus('');
      setError('Network error while contacting the Reality Forge server.');
    } finally {
      setScanning(false);
    }
  }

  async function submitManualForge() {
    if (isBusy) return;
    setError('');
    setStatus('Forging manual weapon (no AI)…');
    setScanning(true);

    try {
      const res = await fetch('/api/forge/manual', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          archetype: manualArchSelect.value,
          name: manualNameInput.value.trim(),
        }),
      });

      let payload = null;
      try {
        payload = await res.json();
      } catch {
        payload = null;
      }

      if (!res.ok) {
        setStatus('');
        setError((payload && payload.error) || `Manual forge failed (HTTP ${res.status}).`);
        return;
      }

      if (!payload || !payload.weapon) {
        setStatus('');
        setError('Server returned an unexpected response.');
        return;
      }

      acceptWeapon(payload.weapon);
      setStatus(`Manual weapon "${payload.weapon.name}" ready (no AI).`);
    } catch {
      setStatus('');
      setError('Network error while forging manually.');
    } finally {
      setScanning(false);
    }
  }

  // Event bindings
  uploadBtn.addEventListener('click', () => uploadInput.click());
  cameraBtn.addEventListener('click', () => cameraInput.click());
  previewFrame.addEventListener('click', () => {
    if (!isBusy) uploadInput.click();
  });

  uploadInput.addEventListener('change', () => {
    handleFileSelection(uploadInput.files && uploadInput.files[0]);
    uploadInput.value = '';
  });
  cameraInput.addEventListener('change', () => {
    handleFileSelection(cameraInput.files && cameraInput.files[0]);
    cameraInput.value = '';
  });

  // Drag & drop support on preview frame
  previewFrame.addEventListener('dragover', (e) => {
    e.preventDefault();
    if (!isBusy) previewFrame.classList.add('forge-dragover');
  });
  previewFrame.addEventListener('dragleave', () => {
    previewFrame.classList.remove('forge-dragover');
  });
  previewFrame.addEventListener('drop', (e) => {
    e.preventDefault();
    previewFrame.classList.remove('forge-dragover');
    if (isBusy) return;
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    handleFileSelection(file);
  });

  forgeBtn.addEventListener('click', submitForge);
  manualSubmitBtn.addEventListener('click', submitManualForge);
  manualNameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      submitManualForge();
    }
  });
  manualToggle.addEventListener('click', () => {
    manualSection.classList.toggle('forge-manual-open');
  });
}
