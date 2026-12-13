const db = require('./db');
const erlc = require('./erlc');
const config = require('./config');
const { embed, list, md } = require('./ui');

const joinLine = (r) => `<t:${r.ts}:T> **${md(erlc.playerName(r.player))}** ${r.joined ? 'joined' : 'left'}`;
const killLine = (r) =>
  `<t:${r.ts}:T> **${md(erlc.playerName(r.killer))}** killed **${md(erlc.playerName(r.killed))}**`;

async function post(client, channelId, title, lines) {
  if (!channelId || !lines.length) return;
  try {
    const channel = await client.channels.fetch(channelId);
    await channel.send({ embeds: [embed(title, list(lines, ''))] });
  } catch (e) {
    console.error(`Could not post ${title}: ${e.message}`);
  }
}

function startPolling(client) {
  // Older entries are saved but not posted, so a fresh deploy does not flood the channels.
  const since = Math.floor(Date.now() / 1000) - 120;

  const poll = async () => {
    try {
      const s = await erlc.snapshot();
      const joins = [];
      const kills = [];
      for (const l of [...(s.JoinLogs ?? [])].sort((a, b) => a.Timestamp - b.Timestamp)) {
        const [row] = await db.query(
          'INSERT INTO join_logs (player, joined, ts) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING *',
          [l.Player, l.Join, l.Timestamp],
        );
        if (row && l.Timestamp >= since) joins.push(joinLine(row));
      }
      for (const l of [...(s.KillLogs ?? [])].sort((a, b) => a.Timestamp - b.Timestamp)) {
        const [row] = await db.query(
          'INSERT INTO kill_logs (killer, killed, ts) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING *',
          [l.Killer, l.Killed, l.Timestamp],
        );
        if (row && l.Timestamp >= since) kills.push(killLine(row));
      }
      await post(client, config.joinChannel, 'Join and leave log', joins);
      await post(client, config.killChannel, 'Kill log', kills);
    } catch (e) {
      console.error('Log poll failed:', e.message);
    }
    setTimeout(poll, 30_000);
  };
  poll();
}

module.exports = { startPolling, joinLine, killLine };
