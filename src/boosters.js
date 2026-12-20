const config = require('./config');
const { whisper } = require('./ui');

// The booster role follows boosting: given when someone boosts, removed when they stop.
async function syncMember(member) {
  if (!config.boosterRole || member.guild.id !== config.guildId || member.user.bot) return;
  const boosting = Boolean(member.premiumSince);
  const has = member.roles.cache.has(config.boosterRole);
  if (boosting && !has) await member.roles.add(config.boosterRole, 'Boosting the server');
  else if (!boosting && has) await member.roles.remove(config.boosterRole, 'No longer boosting the server');
}

// /syncboosters: catches up everyone who was boosting before the bot was set up.
async function syncAll(i) {
  await i.deferReply(whisper());
  if (!config.boosterRole) return i.editReply('Add BOOSTER_ROLE_ID to the bot variables first.');
  const role = i.guild.roles.cache.get(config.boosterRole);
  if (!role) return i.editReply('I cannot find the booster role. Check BOOSTER_ROLE_ID.');
  if (role.position >= i.guild.members.me.roles.highest.position) {
    return i.editReply(`Move my role above ${role} in Server Settings, then run this again.`);
  }
  let added = 0;
  let removed = 0;
  let failed = 0;
  for (const member of (await i.guild.members.fetch()).values()) {
    if (member.user.bot) continue;
    const had = member.roles.cache.has(role.id);
    try {
      await syncMember(member);
      if (Boolean(member.premiumSince) && !had) added++;
      if (!member.premiumSince && had) removed++;
    } catch (e) {
      failed++;
      console.error(`Booster sync failed for ${member.id}:`, e.message);
    }
  }
  await i.editReply(`Booster roles updated. Given: **${added}**. Removed: **${removed}**.` + (failed ? ` Could not update **${failed}**.` : ''));
}

module.exports = { syncMember, syncAll };
