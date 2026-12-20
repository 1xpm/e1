const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MessageFlags,
  SeparatorBuilder, SlashCommandBuilder, TextDisplayBuilder,
} = require('discord.js');
const { whisper, MAX_MS, parseDuration, oneLine, unix } = require('./util');

const MAX_OPTIONS = 10;

const definition = (() => {
  const create = (s) => {
    s.setName('create').setDescription('Create a poll')
      .addStringOption((o) => o.setName('question').setDescription('The question').setRequired(true).setMaxLength(250))
      .addStringOption((o) => o.setName('option1').setDescription('First choice').setRequired(true).setMaxLength(80))
      .addStringOption((o) => o.setName('option2').setDescription('Second choice').setRequired(true).setMaxLength(80))
      .addStringOption((o) => o.setName('duration').setDescription('For example 30m, 2h or 1d. Leave empty to end it yourself'))
      .addBooleanOption((o) => o.setName('multiple').setDescription('Let people pick more than one choice'));
    for (let n = 3; n <= MAX_OPTIONS; n++) {
      s.addStringOption((o) => o.setName(`option${n}`).setDescription(`Choice ${n}`).setMaxLength(80));
    }
    return s;
  };
  return new SlashCommandBuilder().setName('poll').setDescription('Run polls').setDMPermission(false)
    .addSubcommand(create)
    .addSubcommand((s) => s.setName('end').setDescription('End a poll now')
      .addIntegerOption((o) => o.setName('id').setDescription('Poll ID').setRequired(true)));
})();

module.exports = function polls(ctx) {
  const { client, db, color, isStaff } = ctx;
  const noPings = { parse: [] };

  const bar = (share) => {
    const filled = Math.round(share * 10);
    return '█'.repeat(filled) + '░'.repeat(10 - filled);
  };

  function view(p, counts, voters) {
    const open = p.status === 'open';
    const top = Math.max(0, ...counts);
    const box = new ContainerBuilder().setAccentColor(color);
    const text = (...lines) => box.addTextDisplayComponents(new TextDisplayBuilder().setContent(lines.join('\n')));
    text(`## ${open ? 'Poll' : 'Poll Ended'}`, `### ${p.question}`);
    box.addSeparatorComponents(new SeparatorBuilder());
    text(...p.options.map((name, n) => {
      const share = voters ? counts[n] / voters : 0;
      const win = !open && top > 0 && counts[n] === top ? '  (winner)' : '';
      return `**${n + 1}. ${name}**${win}\n${bar(share)}  ${Math.round(share * 100)}%  (${counts[n]})`;
    }));
    box.addSeparatorComponents(new SeparatorBuilder());
    const notes = [p.multiple ? 'Multiple choice' : 'Single choice', `${voters} voter${voters === 1 ? '' : 's'}`];
    if (open && p.ends_at) notes.push(`ends <t:${unix(p.ends_at)}:R>`);
    text(`-# ${notes.join(' | ')} | Poll ID: ${p.id}`);
    for (let start = 0; start < p.options.length; start += 5) {
      box.addActionRowComponents(new ActionRowBuilder().addComponents(
        p.options.slice(start, start + 5).map((name, k) => new ButtonBuilder()
          .setCustomId(`pl:vote:${p.id}:${start + k}`)
          .setLabel(`${start + k + 1}. ${name}`.slice(0, 80))
          .setStyle(ButtonStyle.Secondary).setDisabled(!open))));
    }
    return { components: [box], flags: MessageFlags.IsComponentsV2, allowedMentions: noPings };
  }

  const get = async (id) => (await db('SELECT * FROM gw_polls WHERE id=$1', [id]))[0];

  async function tally(p) {
    const rows = await db('SELECT option_idx, count(*)::int AS n FROM gw_votes WHERE poll_id=$1 GROUP BY option_idx', [p.id]);
    const counts = p.options.map((_, n) => rows.find((r) => r.option_idx === n)?.n ?? 0);
    const [{ n: voters }] = await db('SELECT count(DISTINCT user_id)::int AS n FROM gw_votes WHERE poll_id=$1', [p.id]);
    return { counts, voters };
  }

  async function refresh(p) {
    try {
      const channel = await client.channels.fetch(p.channel_id);
      const message = await channel.messages.fetch(p.message_id);
      const { counts, voters } = await tally(p);
      await message.edit(view(p, counts, voters));
    } catch (e) {
      console.error(`Poll ${p.id} message update failed:`, e.message);
    }
  }

  async function finish(id) {
    const [p] = await db("UPDATE gw_polls SET status='closed' WHERE id=$1 AND status='open' RETURNING *", [id]);
    if (!p) return null;
    await refresh(p);
    try {
      const channel = await client.channels.fetch(p.channel_id);
      await channel.send({
        content: 'This poll has ended. The final results are shown above.',
        reply: { messageReference: p.message_id, failIfNotExists: false },
        allowedMentions: noPings,
      });
    } catch (e) {
      console.error(`Poll ${id} announcement failed:`, e.message);
    }
    return p;
  }

  async function tick() {
    for (const { id } of await db("SELECT id FROM gw_polls WHERE status='open' AND ends_at IS NOT NULL AND ends_at <= now()")) {
      await finish(id).catch((e) => console.error(`Ending poll ${id} failed:`, e.message));
    }
  }

  async function command(i) {
    if (!isStaff(i)) return i.reply(whisper('Only staff can manage polls.'));
    if (i.options.getSubcommand() === 'end') {
      const p = await get(i.options.getInteger('id', true));
      if (!p || p.guild_id !== i.guildId) return i.reply(whisper('I could not find a poll with that ID in this server.'));
      await i.deferReply(whisper());
      return i.editReply(await finish(p.id) ? `Poll #${p.id} has ended.` : 'That poll has already ended.');
    }

    const options = [];
    for (let n = 1; n <= MAX_OPTIONS; n++) {
      const value = i.options.getString(`option${n}`);
      if (value) options.push(oneLine(value));
    }
    if (new Set(options.map((o) => o.toLowerCase())).size !== options.length) {
      return i.reply(whisper('Each choice must be different.'));
    }
    const rawDuration = i.options.getString('duration');
    const ms = rawDuration ? parseDuration(rawDuration) : null;
    if (rawDuration && (!ms || ms < 10_000 || ms > MAX_MS)) {
      return i.reply(whisper('Use a duration between 10 seconds and 30 days, such as 30m, 2h or 1d.'));
    }
    await i.deferReply(whisper());
    const [p] = await db(
      `INSERT INTO gw_polls (guild_id, channel_id, host_id, question, options, multiple, ends_at)
       VALUES ($1,$2,$3,$4,$5::jsonb,$6, CASE WHEN $7::bigint IS NULL THEN NULL ELSE now() + ($7::bigint * interval '1 millisecond') END)
       RETURNING *`,
      [i.guildId, i.channelId, i.user.id, oneLine(i.options.getString('question', true)),
        JSON.stringify(options), i.options.getBoolean('multiple') ?? false, ms]);
    try {
      const message = await i.channel.send(view(p, options.map(() => 0), 0));
      await db('UPDATE gw_polls SET message_id=$2 WHERE id=$1', [p.id, message.id]);
    } catch (e) {
      await db('DELETE FROM gw_polls WHERE id=$1', [p.id]);
      console.error('Could not post poll:', e.message);
      return i.editReply('I could not post the poll here. Check that I can view and send messages in this channel.');
    }
    return i.editReply(`Poll #${p.id} created.`);
  }

  async function button(i) {
    const [, , rawId, rawIdx] = i.customId.split(':');
    const p = await get(Number(rawId));
    const idx = Number(rawIdx);
    if (!p || p.status !== 'open' || (p.ends_at && new Date(p.ends_at) <= new Date())) {
      return i.reply(whisper('This poll has ended.'));
    }
    if (!(idx in p.options)) return i.reply(whisper('This choice no longer exists.'));

    const removed = await db(
      'DELETE FROM gw_votes WHERE poll_id=$1 AND user_id=$2 AND option_idx=$3 RETURNING 1', [p.id, i.user.id, idx]);
    if (!removed.length) {
      // A single-choice vote replaces the earlier one.
      if (!p.multiple) await db('DELETE FROM gw_votes WHERE poll_id=$1 AND user_id=$2', [p.id, i.user.id]);
      await db('INSERT INTO gw_votes (poll_id, user_id, option_idx) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [p.id, i.user.id, idx]);
    }
    const { counts, voters } = await tally(p);
    await i.update(view(p, counts, voters));
    const mine = await db('SELECT option_idx FROM gw_votes WHERE poll_id=$1 AND user_id=$2 ORDER BY option_idx', [p.id, i.user.id]);
    await i.followUp(whisper(mine.length
      ? `Your vote: ${mine.map((r) => `**${p.options[r.option_idx]}**`).join(', ')}. Press the same button again to remove it.`
      : 'Your vote was removed.')).catch(() => {});
  }

  return { definition, command, button, tick };
};
