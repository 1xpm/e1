const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const db = require('./db');
const config = require('./config');
const { embed, isStaff, whisper } = require('./ui');

async function view(id) {
  const [poll] = await db.query('SELECT * FROM ssu_polls WHERE id=$1', [id]);
  const votes = await db.query('SELECT user_id, attending FROM ssu_votes WHERE poll_id=$1', [id]);
  const yes = votes.filter((v) => v.attending);
  const titles = { open: 'Server start-up vote', passed: 'SSU confirmed', ended: 'SSU vote ended' };
  const mentions = yes.slice(0, 80).map((v) => `<@${v.user_id}>`).join(' ') || 'No one yet';
  const e = embed(titles[poll.status],
    `Hosted by <@${poll.host_id}>\n\n**Attending: ${yes.length}/${poll.needed}**\n${mentions}\n\n` +
    `Can't attend: ${votes.length - yes.length}`);
  const button = (action, label, style) => new ButtonBuilder()
    .setCustomId(`ssu:${action}:${id}`).setLabel(label).setStyle(style).setDisabled(poll.status !== 'open');
  const row = new ActionRowBuilder().addComponents(
    button('yes', "I'll attend", ButtonStyle.Secondary),
    button('no', "Can't attend", ButtonStyle.Secondary),
    button('end', 'End vote', ButtonStyle.Secondary),
  );
  return { embeds: [e], components: [row] };
}

async function start(i) {
  const needed = i.options.getInteger('votes') ?? 5;
  const [{ id }] = await db.query('INSERT INTO ssu_polls (host_id, needed) VALUES ($1,$2) RETURNING id', [i.user.id, needed]);
  await i.reply({
    ...(await view(id)),
    content: config.ssuRole ? `<@&${config.ssuRole}>` : undefined,
    allowedMentions: { roles: config.ssuRole ? [config.ssuRole] : [] },
  });
}

async function button(i, action, id) {
  const [poll] = await db.query('SELECT * FROM ssu_polls WHERE id=$1', [id]);
  if (!poll || poll.status !== 'open') return i.reply(whisper('This vote is closed.'));
  if (action === 'end') {
    if (i.user.id !== poll.host_id && !isStaff(i)) return i.reply(whisper('Only the host or staff can end this vote.'));
    await i.deferUpdate();
    await db.query("UPDATE ssu_polls SET status='ended' WHERE id=$1 AND status='open'", [id]);
    return i.editReply(await view(id));
  }
  await i.deferUpdate();
  await db.query(
    `INSERT INTO ssu_votes (poll_id, user_id, attending) VALUES ($1,$2,$3)
     ON CONFLICT (poll_id, user_id) DO UPDATE SET attending = EXCLUDED.attending`,
    [id, i.user.id, action === 'yes'],
  );
  // Atomic update, so only one click can announce the result.
  const [passed] = await db.query(
    `UPDATE ssu_polls SET status='passed' WHERE id=$1 AND status='open'
     AND (SELECT count(*) FROM ssu_votes WHERE poll_id=$1 AND attending) >= needed RETURNING id`,
    [id],
  );
  await i.editReply(await view(id));
  if (passed) {
    const voters = await db.query('SELECT user_id FROM ssu_votes WHERE poll_id=$1 AND attending', [id]);
    const users = voters.slice(0, 80).map((v) => v.user_id);
    await i.followUp({
      content: `The server is starting up. Join now: ${users.map((u) => `<@${u}>`).join(' ')}`,
      allowedMentions: { users },
    });
  }
}

module.exports = { start, button };
