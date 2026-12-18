const { EmbedBuilder, escapeMarkdown, MessageFlags } = require('discord.js');
const config = require('./config');

const embed = (title, description) => {
  const e = new EmbedBuilder().setColor(0x1f7a4d).setTitle(title).setTimestamp();
  if (description) e.setDescription(description.slice(0, 4096));
  return e;
};
const list = (lines, empty) => {
  if (!lines.length) return empty;
  let out = '';
  for (let i = 0; i < lines.length; i++) {
    if (out.length + lines[i].length > 3900) return `${out}...and ${lines.length - i} more`;
    out += `${lines[i]}\n`;
  }
  return out;
};
const md = (s) => escapeMarkdown(String(s ?? ''));
const isStaff = (i) => i.memberPermissions?.has('ManageGuild')
  || [config.staffRole, config.lfbStaffRole].some((id) => id && i.member.roles.cache.has(id));
const whisper = (content) => ({ content, flags: MessageFlags.Ephemeral });

module.exports = { embed, list, md, isStaff, whisper };
