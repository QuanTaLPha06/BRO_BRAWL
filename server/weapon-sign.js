// Stateless, tamper-proof weapon tokens so any server instance (e.g. on Vercel) can accept a forged weapon.
// token = base64url(json) + '.' + HMAC-SHA256(json). The client cannot alter it without breaking the signature,
// and stats still come only from server-side ARCHETYPES / WEAPON_ATTACKS.
const crypto = require('crypto');
const { ARCHETYPES } = require('./config');

const SECRET = process.env.WEAPON_SECRET
  || ((process.env.ANTHROPIC_API_KEY || process.env.GEMINI_API_KEY)
    ? crypto.createHash('sha256').update('bro-brawl-weapons:' + (process.env.ANTHROPIC_API_KEY || '') + (process.env.GEMINI_API_KEY || '')).digest('hex')
    : crypto.randomBytes(32).toString('hex'));

const mac = (s) => crypto.createHmac('sha256', SECRET).update(s).digest('base64url');

function signWeapon(w) {
  const body = Buffer.from(JSON.stringify({
    id: w.id, name: w.name, archetype: w.archetype, color: w.color, ability: w.ability,
    description: w.description, object: w.object, source: w.source,
  })).toString('base64url');
  return body + '.' + mac(body);
}

function verifyWeapon(token) {
  if (typeof token !== 'string' || token.length > 4000) return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const expect = mac(body);
  if (sig.length !== expect.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expect))) return null;
  try {
    const w = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!ARCHETYPES[w.archetype] || typeof w.id !== 'string') return null;
    return w;
  } catch { return null; }
}

module.exports = { signWeapon, verifyWeapon };
