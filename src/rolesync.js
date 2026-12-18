const config = require('./config');
const { whisper } = require('./ui');

const enabled = () => Boolean(config.lfbGuildId && config.roleSync.length);
const syncedRoles = () => [...new Set(config.roleSync.map((p) => p.main))];

// The main-server roles this person should hold, based on their LFB roles. null means not in LFB.
function wanted(source) {
  const out = new Set();
  if (source) for (const p of config.roleSync) if (source.roles.cache.has(p.lfb)) out.add(p.main);
  return out;
}

async function reconcile(target, source) {
  const want = wanted(source);
  let added = 0;
  let removed = 0;
  for (const id of syncedRoles()) {
    const has = target.roles.cache.has(id);
    if (want.has(id) && !has) {
      await target.roles.add(id, 'Synced from LFB rank');
      added++;
    } else if (!want.has(id) && has) {
      await target.roles.remove(id, 'Synced from LFB rank');
      removed++;
    }
  }
  return { added, removed };
}

// source: the member in the LFB server, null if they are not in it, undefined to look them up.
async function syncUser(client, userId, source) {
  if (!enabled()) return;
  const main = client.guilds.cache.get(config.guildId);
  const lfb = client.guilds.cache.get(config.lfbGuildId);
  if (!main || !lfb) return;
  const from = source === undefined ? await lfb.members.fetch({ user: userId, force: true }).catch(() => null) : source;
  const target = await main.members.fetch({ user: userId, force: true }).catch(() => null);
  if (target) await reconcile(target, from);
}

// /syncroles: checks every member of the main server once.
async function syncAll(i) {
  await i.deferReply(whisper());
  if (i.guildId !== config.guildId) return i.editReply('Run this command in the main server.');
  if (!enabled()) return i.editReply('Role sync is not set up. Add LFB_GUILD_ID and ROLE_SYNC to the bot variables.');
  const lfb = i.client.guilds.cache.get(config.lfbGuildId);
  if (!lfb) return i.editReply('I am not in the LFB server.');
  const [lfbMembers, mainMembers] = await Promise.all([lfb.members.fetch(), i.guild.members.fetch()]);
  let added = 0;
  let removed = 0;
  let failed = 0;
  for (const member of mainMembers.values()) {
    if (member.user.bot) continue;
    try {
      const r = await reconcile(member, lfbMembers.get(member.id) ?? null);
      added += r.added;
      removed += r.removed;
    } catch (e) {
      failed++;
      console.error(`Role sync failed for ${member.id}:`, e.message);
    }
  }
  await i.editReply(`Role sync finished. Roles added: **${added}**. Roles removed: **${removed}**.` +
    (failed ? ` Could not update **${failed}** members. Check that my role is above the synced roles.` : ''));
}

module.exports = { enabled, syncUser, syncAll };
