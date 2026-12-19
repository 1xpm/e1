const config = require('./config');
const { whisper } = require('./ui');

// /setupverification: Unverified can only see the verification category, and Londoner no longer sees it.
async function setup(i) {
  await i.deferReply(whisper());
  if (!i.memberPermissions.has('Administrator')) return i.editReply('Only administrators can run this command.');
  const unverified = config.unverifiedRole && i.guild.roles.cache.get(config.unverifiedRole);
  const londoner = config.verifiedRole && i.guild.roles.cache.get(config.verifiedRole);
  if (!unverified || !londoner) {
    return i.editReply('Add UNVERIFIED_ROLE_ID and VERIFIED_ROLE_ID (your Londoner role) to the bot variables first.');
  }
  const top = i.guild.members.me.roles.highest.position;
  if (unverified.position >= top || londoner.position >= top) {
    return i.editReply('Move my role above both the Unverified and Londoner roles in Server Settings, then run this again.');
  }
  const verify = i.options.getChannel('category', true);
  const extra = i.options.getChannel('also_visible');
  const within = (ch, parent) => parent && (ch.id === parent.id || ch.parentId === parent.id);

  const channels = await i.guild.channels.fetch();
  let hidden = 0;
  let visible = 0;
  let failed = 0;
  for (const ch of channels.values()) {
    if (!ch?.permissionOverwrites) continue;
    try {
      if (within(ch, verify)) {
        await ch.permissionOverwrites.edit(unverified, {
          ViewChannel: true, ReadMessageHistory: true, SendMessages: false, AddReactions: false,
        }, { reason: 'Verification setup' });
        await ch.permissionOverwrites.edit(londoner, { ViewChannel: false }, { reason: 'Verification setup' });
        visible++;
      } else if (within(ch, extra)) {
        await ch.permissionOverwrites.edit(unverified, {
          ViewChannel: true, ReadMessageHistory: true, SendMessages: false, AddReactions: false,
        }, { reason: 'Verification setup' });
        visible++;
      } else {
        await ch.permissionOverwrites.edit(unverified, { ViewChannel: false }, { reason: 'Verification setup' });
        hidden++;
      }
    } catch (e) {
      failed++;
      console.error(`Verification setup failed for ${ch.name}:`, e.message);
    }
  }
  await i.editReply([
    `Done. ${unverified} can now only see **${visible}** channels and cannot see the other **${hidden}**.`,
    `${londoner} can no longer see the verification category.`,
    failed ? `I could not update **${failed}** channels. Check that I can view and manage them, then run this again.` : '',
  ].filter(Boolean).join('\n'));
}

module.exports = { setup };
