const fs = require('fs');
const path = require('path');
const {
  ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MediaGalleryBuilder,
  MessageFlags, ModalBuilder, SeparatorBuilder, TextDisplayBuilder, TextInputBuilder, TextInputStyle,
} = require('discord.js');
const config = require('./config');
const { whisper } = require('./ui');

const ASSETS = path.join(__dirname, '..', 'assets');

async function panel(i) {
  await i.deferReply(whisper());
  const files = [];
  const box = new ContainerBuilder().setAccentColor(0x565eab);
  const addImage = (name) => {
    const file = path.join(ASSETS, name);
    if (!fs.existsSync(file)) return;
    files.push(new AttachmentBuilder(file, { name }));
    box.addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems((item) => item.setURL(`attachment://${name}`)));
  };

  addImage('verify-banner.png');
  box.addTextDisplayComponents(new TextDisplayBuilder().setContent([
    `Verification in **${config.serverName}** is *essential* to gain **full access** to the server and its features.`,
    '',
    '**Why verify?**',
    '- **Keep the community safe** from bots, spam and raid accounts.',
    '- **Unlock the server**, including channels, sessions and events.',
    '- **Join the roleplay** and hear about server start-ups.',
    '- **Get support** and apply to our departments.',
    '',
    '**Getting started**',
    '- Click the **Verify** button below.',
    '- Type the *4-digit code* shown in the pop-up.',
    '',
    '> By verifying, you agree to follow our **server rules** and Discord’s Terms of Service.',
  ].join('\n')));
  addImage('verify-footer.png');
  box.addSeparatorComponents(new SeparatorBuilder());
  box.addActionRowComponents(new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('verify:start').setLabel('Verify').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('verify:brand').setLabel(config.serverName).setEmoji('🛡️')
      .setStyle(ButtonStyle.Secondary).setDisabled(true),
  ));

  await i.channel.send({ components: [box], files, flags: MessageFlags.IsComponentsV2 });
  await i.deleteReply();
}

const getRole = (i) => (config.verifiedRole ? i.guild.roles.cache.get(config.verifiedRole) : null);

async function start(i) {
  const role = getRole(i);
  if (!role) return i.reply(whisper('Verification is not set up yet. Please tell a staff member.'));
  if (i.member.roles.cache.has(role.id)) return i.reply(whisper('You are already verified.'));
  const code = String(Math.floor(1000 + Math.random() * 9000));
  const input = new TextInputBuilder().setCustomId('code').setLabel(`Type this code: ${code}`)
    .setStyle(TextInputStyle.Short).setMinLength(4).setMaxLength(4).setRequired(true);
  return i.showModal(new ModalBuilder().setCustomId(`verify:submit:${code}`).setTitle('Verification')
    .addComponents(new ActionRowBuilder().addComponents(input)));
}

async function submit(i, code) {
  await i.deferReply(whisper());
  if (i.fields.getTextInputValue('code').trim() !== code) {
    return i.editReply('That code did not match. Press **Verify** to try again.');
  }
  try {
    await i.member.roles.add(getRole(i));
    if (config.unverifiedRole) await i.member.roles.remove(config.unverifiedRole);
    await i.editReply(`✅ You are verified. Welcome to **${config.serverName}**!`);
  } catch (e) {
    console.error('Verification failed:', e.message);
    await i.editReply('I could not give you the role. Staff: give me Manage Roles and move my role above the verified role.');
  }
}

module.exports = { panel, start, submit };
