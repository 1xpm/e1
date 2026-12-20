const config = require('./config');
const db = require('./db');
const { whisper } = require('./ui');

const REASON = 'Category access change';

// /categoryaccess: hide a category (and its channels) from the Londoner role, show it, or put it back to default.
async function change(i) {
  await i.deferReply(whisper());
  if (!i.memberPermissions.has('Administrator')) return i.editReply('Only administrators can run this command.');
  const londoner = config.verifiedRole && i.guild.roles.cache.get(config.verifiedRole);
  if (!londoner) return i.editReply('Add VERIFIED_ROLE_ID (your Londoner role) to the bot variables first.');

  const category = i.options.getChannel('category', true);
  const access = i.options.getString('access', true);
  const except = i.options.getRole('except_role') ? i.guild.roles.cache.get(i.options.getRole('except_role').id) : null;
  if (except?.id === londoner.id) return i.editReply('The exception role cannot be the Londoner role.');

  const [saved] = await db.query("SELECT value FROM verify_config WHERE key='category'");
  if (saved?.value === category.id) {
    return i.editReply('That is your verification category. Use /setupverification to manage it.');
  }

  const all = await i.guild.channels.fetch();
  const targets = [...all.values()].filter((ch) => ch?.permissionOverwrites && (ch.id === category.id || ch.parentId === category.id));
  // hide: Londoner cannot see it, except_role still can. show: Londoner can see it. reset: back to the default.
  const londonerView = { hide: false, show: true, reset: null }[access];
  const exceptView = { hide: true, show: null, reset: null }[access];

  let done = 0;
  let failed = 0;
  for (const ch of targets) {
    try {
      await ch.permissionOverwrites.edit(londoner, { ViewChannel: londonerView }, { reason: REASON });
      if (except) await ch.permissionOverwrites.edit(except, { ViewChannel: exceptView }, { reason: REASON });
      done++;
    } catch (e) {
      failed++;
      console.error(`Category access failed for ${ch.name}:`, e.message);
    }
  }
  const result = {
    hide: `${londoner} can no longer see **${category.name}**.` + (except ? ` ${except} still can.` : ''),
    show: `${londoner} can now see **${category.name}**.`,
    reset: `**${category.name}** is back to its default access for ${londoner}.`,
  }[access];
  await i.editReply([result, `Updated **${done}** channels.`,
    failed ? `I could not update **${failed}** channels. Check that I can view and manage them.` : ''].filter(Boolean).join('\n'));
}

module.exports = { change };
