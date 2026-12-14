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

async function panel(i) {
  await i.deferReply(whisper());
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
  addImage('ticket-footer.png');
  box.addSeparatorComponents(new SeparatorBuilder());
  box.addActionRowComponents(new ActionRowBuilder().addComponents(
    Object.entries(TYPES).map(([key, t]) => button(`ticket:open:${key}`, t.label, t.style)),
  ));
  addText([`-# ${config.serverName} • Support Department`]);

  await i.channel.send({ components: [box], files, flags: MessageFlags.IsComponentsV2 });
  await i.deleteReply();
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
      parent: config.ticketCategories[type],
      topic: `${info.label} ticket #${ticket.id}`,
      permissionOverwrites: [
        { id: i.guild.roles.everyone.id, deny: [P.ViewChannel] },
        { id: i.user.id, allow },
        { id: i.client.user.id, allow: [...allow, P.ManageChannels] },
        ...roles.map((id) => ({ id, allow })),
      ],
    });
    await db.query('UPDATE tickets SET channel_id=$1 WHERE id=$2', [channel.id, ticket.id]);
    await channel.send({
      content: [`<@${i.user.id}>`, ...roles.map((id) => `<@&${id}>`)].join(' '),
      embeds: [brand(`${info.label} • Ticket #${ticket.id}`)
        .setDescription('Thank you for contacting us. A member of the team will be with you shortly. You may add any supporting evidence below.')
        .addFields(answers).setTimestamp()],
      components: [new ActionRowBuilder().addComponents(button('ticket:close', 'Close Ticket', ButtonStyle.Danger))],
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

const markClosed = (channelId) =>
  db.query("UPDATE tickets SET status='closed', closed_at=now() WHERE channel_id=$1 AND status='open'", [channelId]);

async function close(i) {
  const [ticket] = await db.query('SELECT user_id, type FROM tickets WHERE channel_id=$1', [i.channelId]);
  const allowed = ticket && (ticket.user_id === i.user.id || i.memberPermissions?.has('ManageGuild')
    || handlerRoles(i.guild, ticket.type).some((id) => i.member.roles.cache.has(id)));
  if (!allowed) return i.reply(whisper('You cannot close this ticket.'));
  await i.reply('Ticket closed. This channel will be deleted in 5 seconds.');
  await markClosed(i.channelId);
  setTimeout(() => i.channel.delete().catch((e) => console.error(e.message)), 5000);
}

module.exports = { panel, showForm, create, close, markClosed };
