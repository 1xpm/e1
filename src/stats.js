const { ChannelType, PermissionFlagsBits: P } = require('discord.js');
const config = require('./config');
const db = require('./db');
const erlc = require('./erlc');
const { whisper } = require('./ui');

// Discord allows only two renames per channel every 10 minutes.
const EVERY_MS = 10 * 60_000;
const KEYS = ['members', 'boosts', 'code', 'ingame', 'queue'];

// A missing key means "leave that channel's name as it is".
async function names(client) {
  const guild = await client.guilds.fetch({ guild: config.guildId, withCounts: true, force: true });
  const out = {
    members: `👤・Members: ${guild.approximateMemberCount}`,
    boosts: `🌸・Boosts: ${guild.premiumSubscriptionCount ?? 0}`,
  };
  try {
    const s = await erlc.snapshot();
    out.code = `👮・ER:LC Code: ${s.JoinKey || 'none'}`;
    out.ingame = `🎮・In Game: ${s.CurrentPlayers}/${s.MaxPlayers}`;
    out.queue = `⏳・In Queue: ${s.Queue?.length ?? 0}`;
  } catch (e) {
    if (e.status === 422) { // no players in the server
      out.ingame = '🎮・In Game: 0';
      out.queue = '⏳・In Queue: 0';
    } else console.error('Stats channels:', e.message);
  }
  return out;
}

const saved = async () => Object.fromEntries(
  (await db.query("SELECT name, channel_id FROM panels WHERE name LIKE 'stat:%'")).map((r) => [r.name.slice(5), r.channel_id]));

const save = (key, id) => db.query(
  `INSERT INTO panels (name, channel_id, message_id) VALUES ($1,$2,'')
   ON CONFLICT (name) DO UPDATE SET channel_id=$2`, [`stat:${key}`, id]);

async function setup(i) {
  await i.deferReply(whisper());
  const ids = await saved();
  const current = await names(i.client);
  const channels = await i.guild.channels.fetch();
  const overwrites = [
    { id: i.guild.roles.everyone.id, allow: [P.ViewChannel], deny: [P.Connect] },
    { id: i.client.user.id, allow: [P.ViewChannel, P.Connect, P.ManageChannels] },
  ];
  let category = channels.get(ids.category);
  if (!category) {
    category = await i.guild.channels.create({ name: 'Server Info', type: ChannelType.GuildCategory, position: 0 });
    await save('category', category.id);
  }
  for (const key of KEYS) {
    if (channels.has(ids[key])) continue;
    const channel = await i.guild.channels.create({
      name: current[key] ?? `${key}: loading`,
      type: ChannelType.GuildVoice,
      parent: category.id,
      permissionOverwrites: overwrites,
    });
    await save(key, channel.id);
  }
  await i.editReply('Server Info channels are ready. They update every 10 minutes.');
}

function start(client) {
  const update = async () => {
    try {
      const ids = await saved();
      if (KEYS.some((k) => ids[k])) {
        const current = await names(client);
        for (const key of KEYS) {
          if (!ids[key] || !current[key]) continue;
          try {
            const channel = await client.channels.fetch(ids[key]);
            if (channel.name !== current[key]) await channel.setName(current[key]);
          } catch (e) {
            console.error(`Could not update ${key} channel:`, e.message);
          }
        }
      }
    } catch (e) {
      console.error('Stats update failed:', e.message);
    }
    setTimeout(update, EVERY_MS);
  };
  update();
}

module.exports = { setup, start };
