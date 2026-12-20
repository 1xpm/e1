const config = require('./config');
const db = require('./db');
const { whisper } = require('./ui');

const SEE = ['ViewChannel', 'ReadMessageHistory', 'SendMessages', 'AddReactions'];
const REASON = 'Verification setup';

const within = (ch, parentId) => Boolean(parentId) && (ch.id === parentId || ch.parentId === parentId);

async function settings() {
  const rows = await db.query('SELECT key, value FROM verify_config');
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}
const save = (key, value) => db.query(
  'INSERT INTO verify_config (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=$2', [key, value ?? '']);

// Roles that may only see the verification area: the automatic Unverified role plus any added with /verifyrole.
async function restrictedRoleIds() {
  const extra = (await db.query('SELECT role_id FROM verify_roles')).map((r) => r.role_id);
  return [...new Set([config.unverifiedRole, ...extra].filter(Boolean))];
}

// Makes one role see only the verification category (and the optional extra channel).
async function restrict(channels, role, verifyId, extraId) {
  const out = { hidden: 0, visible: 0, failed: 0 };
  for (const ch of channels.values()) {
    if (!ch?.permissionOverwrites) continue;
    try {
      if (within(ch, verifyId) || within(ch, extraId)) {
        await ch.permissionOverwrites.edit(role, {
          ViewChannel: true, ReadMessageHistory: true, SendMessages: false, AddReactions: false,
        }, { reason: REASON });
        out.visible++;
      } else {
        await ch.permissionOverwrites.edit(role, { ViewChannel: false }, { reason: REASON });
        out.hidden++;
      }
    } catch (e) {
      out.failed++;
      console.error(`Verification setup failed for ${ch.name}:`, e.message);
    }
  }
  return out;
}

// Undoes restrict() for one role, leaving any other permissions you set for it alone.
async function release(channels, role) {
  let failed = 0;
  for (const ch of channels.values()) {
    if (!ch?.permissionOverwrites) continue;
    try {
      await ch.permissionOverwrites.edit(role, Object.fromEntries(SEE.map((p) => [p, null])), { reason: REASON });
    } catch (e) {
      failed++;
      console.error(`Could not release ${ch.name}:`, e.message);
    }
  }
  return failed;
}

// Londoner gets an explicit "see channel" on every channel that members can normally see, so it beats any
// role that hides the channel. Private channels (hidden from @everyone) and categories you hid from
// Londoner with /categoryaccess are left alone.
async function grantLondoner(guild, channels, londoner, verifyId) {
  const out = { granted: 0, private: 0, hiddenByYou: 0, failed: 0 };
  for (const ch of channels.values()) {
    if (!ch?.permissionOverwrites || within(ch, verifyId)) continue;
    if (ch.permissionOverwrites.cache.get(londoner.id)?.deny.has('ViewChannel')) { out.hiddenByYou++; continue; }
    if (!ch.permissionsFor(guild.roles.everyone)?.has('ViewChannel')) { out.private++; continue; }
    try {
      await ch.permissionOverwrites.edit(londoner, { ViewChannel: true }, { reason: REASON });
      out.granted++;
    } catch (e) {
      out.failed++;
      console.error(`Could not grant Londoner access to ${ch.name}:`, e.message);
    }
  }
  return out;
}

const tooLow = (i, ...roles) => roles.some((r) => r.position >= i.guild.members.me.roles.highest.position);
const adminOnly = (i) => i.memberPermissions.has('Administrator');

// /setupverification: restricted roles can only see the verification category, and Londoner no longer sees it.
async function setup(i) {
  await i.deferReply(whisper());
  if (!adminOnly(i)) return i.editReply('Only administrators can run this command.');
  const londoner = config.verifiedRole && i.guild.roles.cache.get(config.verifiedRole);
  const unverified = config.unverifiedRole && i.guild.roles.cache.get(config.unverifiedRole);
  if (!unverified || !londoner) {
    return i.editReply('Add UNVERIFIED_ROLE_ID and VERIFIED_ROLE_ID (your Londoner role) to the bot variables first.');
  }
  if (tooLow(i, unverified, londoner)) {
    return i.editReply('Move my role above both the Unverified and Londoner roles in Server Settings, then run this again.');
  }
  const verify = i.options.getChannel('category', true);
  const extra = i.options.getChannel('also_visible');
  await save('category', verify.id);
  await save('also_visible', extra?.id);

  const channels = await i.guild.channels.fetch();
  const lines = [];
  let failed = 0;
  for (const id of await restrictedRoleIds()) {
    const role = i.guild.roles.cache.get(id);
    if (!role) continue;
    const r = await restrict(channels, role, verify.id, extra?.id);
    failed += r.failed;
    lines.push(`${role} can see **${r.visible}** channels and cannot see **${r.hidden}**.`);
  }
  for (const ch of channels.values()) {
    if (!ch?.permissionOverwrites || !within(ch, verify.id)) continue;
    await ch.permissionOverwrites.edit(londoner, { ViewChannel: false }, { reason: REASON })
      .catch((e) => { failed++; console.error(e.message); });
  }
  const g = await grantLondoner(i.guild, channels, londoner, verify.id);
  failed += g.failed;
  await i.editReply([...lines, `${londoner} can no longer see the verification category.`,
    `${londoner} now overrides the roles above on **${g.granted}** channels.` +
      (g.private ? ` I skipped **${g.private}** private channels so they stay private.` : '') +
      (g.hiddenByYou ? ` **${g.hiddenByYou}** channels you hid from Londoner stay hidden.` : ''),
    failed ? `I could not update **${failed}** channels. Check that I can view and manage them, then run this again.` : '']
    .filter(Boolean).join('\n'));
}

// /verifyrole add|remove|list
async function manageRoles(i) {
  await i.deferReply(whisper());
  if (!adminOnly(i)) return i.editReply('Only administrators can run this command.');
  const sub = i.options.getSubcommand();
  const ids = await restrictedRoleIds();

  if (sub === 'list') {
    return i.editReply(ids.length
      ? `Roles that can only see the verification area:\n${ids.map((id) => `<@&${id}>${id === config.unverifiedRole ? ' (given automatically to new members)' : ''}`).join('\n')}`
      : 'No roles are set up yet.');
  }
  const role = i.options.getRole('role', true);
  const cached = i.guild.roles.cache.get(role.id);
  if (sub === 'remove') {
    if (role.id === config.unverifiedRole) return i.editReply('The Unverified role is set in the bot variables. Remove UNVERIFIED_ROLE_ID there to stop using it.');
    const [done] = await db.query('DELETE FROM verify_roles WHERE role_id=$1 RETURNING role_id', [role.id]);
    if (!done) return i.editReply(`${role} is not on the list.`);
    const failed = await release(await i.guild.channels.fetch(), cached);
    return i.editReply(`${role} can see the server normally again.` + (failed ? ` I could not update ${failed} channels.` : ''));
  }

  // add
  if (role.id === i.guild.id || cached.managed) return i.editReply('That role cannot be used.');
  if (role.id === config.verifiedRole) return i.editReply('That is your Londoner role. It must be able to see the server.');
  if (ids.includes(role.id)) return i.editReply(`${role} is already on the list.`);
  const { category, also_visible: extra } = await settings();
  if (!category) return i.editReply('Run /setupverification first so I know which category to leave visible.');
  const channels = await i.guild.channels.fetch();
  if (!channels.has(category)) return i.editReply('The saved verification category no longer exists. Run /setupverification again.');
  const r = await restrict(channels, cached, category, extra || null);
  await db.query('INSERT INTO verify_roles (role_id) VALUES ($1) ON CONFLICT DO NOTHING', [role.id]);
  return i.editReply(`${role} can now only see the verification area (**${r.visible}** channels visible, **${r.hidden}** hidden).` +
    (r.failed ? ` I could not update ${r.failed} channels.` : '') +
    '\nGive someone this role by hand to restrict them. It is not handed out automatically.');
}

module.exports = { setup, manageRoles };
