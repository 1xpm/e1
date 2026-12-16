const fs = require('fs');
const path = require('path');
const {
  ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MediaGalleryBuilder,
  MessageFlags, SectionBuilder, SeparatorBuilder, StringSelectMenuBuilder, TextDisplayBuilder, ThumbnailBuilder,
} = require('discord.js');
const config = require('./config');
const departments = require('./departments');
const { whisper } = require('./ui');

const COLOR = 0x565eab;
const ASSETS = path.join(__dirname, '..', 'assets');

// Builds a container and collects the image files it refers to.
function kit() {
  const files = [];
  const box = new ContainerBuilder().setAccentColor(COLOR);
  const attach = (name) => {
    const file = path.join(ASSETS, name);
    if (!fs.existsSync(file)) return false;
    files.push(new AttachmentBuilder(file, { name }));
    return true;
  };
  return {
    box, files,
    text: (content) => new TextDisplayBuilder().setContent(content),
    line: () => box.addSeparatorComponents(new SeparatorBuilder()),
    image(name) {
      if (attach(name)) box.addMediaGalleryComponents(new MediaGalleryBuilder().addItems((item) => item.setURL(`attachment://${name}`)));
    },
    // A text block, with a small logo on the right when the logo file exists.
    section(content, logo) {
      const text = this.text(content);
      if (logo && attach(logo)) {
        box.addSectionComponents(new SectionBuilder().addTextDisplayComponents(text)
          .setThumbnailAccessory(new ThumbnailBuilder().setURL(`attachment://${logo}`)));
      } else box.addTextDisplayComponents(text);
    },
  };
}

// The wl_mail emoji must exist in this server.
async function mailEmoji(guild) {
  const emojis = await guild.emojis.fetch().catch(() => null);
  return emojis?.find((e) => e.name === 'wl_mail')?.toString() ?? '';
}

async function panel(i) {
  await i.deferReply(whisper());
  const k = kit();
  const emoji = await mailEmoji(i.guild);
  k.image('applications-banner.png');
  k.line();
  k.section(`## ${emoji} Applications: ${config.serverShort}`.replace('##  ', '## ') +
    '\nWelcome to our applications centre. All departments can be seen below. ' +
    'Select a department to see what it does and how to apply.\n\n' +
    '-# Applications are reviewed by Server Management and Staff.', 'applications-logo.png');
  k.line();
  k.box.addActionRowComponents(new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder().setCustomId('apps:select').setPlaceholder('Select a department')
      .addOptions(departments.map((d) => ({ label: d.name, description: d.short, value: d.key })))));
  k.line();
  k.image('applications-footer.png');
  await i.channel.send({ components: [k.box], files: k.files, flags: MessageFlags.IsComponentsV2 });
  await i.deleteReply();
}

async function show(i) {
  const d = departments.find((x) => x.key === i.values[0]);
  if (!d) return i.reply(whisper('This menu is out of date. Ask staff to post a new panel.'));
  const k = kit();
  k.image(`dept-${d.key}.png`);
  k.line();
  k.section(`## ${d.name}\n${d.about}`, `dept-${d.key}-logo.png`);
  k.line();
  const buttons = [];
  if (d.discord?.startsWith('https://')) {
    buttons.push(new ButtonBuilder().setLabel('Department Discord').setStyle(ButtonStyle.Link).setURL(d.discord));
  }
  buttons.push(new ButtonBuilder().setCustomId('ticket:open:application').setLabel('Apply Now').setStyle(ButtonStyle.Secondary));
  k.box.addActionRowComponents(new ActionRowBuilder().addComponents(buttons));
  await i.reply({ components: [k.box], files: k.files, flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });
}

module.exports = { panel, show };
