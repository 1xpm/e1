const fs = require('fs');
const path = require('path');
const {
  ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MediaGalleryBuilder,
  MessageFlags, SectionBuilder, SeparatorBuilder, SeparatorSpacingSize, StringSelectMenuBuilder, TextDisplayBuilder, ThumbnailBuilder,
} = require('discord.js');
const config = require('./config');
const db = require('./db');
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
    // Empty space with no divider line.
    gap: () => box.addSeparatorComponents(new SeparatorBuilder().setDivider(false).setSpacing(SeparatorSpacingSize.Large)),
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

const KINDS = { fastpass: 'Fast Pass', direct: 'Direct Entry', application: 'Application' };

// Anything not set yet counts as closed.
async function statuses() {
  const map = {};
  try {
    for (const r of await db.query('SELECT dept, kind, status FROM dept_status')) (map[r.dept] ??= {})[r.kind] = r.status;
  } catch (e) {
    // The department info still shows if the status table is not ready.
    console.error('Could not read department statuses:', e.message);
  }
  return (key) => Object.fromEntries(Object.keys(KINDS).map((k) => [k, map[key]?.[k] === 'open' ? 'Open' : 'Closed']));
}

const statusLines = (st) => Object.entries(KINDS).map(([key, label]) => `${label}: **${st[key]}**`);

async function buildPanel(guild) {
  const k = kit();
  const statusOf = await statuses();
  const emoji = await mailEmoji(guild);
  k.image('applications-banner.png');
  k.gap();
  k.section(`## ${emoji} Applications`.replace('##  ', '## ') +
    '\nSelect a department below to view its details and apply.\n-# Applications are reviewed by Server Management and Staff.',
    'applications-logo.png');
  k.line();
  k.box.addTextDisplayComponents(k.text('-# RECRUITMENT STATUS'));
  for (const d of departments) {
    k.gap();
    k.section([`### ${d.name}`, `-# ${d.short}`, ...statusLines(statusOf(d.key))].join('\n'), `dept-${d.key}-logo.png`);
  }
  k.gap();
  k.line();
  k.box.addActionRowComponents(new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder().setCustomId('apps:select').setPlaceholder('Select a department')
      .addOptions(departments.map((d) => ({ label: d.name, description: d.short, value: d.key })))));
  k.image('applications-footer.png');
  return { components: [k.box], files: k.files, flags: MessageFlags.IsComponentsV2 };
}

async function panel(i) {
  await i.deferReply(whisper());
  const message = await i.channel.send(await buildPanel(i.guild));
  await db.query(
    `INSERT INTO panels (name, channel_id, message_id) VALUES ('applications',$1,$2)
     ON CONFLICT (name) DO UPDATE SET channel_id=$1, message_id=$2`, [message.channelId, message.id]);
  await i.deleteReply();
}

// /applicationstatus: staff change a status, then the posted panel is refreshed.
async function setStatus(i) {
  await i.deferReply(whisper());
  const dept = i.options.getString('department');
  const kind = i.options.getString('type');
  const status = i.options.getString('status');
  const keys = dept === 'all' ? departments.map((d) => d.key) : [dept];
  for (const key of keys) {
    await db.query(
      `INSERT INTO dept_status (dept, kind, status) VALUES ($1,$2,$3)
       ON CONFLICT (dept, kind) DO UPDATE SET status=$3`, [key, kind, status]);
  }
  let refreshed = true;
  try {
    const [saved] = await db.query("SELECT * FROM panels WHERE name='applications'");
    if (saved) {
      const channel = await i.client.channels.fetch(saved.channel_id);
      const message = await channel.messages.fetch(saved.message_id);
      await message.edit({ ...(await buildPanel(i.guild)), attachments: [] });
    }
  } catch (e) {
    refreshed = false;
    console.error('Applications panel refresh failed:', e.message);
  }
  const name = dept === 'all' ? 'All departments' : departments.find((d) => d.key === dept).name;
  await i.editReply(`${name}: ${KINDS[kind]} is now **${status === 'open' ? 'Open' : 'Closed'}**.` +
    (refreshed ? '' : ' I could not refresh the panel. Run /applicationspanel again.'));
}

async function show(i) {
  const d = departments.find((x) => x.key === i.values[0]);
  if (!d) return i.reply(whisper('This menu is out of date. Ask staff to post a new panel.'));
  const k = kit();
  const st = (await statuses())(d.key);
  k.image(`dept-${d.key}.png`);
  k.line();
  k.section(`## ${d.name}\n${d.about}`, `dept-${d.key}-logo.png`);
  k.line();
  k.gap();
  k.box.addTextDisplayComponents(k.text(['-# RECRUITMENT STATUS', ...statusLines(st)].join('\n')));
  k.gap();
  const link = (label, url) => new ButtonBuilder().setLabel(label).setStyle(ButtonStyle.Link).setURL(url);
  const buttons = [];
  if (d.discord?.startsWith('https://')) buttons.push(link('Department Discord', d.discord));
  if (d.apply) {
    const open = st.application === 'Open';
    buttons.push(link(open ? 'Apply Now' : 'Applications Closed', d.apply).setDisabled(!open));
  }
  if (buttons.length) {
    k.line();
    k.box.addActionRowComponents(new ActionRowBuilder().addComponents(buttons));
  }
  await i.reply({ components: [k.box], files: k.files, flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });
}

module.exports = { panel, show, setStatus, departments };
