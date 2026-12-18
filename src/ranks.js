const { EmbedBuilder } = require('discord.js');
const config = require('./config');
const db = require('./db');
const rolesync = require('./rolesync');
const { whisper } = require('./ui');

const COLOR = 0x565eab;
const WORDS = { promote: ['Promotion', 'promoted'], demote: ['Demotion', 'demoted'] };

// kind is 'promote' or 'demote'. "rank" is the role to give, "previous_rank" the role to remove.
async function change(i, kind) {
  await i.deferReply(whisper());
  const [title, verb] = WORDS[kind];
  const user = i.options.getUser('user', true);
  const reason = i.options.getString('reason', true);
  const role = (name) => {
    const r = i.options.getRole(name);
    return r ? i.guild.roles.cache.get(r.id) ?? null : null;
  };
  const gain = role('rank');
  const lose = role('previous_rank');
  const fail = (text) => i.editReply(text);

  if (!gain && !lose) return fail('Choose a rank to give, a previous rank to remove, or both.');
  if (gain && lose && gain.id === lose.id) return fail('The new rank and the previous rank are the same role.');
  if (user.bot) return fail('You cannot change the rank of a bot.');
  const owner = i.guild.ownerId === i.user.id;
  if (user.id === i.user.id && !owner) return fail('You cannot change your own rank.');
  const member = await i.guild.members.fetch(user.id).catch(() => null);
  if (!member) return fail('That person is not in this server.');

  // Staff can only manage ranks, and people, below their own highest role.
  const mine = i.member.roles.highest.position;
  const botTop = i.guild.members.me.roles.highest.position;
  for (const r of [gain, lose].filter(Boolean)) {
    if (r.managed || r.id === i.guild.id) return fail(`${r} cannot be given or removed.`);
    if (r.position >= botTop) return fail(`I cannot manage ${r}. Move my role above it in Server Settings.`);
    if (!owner && r.position >= mine) return fail(`You can only manage ranks below your own highest role. ${r} is not below it.`);
  }
  if (!owner && member.roles.highest.position >= mine) return fail('You cannot change the rank of someone at or above your own rank.');
  if (gain && !lose && member.roles.cache.has(gain.id)) return fail(`${user} already has ${gain}.`);
  if (lose && !member.roles.cache.has(lose.id)) return fail(`${user} does not have ${lose}, so it cannot be removed.`);

  const audit = `${title} by ${i.user.username}: ${reason}`.slice(0, 512);
  try {
    if (gain) await member.roles.add(gain, audit);
    if (lose) await member.roles.remove(lose, audit);
  } catch (e) {
    console.error(`${title} failed:`, e.message);
    return fail('I could not change their roles. Check that I have Manage Roles and that my role is above the ranks.');
  }

  db.query(
    'INSERT INTO rank_changes (guild_id, user_id, kind, gained, lost, reason, by_id) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [i.guildId, user.id, kind, gain?.name ?? null, lose?.name ?? null, reason, i.user.id],
  ).catch((e) => console.error('Could not save rank change:', e.message));

  const fields = [
    { name: 'New rank', value: gain ? gain.name : 'None', inline: true },
    { name: 'Previous rank', value: lose ? lose.name : 'None', inline: true },
    { name: 'Reason', value: reason.slice(0, 1024) },
  ];
  let dmSent = true;
  try {
    await user.send({ embeds: [new EmbedBuilder().setColor(COLOR).setTitle(title)
      .setDescription(`You have been ${verb} in **${i.guild.name}**.`).addFields(fields)
      .setFooter({ text: i.guild.name }).setTimestamp()] });
  } catch {
    dmSent = false;
  }

  const logId = config.promoLogs[i.guildId];
  if (logId) {
    try {
      const channel = await i.client.channels.fetch(logId);
      await channel.send({ embeds: [new EmbedBuilder().setColor(COLOR).setTitle(title).addFields(
        { name: 'Member', value: `${user}`, inline: true },
        { name: 'Actioned by', value: `${i.user}`, inline: true },
        ...fields,
        { name: 'DM sent', value: dmSent ? 'Yes' : 'No, their DMs are closed', inline: true },
      ).setTimestamp()], allowedMentions: { parse: [] } });
    } catch (e) {
      console.error('Could not post to the promotion log:', e.message);
    }
  }

  // Promotions and demotions in the LFB server also update the matching main-server roles.
  let synced = false;
  if (i.guildId === config.lfbGuildId && rolesync.enabled()) {
    synced = await rolesync.syncUser(i.client, user.id).then(() => true).catch((e) => {
      console.error('Role sync after rank change failed:', e.message);
      return false;
    });
  }

  await i.editReply([
    `${title} complete for ${user}.` + (gain ? ` New rank: ${gain}.` : '') + (lose ? ` Removed: ${lose}.` : ''),
    dmSent ? 'They were sent a DM with the reason.' : 'I could not DM them because their DMs are closed.',
    synced ? 'Their main server roles were updated.' : '',
  ].filter(Boolean).join('\n'));
}

module.exports = { change };
