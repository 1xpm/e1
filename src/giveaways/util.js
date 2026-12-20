const crypto = require('crypto');
const { MessageFlags } = require('discord.js');

const whisper = (content) => ({ content, flags: MessageFlags.Ephemeral });
const MAX_MS = 30 * 24 * 60 * 60 * 1000;
const UNITS = { s: 1, m: 60, h: 3600, d: 86400, w: 604800 };

// "90m", "2h", "1d 12h", "1w" -> milliseconds, or null when the text is not a duration.
function parseDuration(text) {
  const clean = String(text ?? '').toLowerCase().replace(/\s+/g, '');
  const parts = [...clean.matchAll(/(\d+)([smhdw])/g)];
  if (!parts.length || parts.map((p) => p[0]).join('') !== clean) return null;
  return parts.reduce((sum, [, n, unit]) => sum + Number(n) * UNITS[unit] * 1000, 0);
}

function shuffle(list) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const oneLine = (s) => String(s).replace(/\s+/g, ' ').trim();
const unix = (date) => Math.floor(new Date(date).getTime() / 1000);

module.exports = { whisper, MAX_MS, parseDuration, shuffle, oneLine, unix };
