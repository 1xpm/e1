const fs = require('fs');
const path = require('path');
const {
  ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ChannelType, ContainerBuilder, EmbedBuilder,
  MediaGalleryBuilder, MessageFlags, ModalBuilder, PermissionFlagsBits: P, SeparatorBuilder, TextDisplayBuilder,
  TextInputBuilder, TextInputStyle,
} = require('discord.js');
const db = require('./db');
const config = require('./config');
const { md, whisper } = require('./ui');
const { TYPES } = require('./ticketTypes');

const COLOR = 0x565eab;
const ASSETS = path.join(__dirname, '..', 'assets');

const brand = (title) => new EmbedBuilder().setColor(COLOR).setTitle(title)
  .setFooter({ text: `${config.serverName} • Support Department` });

const button = (id, label, style) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);

// Roles that exist in the server and may handle this ticket type.
function handlerRoles(guild, type) {
  const id = config.ticketRoles[type];
  return id && guild.roles.cache.has(id) ? [id] : [];
}

const ticketRow = (claimed) => new ActionRowBuilder().addComponents(
  claimed
    ? button('ticket:unclaim', 'Unclaim', ButtonStyle.Secondary)
    : button('ticket:claim', 'Claim Ticket', ButtonStyle.Secondary),
  button('ticket:close', 'Close Ticket', ButtonStyle.Secondary),
);

const canHandle = (i, type) => i.memberPermissions?.has('ManageGuild')
  || handlerRoles(i.guild, type).some((id) => i.member.roles.cache.has(id));

const creating = new Map();

// Uses the category from your variables if set. Otherwise finds or creates "<Department> Tickets".
function categoryFor(guild, type) {
  const configured = config.ticketCategories[type];
  if (configured && guild.channels.cache.get(configured)?.type === ChannelType.GuildCategory) {
    return Promise.resolve(configured);
  }
  const name = `${TYPES[type].label} Tickets`;
  if (!creating.has(type)) {
    const found = guild.channels.cache.find((c) => c.type === ChannelType.GuildCategory && c.name === name);
    creating.set(type, (found ? Promise.resolve(found) : guild.channels.create({
      name,
      type: ChannelType.GuildCategory,
      permissionOverwrites: [{ id: guild.roles.everyone.id, deny: [P.ViewChannel] }],
    })).then((c) => c.id).finally(() => creating.delete(type)));
  }
  return creating.get(type);
}

const awaiting = new Set(); // open tickets that nobody has answered yet
let shown = null;

async function liveStats() {
  const [{ open }] = await db.query("SELECT count(*)::int AS open FROM tickets WHERE status='open'");
  const [{ avg }] = await db.query(`SELECT avg(extract(epoch FROM first_response_at - created_at))::float AS avg
    FROM tickets WHERE first_response_at IS NOT NULL AND created_at > now() - interval '3 days'`);
  return { open, avg };
}

function duration(seconds) {
  const total = Math.max(1, Math.round(seconds / 60));
  const h = Math.floor(total / 60);
  const m = total % 60;
  const part = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  return [h && part(h, 'hour'), (m || !h) && part(m, 'minute')].filter(Boolean).join(' ');
}

function buildPanel({ open, avg }) {
  const files = [];
  const box = new ContainerBuilder().setAccentColor(COLOR);
  const addText = (lines) => box.addTextDisplayComponents(new TextDisplayBuilder().setContent(lines.join('\n')));
  const addImage = (name) => {
    const file = path.join(ASSETS, name);
    if (!fs.existsSync(file)) return;
    files.push(new AttachmentBuilder(file, { name }));
    box.addMediaGalleryComponents(new MediaGalleryBuilder().addItems((item) => item.setURL(`attachment://${name}`)));
  };

  addImage('ticket-banner.png');
  addText([
    '## Support Centre',
    `Welcome to **${config.serverName}** support. Select the department that best matches your enquiry to open a private ticket.`,
  ]);
  box.addSeparatorComponents(new SeparatorBuilder());
  addText(['### Departments', ...Object.values(TYPES).map((t) => `**${t.label}**\n> ${t.summary}`)]);
  box.addSeparatorComponents(new SeparatorBuilder());
  addText([
    '### Ticket Guidelines',
    '- Select the correct department for your enquiry.',
    '- Provide **accurate and detailed** information.',
    '- Attach screenshots or other evidence where relevant.',
    '- Do not open multiple tickets for the same issue.',
    '- Remain respectful and patient while staff review your request.',
    '',
    '*Misuse of the ticket system may result in disciplinary action.*',
  ]);
  box.addSeparatorComponents(new SeparatorBuilder());
  addText([
    `-# We currently have **${open}** open ${open === 1 ? 'ticket' : 'tickets'}. ` + (avg == null
      ? 'Average response times will appear once enough tickets have been answered.'
      : `Our average response time over the past three days was **${duration(avg)}**.`),
  ]);
  addImage('ticket-footer.png');
  box.addSeparatorComponents(new SeparatorBuilder());
  box.addActionRowComponents(new ActionRowBuilder().addComponents(
    Object.entries(TYPES).map(([key, t]) => button(`ticket:open:${key}`, t.label, t.style)),
  ));
  addText([`-# ${config.serverName} • Support Department`]);
  return { components: [box], files, flags: MessageFlags.IsComponentsV2 };
}

async function panel(i) {
  await i.deferReply(whisper());
  const data = await liveStats();
  const message = await i.channel.send(buildPanel(data));
  await db.query(
    `INSERT INTO panels (name, channel_id, message_id) VALUES ('ticket',$1,$2)
     ON CONFLICT (name) DO UPDATE SET channel_id=$1, message_id=$2`, [message.channelId, message.id]);
  shown = JSON.stringify([data.open, data.avg == null ? null : duration(data.avg)]);
  await i.deleteReply();
}

// Keeps the open-ticket count and response time on the panel current.
function start(client) {
  db.query("SELECT channel_id FROM tickets WHERE status='open' AND first_response_at IS NULL AND channel_id IS NOT NULL")
    .then((rows) => rows.forEach((r) => awaiting.add(r.channel_id)))
    .catch((e) => console.error(e.message));
  const update = async () => {
    try {
      const [saved] = await db.query("SELECT * FROM panels WHERE name='ticket'");
      if (saved) {
        const data = await liveStats();
        const key = JSON.stringify([data.open, data.avg == null ? null : duration(data.avg)]);
        if (key !== shown) {
          const channel = await client.channels.fetch(saved.channel_id);
          const message = await channel.messages.fetch(saved.message_id);
          await message.edit({ ...buildPanel(data), attachments: [] });
          shown = key;
        }
      }
    } catch (e) {
      if (e.code === 10003 || e.code === 10008) await db.query("DELETE FROM panels WHERE name='ticket'").catch(() => {});
      else console.error('Ticket panel update failed:', e.message);
    }
    setTimeout(update, 5 * 60_000);
  };
  update();
}

// The first message from anyone other than the ticket owner counts as the response.
async function onMessage(m) {
  if (!awaiting.has(m.channelId) || m.author.bot) return;
  const [t] = await db.query(
    `UPDATE tickets SET first_response_at=now()
     WHERE channel_id=$1 AND status='open' AND first_response_at IS NULL AND user_id<>$2 RETURNING id`,
    [m.channelId, m.author.id]);
  if (t) awaiting.delete(m.channelId);
}

// Returns the user's open ticket of this type, clearing records whose channel is gone.
async function openTicket(guild, userId, type) {
  const [t] = await db.query(
    "SELECT id, channel_id, created_at FROM tickets WHERE user_id=$1 AND type=$2 AND status='open'", [userId, type]);
  if (!t) return null;
  const fresh = !t.channel_id && Date.now() - new Date(t.created_at).getTime() < 60_000;
  if (fresh || guild.channels.cache.has(t.channel_id)) return t;
  await db.query("UPDATE tickets SET status='closed', closed_at=now() WHERE id=$1", [t.id]);
  return null;
}

const duplicate = (t) =>
  `You already have an open ticket of this type${t.channel_id ? `: <#${t.channel_id}>` : '. It is still being created.'}`;

async function showForm(i, type = 'general') {
  const info = TYPES[type];
  if (!info) return i.reply(whisper('This button is out of date. Ask staff to post a new panel.'));
  const existing = await openTicket(i.guild, i.user.id, type);
  if (existing) return i.reply(whisper(duplicate(existing)));
  const rows = info.fields.map(([label, long], n) => new ActionRowBuilder().addComponents(
    new TextInputBuilder().setCustomId(`f${n}`).setLabel(label).setRequired(true)
      .setStyle(long ? TextInputStyle.Paragraph : TextInputStyle.Short).setMaxLength(long ? 1000 : 100),
  ));
  return i.showModal(new ModalBuilder().setCustomId(`ticket:submit:${type}`).setTitle(info.label).addComponents(rows));
}

async function create(i, type = 'general') {
  await i.deferReply(whisper());
  const info = TYPES[type];
  if (!info) return i.editReply('Unknown ticket type.');
  const answers = info.fields.map(([name], n) => ({ name, value: md(i.fields.getTextInputValue(`f${n}`)).slice(0, 1024) }));
  const reason = info.fields.map(([name], n) => `${name}: ${i.fields.getTextInputValue(`f${n}`)}`).join('\n');

  const existing = await openTicket(i.guild, i.user.id, type);
  if (existing) return i.editReply(duplicate(existing));
  const [ticket] = await db.query(
    'INSERT INTO tickets (user_id, username, type, reason) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id',
    [i.user.id, i.user.username, type, reason],
  );
  if (!ticket) return i.editReply('You already have an open ticket of this type.');

  const roles = handlerRoles(i.guild, type);
  const allow = [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles, P.EmbedLinks];
  let channel;
  try {
    channel = await i.guild.channels.create({
      name: `${type}-${i.user.username.replace(/[^a-z0-9]/gi, '').slice(0, 20) || 'user'}-${ticket.id}`,
      type: ChannelType.GuildText,
      parent: await categoryFor(i.guild, type),
      topic: `${info.label} ticket #${ticket.id}`,
      permissionOverwrites: [
        { id: i.guild.roles.everyone.id, deny: [P.ViewChannel] },
        { id: i.user.id, allow },
        { id: i.client.user.id, allow: [...allow, P.ManageChannels] },
        ...roles.map((id) => ({ id, allow })),
      ],
    });
    await db.query('UPDATE tickets SET channel_id=$1 WHERE id=$2', [channel.id, ticket.id]);
    awaiting.add(channel.id);
    await channel.send({
      content: [`<@${i.user.id}>`, ...roles.map((id) => `<@&${id}>`)].join(' '),
      embeds: [brand(`${info.label} • Ticket #${ticket.id}`)
        .setDescription('Thank you for contacting us. A member of the team will be with you shortly. You may add any supporting evidence below.')
        .addFields(answers).setTimestamp()],
      components: [ticketRow(false)],
      allowedMentions: { users: [i.user.id], roles },
    });
    await i.editReply(`Your **${info.label}** ticket is ready: <#${channel.id}>`);
  } catch (e) {
    console.error(`Ticket creation failed (${type}):`, e.message);
    await channel?.delete().catch(() => {});
    await db.query('DELETE FROM tickets WHERE id=$1', [ticket.id]);
    await i.editReply('I could not create the ticket. Ask an admin to check my permissions and the ticket category settings.');
  }
}

const markClosed = (channelId) => {
  awaiting.delete(channelId);
  return db.query("UPDATE tickets SET status='closed', closed_at=now() WHERE channel_id=$1 AND status='open'", [channelId]);
};

async function close(i) {
  const [ticket] = await db.query('SELECT user_id, type FROM tickets WHERE channel_id=$1', [i.channelId]);
  const allowed = ticket && (ticket.user_id === i.user.id || canHandle(i, ticket.type));
  if (!allowed) return i.reply(whisper('You cannot close this ticket.'));
  await i.reply('Ticket closed. This channel will be deleted in 5 seconds.');
  await markClosed(i.channelId);
  setTimeout(() => i.channel.delete().catch((e) => console.error(e.message)), 5000);
}

// release = true for the Unclaim button
async function claim(i, release = false) {
  const [t] = await db.query(
    "SELECT user_id, type, claimed_by FROM tickets WHERE channel_id=$1 AND status='open'", [i.channelId]);
  if (!t) return i.reply(whisper('This ticket is no longer open.'));
  if (t.user_id === i.user.id) return i.reply(whisper('You cannot claim or release your own ticket.'));
  if (!canHandle(i, t.type)) {
    const role = handlerRoles(i.guild, t.type)[0];
    return i.reply(whisper(role
      ? `You need the <@&${role}> role to handle this type of ticket.`
      : 'No staff role is set for this ticket type. An administrator needs to set it in the bot variables.'));
  }
  if (release) {
    if (t.claimed_by !== i.user.id && !i.memberPermissions?.has('ManageGuild')) {
      return i.reply(whisper('Only the staff member who claimed this ticket can unclaim it.'));
    }
    await db.query('UPDATE tickets SET claimed_by=NULL, claimed_name=NULL WHERE channel_id=$1', [i.channelId]);
  } else {
    // The WHERE clause means only one person can win a simultaneous claim.
    const [won] = await db.query(
      `UPDATE tickets SET claimed_by=$2, claimed_name=$3, first_response_at=COALESCE(first_response_at, now())
       WHERE channel_id=$1 AND status='open' AND claimed_by IS NULL RETURNING id`,
      [i.channelId, i.user.id, i.user.username]);
    if (!won) return i.reply(whisper(`This ticket is already claimed by <@${t.claimed_by}>.`));
    awaiting.delete(i.channelId);
  }
  const embed = EmbedBuilder.from(i.message.embeds[0]);
  const fields = (embed.data.fields ?? []).filter((f) => f.name !== 'Claimed by');
  if (!release) fields.push({ name: 'Claimed by', value: `<@${i.user.id}>` });
  await i.update({ embeds: [embed.setFields(fields)], components: [ticketRow(!release)] });
  await i.channel.send({
    content: release ? `${i.user} has released this ticket.` : `${i.user} has claimed this ticket and will assist you.`,
    allowedMentions: { parse: [] },
  });
}

module.exports = { claim, panel, start, onMessage, showForm, create, close, markClosed };
