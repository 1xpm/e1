const fs = require('fs');
const path = require('path');
const { AttachmentBuilder, EmbedBuilder } = require('discord.js');
const config = require('./config');
const db = require('./db');
const rolesync = require('./rolesync');
const { md, whisper } = require('./ui');

const COLOR = 0x565eab;
const NOTICE_LOGO = path.join(__dirname, '..', 'assets', 'notice-logo.png');

// One shared flow for promotions, demotions and strikes. The options name the role to give and the role to remove.
const KINDS = {
  promote: {
    title: 'Promotion', done: 'Promotion complete', verb: 'promoted',
    opening: '**Congratulations!** ',
    closing: 'Well done, and thank you for your hard work and dedication. We are proud to have you on the team. ' +
      'Be aware, this action was logged as a promotion.',
    give: 'rank', take: 'previous_rank', giveLabel: 'New rank', takeLabel: 'Previous rank', noun: 'rank', by: 'Promoted by',
  },
  demote: {
    title: 'Demotion', done: 'Demotion complete', verb: 'demoted',
    closing: 'Be aware, this action was logged as a demotion.',
    give: 'rank', take: 'previous_rank', giveLabel: 'New rank', takeLabel: 'Previous rank', noun: 'rank', by: 'Demoted by',
  },
  strike: {
    title: 'Strike', done: 'Strike issued', verb: 'issued a strike',
    closing: 'Be aware, this action was logged as a strike. Further breaches may lead to more serious action.',
    give: 'strike', take: 'previous_strike', giveLabel: 'Strike', takeLabel: 'Previous strike', noun: 'strike role', by: 'Striked by',
  },
};

async function change(i, kind) {
  await i.deferReply(whisper());
  const k = KINDS[kind];
  const user = i.options.getUser('user', true);
  const reason = i.options.getString('reason', true);
  const role = (name) => {
    const r = i.options.getRole(name);
    return r ? i.guild.roles.cache.get(r.id) ?? null : null;
  };
  const gain = role(k.give);
  const lose = role(k.take);
  const fail = (text) => i.editReply(text);

  if (!gain && !lose) return fail(`Choose a ${k.noun} to give, a previous ${k.noun} to remove, or both.`);
  if (gain && lose && gain.id === lose.id) return fail(`The new ${k.noun} and the previous ${k.noun} are the same role.`);
  if (user.bot) return fail(`You cannot change the ${k.noun} of a bot.`);
  const owner = i.guild.ownerId === i.user.id;
  if (user.id === i.user.id && !owner) return fail(`You cannot change your own ${k.noun}.`);
  const member = await i.guild.members.fetch(user.id).catch(() => null);
  if (!member) return fail('That person is not in this server.');

  // Staff can only manage roles, and people, below their own highest role.
  const mine = i.member.roles.highest.position;
  const botTop = i.guild.members.me.roles.highest.position;
  for (const r of [gain, lose].filter(Boolean)) {
    if (r.managed || r.id === i.guild.id) return fail(`${r} cannot be given or removed.`);
    if (r.position >= botTop) return fail(`I cannot manage ${r}. Move my role above it in Server Settings.`);
    if (!owner && r.position >= mine) return fail(`You can only manage roles below your own highest role. ${r} is not below it.`);
  }
  if (!owner && member.roles.highest.position >= mine) return fail('You cannot change the roles of someone at or above your own rank.');
  if (gain && !lose && member.roles.cache.has(gain.id)) return fail(`${user} already has ${gain}.`);
  if (lose && !member.roles.cache.has(lose.id)) return fail(`${user} does not have ${lose}, so it cannot be removed.`);

  const audit = `${k.title} by ${i.user.username}: ${reason}`.slice(0, 512);
  try {
    if (gain) await member.roles.add(gain, audit);
    if (lose) await member.roles.remove(lose, audit);
  } catch (e) {
    console.error(`${k.title} failed:`, e.message);
    return fail('I could not change their roles. Check that I have Manage Roles and that my role is above these roles.');
  }

  db.query(
    'INSERT INTO rank_changes (guild_id, user_id, kind, gained, lost, reason, by_id) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [i.guildId, user.id, kind, gain?.name ?? null, lose?.name ?? null, reason, i.user.id],
  ).catch((e) => console.error('Could not save rank change:', e.message));

  const change = [
    { name: k.giveLabel, value: gain ? gain.name : 'None', inline: true },
    { name: k.takeLabel, value: lose ? lose.name : 'None', inline: true },
  ];
  const why = { name: 'Reason', value: reason.slice(0, 1024) };
  // The DM is a "Staff Notice" with the details in a quoted block.
  const title = (text) => text.replace(/\b\w/g, (c) => c.toUpperCase());
  const lines = [
    `> \`Member:\` ${user}, ${user.id}`,
    `> \`Superior:\` ${i.user}, ${i.user.id}`,
    gain && `> \`${title(k.giveLabel)}:\` ${md(gain.name)}`,
    lose && `> \`${title(k.takeLabel)}:\` ${md(lose.name)}`,
    `> \`Reason:\` ${md(reason.replace(/\s+/g, ' '))}`,
  ].filter(Boolean);
  const notice = new EmbedBuilder().setColor(COLOR).setTitle('Staff Notice').setDescription([
    `${k.opening ?? ''}You were recently ${k.verb} within **${md(i.guild.name)}** by your superior. Review the details below for more information.`,
    '',
    ...lines,
    '',
    k.closing,
  ].join('\n'));
  const files = [];
  if (fs.existsSync(NOTICE_LOGO)) {
    files.push(new AttachmentBuilder(NOTICE_LOGO, { name: 'notice-logo.png' }));
    notice.setThumbnail('attachment://notice-logo.png');
  }
  let dmSent = true;
  try {
    await user.send({ embeds: [notice], files });
  } catch {
    dmSent = false;
  }

  const logId = config.promoLogs[i.guildId];
  if (logId) {
    try {
      const channel = await i.client.channels.fetch(logId);
      await channel.send({ embeds: [new EmbedBuilder().setColor(COLOR).setTitle(k.title).addFields(
        { name: 'Member', value: `${user}`, inline: true },
        { name: k.by, value: `${i.user}`, inline: true },
        ...change,
        why,
        { name: 'DM sent', value: dmSent ? 'Yes' : 'No, their DMs are closed', inline: true },
      ).setTimestamp()], allowedMentions: { parse: [] } });
    } catch (e) {
      console.error('Could not post to the promotion log:', e.message);
    }
  }

  // Changes made in the LFB server also update the matching main-server roles.
  let synced = false;
  if (i.guildId === config.lfbGuildId && rolesync.enabled()) {
    synced = await rolesync.syncUser(i.client, user.id).then(() => true).catch((e) => {
      console.error('Role sync after a role change failed:', e.message);
      return false;
    });
  }

  await i.editReply([
    `${k.done} for ${user}.` + (gain ? ` ${k.giveLabel}: ${gain}.` : '') + (lose ? ` Removed: ${lose}.` : ''),
    dmSent ? 'They were sent a DM with the reason.' : 'I could not DM them because their DMs are closed.',
    synced ? 'Their main server roles were updated.' : '',
  ].filter(Boolean).join('\n'));
}

module.exports = { change };
