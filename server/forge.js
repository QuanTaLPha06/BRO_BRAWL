// Reality Forge backend: Gemini vision object-to-weapon generator + manual fallback.
// The AI may ONLY describe the detected object and pick cosmetic weapon fields + one archetype.
// All combat stats live in server/config.js and are NEVER accepted from the AI or client.
const crypto = require('crypto');

const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_WEAPONS = 500;
const RATE_LIMIT_MAX = 6;
const RATE_LIMIT_WINDOW_MS = 60_000;
const GEMINI_TIMEOUT_MS = 20_000;
const DEFAULT_MODEL = 'gemini-2.5-flash';
const DEFAULT_COLOR = '#ffb020';
const MIN_CONFIDENCE = 0.35;

const VALID_ARCHETYPES = [
  'heavy_melee',
  'light_melee',
  'projectile',
  'energy',
  'sonic',
  'shield',
  'gravity',
  'precision',
];
const ARCHETYPE_SET = new Set(VALID_ARCHETYPES);

const ARCHETYPE_ALIASES = [
  { archetype: 'heavy_melee', terms: ['heavy', 'hammer', 'mace', 'club', 'bat', 'axe', 'maul', 'blunt', 'crush', 'greatsword', 'wrench', 'mallet'] },
  { archetype: 'projectile', terms: ['projectile', 'throw', 'ranged', 'launcher', 'spray', 'bottle', 'shoe', 'ball', 'dart', 'bow', 'sling', 'gun', 'blaster', 'boomerang'] },
  { archetype: 'energy', terms: ['energy', 'laser', 'plasma', 'beam', 'electric', 'volt', 'neon', 'lamp', 'screen', 'phone', 'charger', 'torch', 'flashlight', 'light', 'cannon', 'battery'] },
  { archetype: 'sonic', terms: ['sonic', 'sound', 'acoustic', 'speaker', 'headphone', 'drum', 'guitar', 'horn', 'bell', 'whistle', 'mic', 'radio', 'music', 'wave', 'bass'] },
  { archetype: 'shield', terms: ['shield', 'guard', 'barrier', 'armor', 'lid', 'tray', 'book', 'bag', 'backpack', 'pillow', 'cushion', 'pan', 'umbrella', 'defend', 'block'] },
  { archetype: 'gravity', terms: ['gravity', 'vortex', 'void', 'black', 'magnet', 'vacuum', 'orb', 'globe', 'mug', 'cup', 'bowl', 'jar', 'pull', 'orbit', 'well'] },
  { archetype: 'precision', terms: ['precision', 'sniper', 'needle', 'pen', 'pencil', 'stylus', 'ruler', 'scissor', 'chopstick', 'needle', 'lance', 'spear', 'rapier', 'pointer', 'laser_pointer', 'tool', 'exact'] },
  { archetype: 'light_melee', terms: ['light', 'melee', 'blade', 'sword', 'dagger', 'knife', 'fork', 'spoon', 'wand', 'stick', 'fast', 'agile', 'quick'] },
];

const DEFAULT_MANUAL_NAMES = {
  heavy_melee: 'HEAVY BRAWL HAMMER',
  light_melee: 'STREET STRIKER BLADE',
  projectile: 'CHAOS THROWER',
  energy: 'NEON PULSE CANNON',
  sonic: 'BOOMBOX BLASTER',
  shield: 'IRON AEGIS LID',
  gravity: 'VOID VORTEX ORB',
  precision: 'DEADEYE STYLET',
};

const DEFAULT_MANUAL_ABILITIES = {
  heavy_melee: 'CRUSHING SLAM',
  light_melee: 'QUICK SLASH',
  projectile: 'TRICK TOSS',
  energy: 'ARC BURST',
  sonic: 'BASS DROP',
  shield: 'BRO BLOCK',
  gravity: 'ORBIT PULL',
  precision: 'PINPOINT JAB',
};

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    object: {
      type: 'OBJECT',
      properties: {
        name: { type: 'STRING', description: 'Short name of the main everyday object, or empty if none is clear' },
        confidence: { type: 'NUMBER', description: 'Confidence from 0 to 1 that a clear physical object is identified' },
        materials: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Up to 4 likely materials' },
        shape: { type: 'STRING', description: 'Brief geometric shape description' },
      },
      required: ['name', 'confidence', 'materials', 'shape'],
    },
    weapon: {
      type: 'OBJECT',
      properties: {
        name: { type: 'STRING', description: 'Fun 1-3 word weapon name, A-Z 0-9 and spaces only, uppercase, max 24 chars' },
        archetype: { type: 'STRING', enum: VALID_ARCHETYPES },
        ability: { type: 'STRING', description: 'Short playful ability name, max 32 chars' },
        description: { type: 'STRING', description: 'One punchy, non-graphic sentence describing the weapon, max 140 chars' },
        color: { type: 'STRING', description: 'Dominant hex color as #rrggbb' },
      },
      required: ['name', 'archetype', 'ability', 'description', 'color'],
    },
  },
  required: ['object', 'weapon'],
};

const FORGE_PROMPT = `You are the Reality Forge for the cartoonish 3D fighting game Bro Brawl.
Identify the main physical everyday object in the photo and turn it into a playful, non-graphic fictional brawler weapon.
Choose the single best archetype from this exact list:
- heavy_melee: bulky, heavy, blunt items (hammers, bricks, laptops, dumbbells, big mugs)
- light_melee: small, agile handheld items (spoons, toothbrushes, rulers, keys, remotes)
- projectile: items meant to toss, spray, or launch (bottles, cans, balls, shoes, staplers)
- energy: electronics, lights, screens, or glowing gadgets (phones, lamps, chargers, mice)
- sonic: audio or musical objects (headphones, speakers, bells, whistles, guitars)
- shield: flat, protective, or soft blocking objects (books, lids, bags, pillows, pans, umbrellas)
- gravity: round, hollow, or suction-like objects (bowls, globes, tape rolls, jars, vacuums)
- precision: thin, pointed, or fine-control tools (pens, pencils, tweezers, scissors, pointers)

Rules:
- Report your honest confidence (0 to 1). If no clear single object is visible, or the image is unsafe/blurry/blank, set object.confidence below 0.2 and object.name to "".
- Never include damage, cooldowns, speeds, or any numeric combat stats.
- Keep weapon.name uppercase using only A-Z, 0-9, and spaces (max 24 chars).
- Keep weapon.ability max 32 chars and weapon.description max 140 chars.
- weapon.color must be a #rrggbb hex string matching the object's dominant color.`;

// In-memory weapon registry (capped at MAX_WEAPONS, FIFO eviction)
const weapons = new Map();

// In-memory per-IP sliding window rate limiter
const rateBuckets = new Map();

function isRateLimited(ip) {
  const key = String(ip || 'unknown');
  const now = Date.now();
  const cutoff = now - RATE_LIMIT_WINDOW_MS;
  const recent = (rateBuckets.get(key) || []).filter((ts) => ts > cutoff);
  if (recent.length >= RATE_LIMIT_MAX) {
    rateBuckets.set(key, recent);
    return true;
  }
  recent.push(now);
  rateBuckets.set(key, recent);

  // Light opportunistic cleanup so the map cannot grow unbounded
  if (rateBuckets.size > 1000) {
    for (const [bucketKey, timestamps] of rateBuckets) {
      const alive = timestamps.filter((ts) => ts > cutoff);
      if (alive.length === 0) rateBuckets.delete(bucketKey);
      else rateBuckets.set(bucketKey, alive);
    }
  }
  return false;
}

function storeWeapon(data) {
  const id = crypto.randomUUID();
  const weapon = {
    id,
    name: data.name,
    archetype: data.archetype,
    color: data.color,
    ability: data.ability,
    description: data.description,
    object: {
      name: data.object.name,
      confidence: data.object.confidence,
      materials: data.object.materials,
    },
    source: data.source,
  };
  weapons.set(id, weapon);
  while (weapons.size > MAX_WEAPONS) {
    const oldestKey = weapons.keys().next().value;
    weapons.delete(oldestKey);
  }
  return weapon;
}

function getWeapon(id) {
  if (typeof id !== 'string' || !id) return null;
  return weapons.get(id) || null;
}

function sanitizeText(value, maxLen) {
  return String(value ?? '')
    .replace(/[\u0000-\u001F\u007F<>\\`{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function sanitizeWeaponName(value) {
  return String(value ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 24);
}

function sanitizeColor(value) {
  const str = String(value ?? '').trim();
  return /^#[0-9a-f]{6}$/i.test(str) ? str.toLowerCase() : DEFAULT_COLOR;
}

function coerceArchetype(value) {
  const raw = String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (ARCHETYPE_SET.has(raw)) return raw;
  for (const entry of ARCHETYPE_ALIASES) {
    if (entry.terms.some((term) => raw.includes(term))) {
      return entry.archetype;
    }
  }
  return 'light_melee';
}

function parseImageDataUrl(input) {
  if (typeof input !== 'string') {
    return { error: 'Missing image data URL (expected JPEG, PNG, or WebP).' };
  }
  const match = /^data:([^;,]+);base64,([A-Za-z0-9+/=\s]+)$/.exec(input.trim());
  if (!match) {
    return { error: 'Invalid image format. Send a base64 data URL (JPEG, PNG, or WebP).' };
  }
  const mime = match[1].toLowerCase();
  if (!ALLOWED_MIME.has(mime)) {
    return { error: 'Unsupported image type. Allowed types: JPEG, PNG, WebP.' };
  }
  const data = match[2].replace(/\s+/g, '');
  if (!data || data.length % 4 === 1) {
    return { error: 'Invalid base64 image payload.' };
  }
  const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
  const decodedBytes = Math.floor((data.length * 3) / 4) - padding;
  if (decodedBytes <= 0) {
    return { error: 'Image payload is empty.' };
  }
  if (decodedBytes > MAX_IMAGE_BYTES) {
    return { error: 'Image exceeds the 4 MB size limit.' };
  }
  return { mime, data };
}

async function callGeminiVision({ mime, data }) {
  const apiKey = process.env.GEMINI_API_KEY;
  const model = (process.env.GEMINI_MODEL || DEFAULT_MODEL).trim() || DEFAULT_MODEL;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: FORGE_PROMPT },
              { inline_data: { mime_type: mime, data } },
            ],
          },
        ],
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: RESPONSE_SCHEMA,
          temperature: 0.7,
        },
      }),
    });

    if (!response.ok) {
      const status = response.status;
      const msg = status === 429
        ? 'AI forge quota reached. Try again in a moment.'
        : `AI service error (HTTP ${status}).`;
      const err = new Error(msg);
      err.status = status;
      throw err;
    }

    const payload = await response.json();
    const text = payload?.candidates?.[0]?.content?.parts
      ?.map((part) => (typeof part.text === 'string' ? part.text : ''))
      .join('') || '';
    if (!text) {
      throw new Error('AI returned an empty response.');
    }
    return JSON.parse(text);
  } finally {
    clearTimeout(timeout);
  }
}

function forgeRouter(express) {
  const router = express.Router();
  router.use(express.json({ limit: '6mb' }));

  router.post('/api/forge', async (req, res) => {
    if (isRateLimited(req.ip)) {
      return res.status(429).json({ error: 'Rate limit exceeded. Max 6 requests per minute.' });
    }

    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({ error: 'AI forge not configured', manualAvailable: true });
    }

    const parsed = parseImageDataUrl(req.body && req.body.image);
    if (parsed.error) {
      return res.status(400).json({ error: parsed.error });
    }

    let aiResult;
    try {
      aiResult = await callGeminiVision(parsed);
    } catch (err) {
      const message = err && err.name === 'AbortError'
        ? 'AI forge timed out after 20 seconds. Try again.'
        : (err && err.message) || 'AI forge failed.';
      console.error('[forge] Gemini request failed:', message);
      return res.status(502).json({ error: message });
    }

    if (!aiResult || typeof aiResult !== 'object') {
      return res.status(502).json({ error: 'AI returned an invalid response.' });
    }

    const rawObj = aiResult.object && typeof aiResult.object === 'object' ? aiResult.object : {};
    const rawWpn = aiResult.weapon && typeof aiResult.weapon === 'object' ? aiResult.weapon : {};

    const objectName = sanitizeText(rawObj.name, 40);
    const rawConfidence = Number(rawObj.confidence);
    const confidence = Number.isFinite(rawConfidence)
      ? Math.max(0, Math.min(1, rawConfidence))
      : 0;

    if (!objectName || confidence < MIN_CONFIDENCE) {
      return res.status(422).json({ error: "Couldn't identify an object, try a clearer photo" });
    }

    const materials = Array.isArray(rawObj.materials)
      ? rawObj.materials.slice(0, 4).map((m) => sanitizeText(m, 24)).filter(Boolean)
      : [];

    const archetype = coerceArchetype(rawWpn.archetype);
    const weapon = storeWeapon({
      name: sanitizeWeaponName(rawWpn.name) || 'MYSTERY WEAPON',
      archetype,
      color: sanitizeColor(rawWpn.color),
      ability: sanitizeText(rawWpn.ability, 32) || DEFAULT_MANUAL_ABILITIES[archetype],
      description: sanitizeText(rawWpn.description, 140) || `Forged from a real-world ${objectName.toLowerCase()}.`,
      object: {
        name: objectName,
        confidence: Math.round(confidence * 100) / 100,
        materials,
      },
      source: 'gemini',
    });

    return res.json({ weapon });
  });

  router.post('/api/forge/manual', (req, res) => {
    if (isRateLimited(req.ip)) {
      return res.status(429).json({ error: 'Rate limit exceeded. Max 6 requests per minute.' });
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const requestedArchetype = String(body.archetype ?? '').trim().toLowerCase();
    if (!ARCHETYPE_SET.has(requestedArchetype)) {
      return res.status(400).json({ error: 'Invalid archetype. Choose one of the 8 valid archetypes.' });
    }

    const name = sanitizeWeaponName(body.name) || DEFAULT_MANUAL_NAMES[requestedArchetype];
    const color = sanitizeColor(body.color);

    const weapon = storeWeapon({
      name,
      archetype: requestedArchetype,
      color,
      ability: DEFAULT_MANUAL_ABILITIES[requestedArchetype],
      description: 'Manually forged weapon (no AI used). Combat stats come from fixed archetype modifiers.',
      object: {
        name: 'Manual Entry',
        confidence: null,
        materials: [],
      },
      source: 'manual',
    });

    return res.json({ weapon });
  });

  return router;
}

module.exports = { forgeRouter, getWeapon };
