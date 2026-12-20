const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, ContainerBuilder, MessageFlags,
  SeparatorBuilder, SlashCommandBuilder, TextDisplayBuilder,
} = require('discord.js');
const { whisper, MAX_MS, parseDuration, shuffle, oneLine, unix } = require('./util');

const definition = new SlashCommandBuilder().setName('giveaway').setDescription('Run giveaways')
  .setDMPermission(false)
  .addSubcommand((s) => s.setName('start').setDescription('Start a giveaway')
    .addStringOption((o) => o.setName('prize').setDescription('What is being given away').setRequired(true).setMaxLength(200))
    .addStringOption((o) => o.setName('duration').setDescription('For example 30m, 2h, 1d or 1d 12h').setRequired(true))
    .addIntegerOption((o) => o.setName('winners').setDescription('Number of winners (default 1)').setMinValue(1).setMaxValue(20))
    .addRoleOption((o) => o.setName('role').setDescription('Only members with this role can enter'))
    .addChannelOption((o) => o.setName('channel').setDescription('Where to post it (default: this channel)')
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)))
  .addSubcommand((s) => s.setName('end').setDescription('End a giveaway now')
    .addIntegerOption((o) => o.setName('id').setDescription('Giveaway ID').setRequired(true)))
  .addSubcommand((s) => s.setName('reroll').setDescription('Pick new winners for an ended giveaway')
    .addIntegerOption((o) => o.setName('id').setDescription('Giveaway ID').setRequired(true))
    .addIntegerOption((o) => o.setName('count').setDescription('How many new winners (default 1)').setMinValue(1).setMaxValue(10)))
  .addSubcommand((s) => s.setName('cancel').setDescription('Cancel a running giveaway')
    .addIntegerOption((o) => o.setName('id').setDescription('Giveaway ID').setRequired(true)))
  .addSubcommand((s) => s.setName('list').setDescription('Show running giveaways'));

module.exports = function giveaways(ctx) {
  const { client, db, color, isStaff } = ctx;
  const refreshing = new Set();

  const noPings = { parse: [] };
  const link = (g) => `https://discord.com/channels/${g.guild_id}/${g.channel_id}/${g.message_id}`;

  function view(g, entries) {
    const box = new ContainerBuilder().setAccentColor(color);
    const text = (...lines) => box.addTextDisplayComponents(new TextDisplayBuilder().setContent(lines.join('\n')));
    const heading = { active: 'Giveaway', ended: 'Giveaway Ended', cancelled: 'Giveaway Cancelled' }[g.status];
    text(`## ${heading}`, `### ${g.prize}`);
    box.addSeparatorComponents(new SeparatorBuilder());
    const lines = [`Hosted by <@${g.host_id}>`];
    if (g.status === 'active') lines.push(`Ends <t:${unix(g.ends_at)}:R> (<t:${unix(g.ends_at)}:f>)`);
    if (g.status === 'ended') {
      lines.push(`Winners: ${g.winner_ids.length ? g.winner_ids.map((id) => `<@${id}>`).join(', ') : 'No valid entries'}`);
    } else lines.push(`Winners: **${g.winners}**`);
    lines.push(`Entries: **${entries}**`);
    if (g.required_role) lines.push(`Requirement: <@&${g.required_role}>`);
    text(...lines);
    box.addSeparatorComponents(new SeparatorBuilder());
    box.addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`gw:enter:${g.id}`).setLabel('Enter Giveaway')
        .setStyle(ButtonStyle.Secondary).setDisabled(g.status !== 'active')));
    text(`-# Giveaway ID: ${g.id}`);
    return { components: [box], flags: MessageFlags.IsComponentsV2, allowedMentions: noPings };
  }

  const get = async (id) => (await db('SELECT * FROM gw_giveaways WHERE id=$1', [id]))[0];
  const countEntries = async (id) => (await db('SELECT count(*)::int AS n FROM gw_entries WHERE giveaway_id=$1', [id]))[0].n;

  async function fetchMessage(g) {
    const channel = await client.channels.fetch(g.channel_id);
    return channel.messages.fetch(g.message_id);
  }

  async function refresh(g) {
    try {
      const message = await fetchMessage(g);
      await message.edit(view(g, await countEntries(g.id)));
    } catch (e) {
      console.error(`Giveaway ${g.id} message update failed:`, e.message);
    }
  }

  // Entry counts are updated on the message at most every 5 seconds.
  function scheduleRefresh(id) {
    if (refreshing.has(id)) return;
    refreshing.add(id);
    setTimeout(async () => {
      refreshing.delete(id);
      const g = await get(id);
      if (g?.status === 'active') await refresh(g);
    }, 5000);
  }

  async function pickWinners(g, count, exclude = []) {
    const entries = await db('SELECT user_id FROM gw_entries WHERE giveaway_id=$1', [g.id]);
    const pool = shuffle(entries.map((r) => r.user_id).filter((id) => !exclude.includes(id)));
    const guild = await client.guilds.fetch(g.guild_id).catch(() => null);
    const winners = [];
    for (const id of pool) {
      if (winners.length >= count) break;
      const member = await guild?.members.fetch(id).catch(() => null);
      if (!member) continue; // left the server
      if (g.required_role && !member.roles.cache.has(g.required_role)) continue;
      winners.push(id);
    }
    return winners;
  }

  async function announce(g, winners, label = 'won') {
    try {
      const channel = await client.channels.fetch(g.channel_id);
      await channel.send({
        content: winners.length
          ? `Congratulations ${winners.map((id) => `<@${id}>`).join(', ')}! You ${label} **${g.prize}**.`
          : `No valid entries for **${g.prize}**, so there is no winner.`,
        allowedMentions: { users: winners },
        reply: { messageReference: g.message_id, failIfNotExists: false },
      });
    } catch (e) {
      console.error(`Giveaway ${g.id} announcement failed:`, e.message);
    }
    for (const id of winners) {
      client.users.fetch(id)
        .then((u) => u.send(`You ${label} **${g.prize}**! ${link(g)}`))
        .catch(() => {}); // closed DMs are fine
    }
  }

  // Returns the ended giveaway, or null if it was not running.
  async function finish(id) {
    const [g] = await db("UPDATE gw_giveaways SET status='ended' WHERE id=$1 AND status='active' RETURNING *", [id]);
    if (!g) return null;
    g.winner_ids = await pickWinners(g, g.winners);
    await db('UPDATE gw_giveaways SET winner_ids=$2::text[] WHERE id=$1', [id, g.winner_ids]);
    await refresh(g);
    await announce(g, g.winner_ids);
    return g;
  }

  async function tick() {
    for (const { id } of await db("SELECT id FROM gw_giveaways WHERE status='active' AND ends_at <= now()")) {
      await finish(id).catch((e) => console.error(`Ending giveaway ${id} failed:`, e.message));
    }
  }

  async function command(i) {
    if (!isStaff(i)) return i.reply(whisper('Only staff can manage giveaways.'));
    const sub = i.options.getSubcommand();
    if (sub === 'list') {
      const rows = await db("SELECT * FROM gw_giveaways WHERE guild_id=$1 AND status='active' ORDER BY ends_at LIMIT 20", [i.guildId]);
      return i.reply(whisper(rows.length
        ? rows.map((g) => `**#${g.id}** ${g.prize} ends <t:${unix(g.ends_at)}:R> ${link(g)}`).join('\n')
        : 'There are no running giveaways.'));
    }
    if (sub === 'start') return start(i);

    const g = await get(i.options.getInteger('id', true));
    if (!g || g.guild_id !== i.guildId) return i.reply(whisper('I could not find a giveaway with that ID in this server.'));
    await i.deferReply(whisper());
    if (sub === 'end') {
      return i.editReply(await finish(g.id) ? `Giveaway #${g.id} has ended.` : 'That giveaway is not running.');
    }
    if (sub === 'cancel') {
      const [done] = await db("UPDATE gw_giveaways SET status='cancelled' WHERE id=$1 AND status='active' RETURNING *", [g.id]);
      if (!done) return i.editReply('That giveaway is not running.');
      await refresh(done);
      return i.editReply(`Giveaway #${g.id} was cancelled.`);
    }
    if (sub === 'reroll') {
      if (g.status !== 'ended') return i.editReply('You can only reroll a giveaway that has ended.');
      const winners = await pickWinners(g, i.options.getInteger('count') ?? 1, g.winner_ids);
      if (!winners.length) return i.editReply('There are no more valid entries to choose from.');
      g.winner_ids = [...g.winner_ids, ...winners];
      await db('UPDATE gw_giveaways SET winner_ids=$2::text[] WHERE id=$1', [g.id, g.winner_ids]);
      await refresh(g);
      await announce(g, winners, 'are the new winner of');
      return i.editReply(`Picked ${winners.length} new winner${winners.length === 1 ? '' : 's'}.`);
    }
  }

  async function start(i) {
    const ms = parseDuration(i.options.getString('duration', true));
    if (!ms) return i.reply(whisper('Use a duration such as 30m, 2h, 1d or 1d 12h.'));
    if (ms < 10_000 || ms > MAX_MS) return i.reply(whisper('A giveaway must last between 10 seconds and 30 days.'));
    await i.deferReply(whisper());
    const channel = i.options.getChannel('channel') ?? i.channel;
    const role = i.options.getRole('role');
    const [g] = await db(
      `INSERT INTO gw_giveaways (guild_id, channel_id, host_id, prize, winners, ends_at, required_role)
       VALUES ($1,$2,$3,$4,$5, now() + ($6 * interval '1 millisecond'), $7) RETURNING *`,
      [i.guildId, channel.id, i.user.id, oneLine(i.options.getString('prize', true)),
        i.options.getInteger('winners') ?? 1, ms, role?.id ?? null]);
    try {
      const message = await channel.send(view(g, 0));
      g.message_id = message.id;
      await db('UPDATE gw_giveaways SET message_id=$2 WHERE id=$1', [g.id, message.id]);
    } catch (e) {
      await db('DELETE FROM gw_giveaways WHERE id=$1', [g.id]);
      console.error('Could not post giveaway:', e.message);
      return i.editReply(`I could not post in ${channel}. Check that I can view and send messages there.`);
    }
    return i.editReply(`Giveaway #${g.id} started in ${channel}.`);
  }

  async function button(i) {
    const [, action, rawId] = i.customId.split(':');
    const g = await get(Number(rawId));
    if (!g || g.status !== 'active' || new Date(g.ends_at) <= new Date()) {
      return i.reply(whisper('This giveaway has ended.'));
    }
    if (action === 'leave') {
      await db('DELETE FROM gw_entries WHERE giveaway_id=$1 AND user_id=$2', [g.id, i.user.id]);
      scheduleRefresh(g.id);
      return i.update({ content: 'You have left the giveaway.', components: [] });
    }
    if (g.required_role && !i.member.roles.cache.has(g.required_role)) {
      return i.reply(whisper(`You need the <@&${g.required_role}> role to enter this giveaway.`));
    }
    const [added] = await db(
      'INSERT INTO gw_entries (giveaway_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING user_id', [g.id, i.user.id]);
    if (added) {
      scheduleRefresh(g.id);
      return i.reply(whisper('You are entered. Good luck!'));
    }
    return i.reply({
      content: 'You have already entered this giveaway.',
      flags: MessageFlags.Ephemeral,
      components: [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`gw:leave:${g.id}`).setLabel('Leave Giveaway').setStyle(ButtonStyle.Secondary))],
    });
  }

  return { definition, command, button, tick };
};
