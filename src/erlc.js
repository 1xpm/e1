const config = require('./config');

const URL = 'https://api.erlc.gg/v2/server?Players=true&Queue=true&JoinLogs=true&KillLogs=true&Vehicles=true';
const CACHE_MS = 15_000;
let cache = null;
let pending = null;
let blockedUntil = 0;

async function request() {
  if (Date.now() < blockedUntil) throw new Error('ER:LC rate limit reached. Try again shortly.');
  const res = await fetch(URL, {
    headers: { 'server-key': config.erlcKey },
    signal: AbortSignal.timeout(10_000),
  });
  const body = await res.json().catch(() => ({}));
  if (res.status === 429) {
    blockedUntil = Date.now() + (Number(body.retry_after) || 5) * 1000;
    throw new Error('ER:LC rate limit reached. Try again shortly.');
  }
  if (res.status === 403) throw new Error('ER:LC rejected the server key. Check ERLC_SERVER_KEY.');
  if (!res.ok) {
    const error = new Error(body.message || body.error || `ER:LC API error (HTTP ${res.status})`);
    error.status = res.status;
    throw error;
  }
  cache = { at: Date.now(), data: body };
  return body;
}

// One shared, cached snapshot keeps the bot well inside the API rate limits.
function snapshot() {
  if (cache && Date.now() - cache.at < CACHE_MS) return Promise.resolve(cache.data);
  pending ??= request().finally(() => { pending = null; });
  return pending;
}

// "Name:12345" -> "Name"
const playerName = (s = '') => (s.includes(':') ? s.slice(0, s.lastIndexOf(':')) : s);

async function robloxNames(ids) {
  if (!ids.length) return [];
  try {
    const res = await fetch('https://users.roblox.com/v1/users', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ userIds: ids.slice(0, 100), excludeBannedUsers: false }),
      signal: AbortSignal.timeout(8000),
    });
    const { data = [] } = await res.json();
    const names = new Map(data.map((u) => [u.id, u.name]));
    return ids.map((id) => names.get(id) || `User ${id}`);
  } catch {
    return ids.map((id) => `User ${id}`);
  }
}

module.exports = { snapshot, playerName, robloxNames };
