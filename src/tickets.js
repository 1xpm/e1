const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, ModalBuilder,
  PermissionFlagsBits: P, TextInputBuilder, TextInputStyle,
} = require('discord.js');
const db = require('./db');
const config = require('./config');
const { embed, md, isStaff, whisper } = require('./ui');

const row = (id, label, style) =>
  new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style));

async function panel(i) {
  await i.channel.send({
    embeds: [embed('Need help?', 'Press the button below to open a private ticket with staff.')],
    components: [row('ticket:open', 'Open ticket', ButtonStyle.Primary)],
  });
  await i.reply(whisper('Ticket panel posted.'));
}

function showForm(i) {
  const input = new TextInputBuilder().setCustomId('reason').setLabel('What do you need help with?')
    .setStyle(TextInputStyle.Paragraph).setMaxLength(1000).setRequired(true);
  return i.showModal(new ModalBuilder().setCustomId('ticket:submit').setTitle('Open a ticket')
    .addComponents(new ActionRowBuilder().addComponents(input)));
}

async function create(i) {
  await i.deferReply(whisper());
  const reason = i.fields.getTextInputValue('reason');
  const [ticket] = await db.query(
    'INSERT INTO tickets (user_id, username, reason) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id',
    [i.user.id, i.user.username, reason],
  );
  if (!ticket) return i.editReply('You already have an open ticket.');
  const allow = [P.ViewChannel, P.SendMessages, P.ReadMessageHistory];
  try {
    const channel = await i.guild.channels.create({
      name: `ticket-${ticket.id}`,
      type: ChannelType.GuildText,
      parent: config.ticketCategory,
      permissionOverwrites: [
        { id: i.guild.roles.everyone.id, deny: [P.ViewChannel] },
        { id: i.user.id, allow },
        { id: i.client.user.id, allow: [...allow, P.ManageChannels, P.EmbedLinks] },
        ...(config.staffRole ? [{ id: config.staffRole, allow }] : []),
      ],
    });
    await db.query('UPDATE tickets SET channel_id=$1 WHERE id=$2', [channel.id, ticket.id]);
    await channel.send({
      content: `<@${i.user.id}>${config.staffRole ? ` <@&${config.staffRole}>` : ''}`,
      embeds: [embed(`Ticket #${ticket.id}`, md(reason))],
      components: [row('ticket:close', 'Close ticket', ButtonStyle.Danger)],
      allowedMentions: { users: [i.user.id], roles: config.staffRole ? [config.staffRole] : [] },
    });
    await i.editReply(`Your ticket is ready: ${channel}`);
  } catch (e) {
    await db.query('DELETE FROM tickets WHERE id=$1', [ticket.id]);
    console.error('Ticket creation failed:', e.message);
    await i.editReply('I could not create the ticket. Ask an admin to check my Manage Channels permission and the category ID.');
  }
}

const markClosed = (channelId) =>
  db.query("UPDATE tickets SET status='closed', closed_at=now() WHERE channel_id=$1 AND status='open'", [channelId]);

async function close(i) {
  const [ticket] = await db.query('SELECT user_id FROM tickets WHERE channel_id=$1', [i.channelId]);
  if (!ticket || (ticket.user_id !== i.user.id && !isStaff(i))) return i.reply(whisper('You cannot close this ticket.'));
  await markClosed(i.channelId);
  await i.reply('Ticket closed. This channel will be deleted in 5 seconds.');
  setTimeout(() => i.channel.delete().catch((e) => console.error(e.message)), 5000);
}

module.exports = { panel, showForm, create, close, markClosed };
