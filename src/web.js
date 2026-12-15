const crypto = require('crypto');
const express = require('express');
const config = require('./config');
const db = require('./db');
const erlc = require('./erlc');
const discordStats = require('./discordStats');

const SESSION_MS = 12 * 60 * 60 * 1000;
const hmac = (s) => crypto.createHmac('sha256', config.password).update(s).digest('hex');
const same = (a, b) => crypto.timingSafeEqual(Buffer.from(hmac(a)), Buffer.from(hmac(b)));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const loggedIn = (req) => {
  const token = /(?:^|;\s*)session=([^;]+)/.exec(req.headers.cookie || '')?.[1] ?? '';
  const [expires, sig] = token.split('.');
  return Boolean(sig) && Number(expires) > Date.now() && same(sig, hmac(expires));
};

const page = (body) => `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Liberty County dispatch</title>
<link href="https://fonts.googleapis.com/css2?family=Overpass:wght@400;700;800&display=swap" rel="stylesheet">
<style>
:root{color-scheme:light dark;--bg:#eef1f0;--panel:#fff;--ink:#17222b;--line:#c9d1ce;--sign:#0f6b42}
@media (prefers-color-scheme:dark){:root{--bg:#121a21;--panel:#1b2630;--ink:#e8eeec;--line:#34434f}}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 Overpass,system-ui,sans-serif}
main{max-width:960px;margin:auto;padding:20px}
.sign{background:var(--sign);color:#fff;border:3px solid #fff;outline:4px solid var(--sign);border-radius:10px;padding:16px 22px;margin:8px 4px 28px}
.sign h1{margin:0;font-size:1.8rem;font-weight:800}.sign p{margin:4px 0 0}
.grid{display:grid;gap:18px;grid-template-columns:repeat(auto-fit,minmax(280px,1fr))}
section{background:var(--panel);border-top:4px solid var(--sign);padding:4px 16px 12px;overflow-x:auto}
h2{font-size:1.1rem}ul{list-style:none;margin:0;padding:0}li{padding:6px 0;border-bottom:1px solid var(--line);overflow-wrap:anywhere}
input,button{font:inherit;padding:10px 14px;border-radius:6px;border:1px solid var(--line)}
button{background:var(--sign);color:#fff;border:0;cursor:pointer;font-weight:700}
</style></head><body><main>${body}</main></body></html>`;

const loginPage = (msg = '') => page(`<div class="sign"><h1>Liberty County dispatch</h1><p>Staff sign-in</p></div>
<form method="post" action="/login"><p><label>Dashboard password<br><input type="password" name="password" required autofocus></label></p>
<p>${esc(msg)}</p><button>Sign in</button></form>`);

const section = (title, items, empty) =>
  `<section><h2>${esc(title)}</h2><ul>${(items.length ? items : [empty]).map((x) => `<li>${esc(x)}</li>`).join('')}</ul></section>`;
const time = (ts) => new Date(Number(ts) * 1000).toISOString().slice(11, 19);

module.exports = function startWeb(client) {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.urlencoded({ extended: false, limit: '2kb' }));
  const attempts = new Map();

  app.get('/health', (req, res) => res.send('ok'));
  app.get('/login', (req, res) => res.send(loginPage()));
  app.post('/login', (req, res) => {
    const now = Date.now();
    let a = attempts.get(req.ip);
    if (!a || now > a.reset) a = { count: 0, reset: now + 15 * 60 * 1000 };
    attempts.set(req.ip, a);
    if (++a.count > 10) return res.status(429).send(loginPage('Too many attempts. Wait 15 minutes.'));
    if (!same(String(req.body.password ?? ''), config.password)) {
      return res.status(401).send(loginPage('Wrong password. Try again.'));
    }
    attempts.delete(req.ip);
    const expires = String(now + SESSION_MS);
    res.cookie('session', `${expires}.${hmac(expires)}`, {
      httpOnly: true, sameSite: 'strict', secure: req.secure, maxAge: SESSION_MS,
    });
    res.redirect('/');
  });

  app.get('/', async (req, res) => {
    if (!loggedIn(req)) return res.redirect('/login');
    res.set('Cache-Control', 'no-store');
    try {
      const [server, stats, joins, kills, tickets, polls] = await Promise.all([
        erlc.snapshot().catch((e) => ({ error: e.message })),
        client.isReady() ? discordStats(client).catch(() => null) : null,
        db.query('SELECT * FROM join_logs ORDER BY ts DESC LIMIT 15'),
        db.query('SELECT * FROM kill_logs ORDER BY ts DESC LIMIT 15'),
        db.query("SELECT * FROM tickets WHERE status='open' ORDER BY id DESC LIMIT 20"),
        db.query(`SELECT p.id, p.status, p.needed, count(v.*) FILTER (WHERE v.attending) AS yes
          FROM ssu_polls p LEFT JOIN ssu_votes v ON v.poll_id=p.id GROUP BY p.id ORDER BY p.id DESC LIMIT 5`),
      ]);
      const name = erlc.playerName;
      const head = server.error
        ? `<div class="sign"><h1>Server unavailable</h1><p>${esc(server.error)}</p></div>`
        : `<div class="sign"><h1>${esc(server.Name)}</h1><p>${server.CurrentPlayers} of ${server.MaxPlayers} players, ${server.Queue?.length ?? 0} in queue. Join code ${esc(server.JoinKey)}</p></div>`;
      res.send(page(`${head}<div class="grid">
        ${section('Players', (server.Players ?? []).map((p) => `${name(p.Player)}, ${p.Team}`), 'No players')}
        ${section('Discord', stats ? [`Members: ${stats.members}`, `Online: ${stats.online}`, `Boosts: ${stats.boosts}`, `Channels: ${stats.channels}`, `Roles: ${stats.roles}`] : [], 'Discord stats unavailable')}
        ${section('Joins and leaves (UTC)', joins.map((r) => `${time(r.ts)} ${name(r.player)} ${r.joined ? 'joined' : 'left'}`), 'No logs yet')}
        ${section('Kills (UTC)', kills.map((r) => `${time(r.ts)} ${name(r.killer)} killed ${name(r.killed)}`), 'No logs yet')}
        ${section('Open tickets', tickets.map((t) => (t.type === 'staff' ? `#${t.id} Staff report (private)` : `#${t.id} ${t.type}, ${t.username}: ${t.reason}`) + (t.claimed_name ? ` [claimed by ${t.claimed_name}]` : ' [unclaimed]')), 'No open tickets')}
        ${section('SSU votes', polls.map((p) => `#${p.id} ${p.status}, ${p.yes}/${p.needed}`), 'No votes yet')}
      </div><form method="post" action="/logout"><p><button>Sign out</button></p></form>`));
    } catch (e) {
      console.error('Dashboard error:', e.message);
      res.status(500).send(page('<p>The dashboard could not load. Check the deploy logs.</p>'));
    }
  });
  app.post('/logout', (req, res) => res.clearCookie('session').redirect('/login'));

  return app.listen(config.port, () => console.log(`Dashboard listening on port ${config.port}`));
};
