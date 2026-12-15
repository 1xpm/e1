const fs = require('fs');
const path = require('path');
const {
  ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, EmbedBuilder,
  MediaGalleryBuilder, MessageFlags, SeparatorBuilder, TextDisplayBuilder,
} = require('discord.js');
const config = require('./config');
const { whisper } = require('./ui');

const COLOR = 0x565eab;
const BANNER = path.join(__dirname, '..', 'assets', 'rules-banner.png');

// Edit your rules here. One line per rule.
const RULES = {
  discord: {
    title: 'Discord Rules',
    list: [
      'Treat everyone with respect. No harassment, bullying or hate speech.',
      'Keep all content suitable for every age. No NSFW or graphic material.',
      'No spamming, flooding or unnecessary mentions.',
      'No advertising other servers or services, including in direct messages.',
      'Do not share personal information about yourself or others.',
      'Do not impersonate staff or other members.',
      'Use each channel for its intended purpose.',
      'Follow Discord’s Terms of Service and Community Guidelines.',
      'Follow reasonable instructions from staff. Appeal decisions through a ticket.',
    ],
  },
  game: {
    title: 'Game Rules',
    list: [
      'Stay in character and keep roleplay realistic.',
      'No random deathmatch (killing without a valid roleplay reason).',
      'No vehicle deathmatch (using a vehicle to harm others without reason).',
      'Value your life. Act as you would if the danger were real.',
      'Do not use information gained outside roleplay (metagaming).',
      'Do not force outcomes on other players (powergaming).',
      'Do not leave the game to avoid a roleplay situation.',
      'Drive realistically and obey traffic laws unless your role justifies otherwise.',
      'Respect safe zones and do not start crimes inside them.',
      'Follow staff instructions during scenes and sessions.',
    ],
  },
};

const mention = (id, fallback) => (id ? `<#${id}>` : fallback);
const link = (id, label, style = ButtonStyle.Secondary) =>
  new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);

async function panel(i) {
  await i.deferReply(whisper());
  const box = new ContainerBuilder().setAccentColor(COLOR);
  const text = (content) => new TextDisplayBuilder().setContent(content);
  const line = () => box.addSeparatorComponents(new SeparatorBuilder());

  const intro = text(`## Community Standards | ${config.serverName}\n` +
    'Welcome. Every member is expected to follow these standards. They are enforced by our staff team, ' +
    `who may take action at their discretion. Last updated <t:${Math.floor(Date.now() / 1000)}:R>.`);
  box.addTextDisplayComponents(intro);
  line();
  box.addTextDisplayComponents(
    text('> This channel holds our Discord and in-game rules. For information about roles, joining the team ' +
      `and common questions, visit ${mention(config.aboutChannel, 'our information channel')}.`),
    text(`> Need help? Our team can support you in ${mention(config.supportChannel, 'our support channel')}. ` +
      `Server information is in ${mention(config.sessionChannel, 'our sessions channel')}.`),
  );
  line();
  box.addTextDisplayComponents(text([
    '### About Our Community',
    `${config.serverName} is an ER:LC community focused on realistic and professional roleplay, with police, ` +
      'emergency service and civilian roles, hosted sessions and a dedicated staff team.',
    '',
    '### Before You Take Part',
    '- Read both the Discord rules and the game rules.',
    '- Complete verification to unlock the server.',
    '- Wait for a session to be announced before joining.',
    '- Not knowing a rule is not a defence for breaking it.',
    '',
    '### Enforcement',
    'Staff choose an action based on how serious and how frequent the behaviour is:',
    '**Warning**, **Mute or Kick**, **Temporary Ban**, **Permanent Ban**.',
    '-# Serious offences may skip straight to a ban.',
    '',
    '### Reports and Appeals',
    'Report rule breaking through a ticket and include evidence. To appeal an action, open a ticket, ' +
      'explain what happened and remain respectful while it is reviewed.',
  ].join('\n')));
  line();
  const buttons = [link('rules:discord', RULES.discord.title), link('rules:game', RULES.game.title)];
  if (config.robloxGroup?.startsWith('https://')) {
    buttons.push(new ButtonBuilder().setLabel('Our Roblox Group').setStyle(ButtonStyle.Link).setURL(config.robloxGroup));
  }
  box.addActionRowComponents(new ActionRowBuilder().addComponents(buttons));

  const files = [];
  if (fs.existsSync(BANNER)) {
    line();
    files.push(new AttachmentBuilder(BANNER, { name: 'rules-banner.png' }));
    box.addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems((item) => item.setURL('attachment://rules-banner.png')));
  }
  await i.channel.send({ components: [box], files, flags: MessageFlags.IsComponentsV2 });
  await i.deleteReply();
}

function show(i, key) {
  const rules = RULES[key];
  if (!rules) return i.reply(whisper('This button is out of date.'));
  const embed = new EmbedBuilder().setColor(COLOR).setTitle(rules.title)
    .setDescription(rules.list.map((r, n) => `**${n + 1}.** ${r}`).join('\n\n'));
  return i.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
}

module.exports = { panel, show };
