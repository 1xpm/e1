const { ChannelType, SlashCommandBuilder } = require('discord.js');
const db = require('./db');
const erlc = require('./erlc');
const discordStats = require('./discordStats');
const ssu = require('./ssu');
const tickets = require('./tickets');
const verification = require('./verification');
const session = require('./session');
const stats = require('./stats');
const rules = require('./rules');
const applications = require('./applications');
const ranks = require('./ranks');
const rolesync = require('./rolesync');
const verifysetup = require('./verifysetup');
const categoryaccess = require('./categoryaccess');
const boosters = require('./boosters');
const { embed, list, md, isStaff, whisper } = require('./ui');
const { joinLine, killLine } = require('./logs');

const cmd = (name, description) => new SlashCommandBuilder().setName(name).setDescription(description);

const definitions = [
  cmd('status', 'ER:LC server status'),
  cmd('players', 'Players currently in the server'),
  cmd('queue', 'Players waiting to join'),
  cmd('vehicles', 'Spawned vehicles')
    .addStringOption((o) => o.setName('owner').setDescription('Filter by Roblox username')),
  cmd('plate', 'Look up a spawned vehicle by plate')
    .addStringOption((o) => o.setName('plate').setDescription('Plate, full or partial').setRequired(true)),
  cmd('discord', 'Discord server stats'),
  cmd('joinlogs', 'Recent joins and leaves (staff)'),
  cmd('killlogs', 'Recent kills (staff)'),
  cmd('ssu', 'Start a server start-up vote (staff)')
    .addIntegerOption((o) => o.setName('votes').setDescription('Votes needed').setMinValue(1).setMaxValue(100)),
  cmd('ticketpanel', 'Post the ticket button in this channel (staff)'),
  cmd('verifypanel', 'Post the verification panel in this channel (staff)'),
  cmd('sessionpanel', 'Post the live session panel in this channel (staff)'),
  cmd('statschannels', 'Create the live Server Info channels (staff)'),
  cmd('rulespanel', 'Post the rules panel in this channel (staff)'),
  cmd('applicationspanel', 'Post the applications panel in this channel (staff)'),
  cmd('applicationstatus', 'Open or close Fast Pass, Direct Entry or Applications (staff)')
    .addStringOption((o) => o.setName('department').setDescription('Which department').setRequired(true).addChoices(
      ...require('./departments').map((d) => ({ name: d.name, value: d.key })),
      { name: 'All departments', value: 'all' }))
    .addStringOption((o) => o.setName('type').setDescription('What to change').setRequired(true).addChoices(
      { name: 'Fast Pass', value: 'fastpass' }, { name: 'Direct Entry', value: 'direct' },
      { name: 'Application', value: 'application' }))
    .addStringOption((o) => o.setName('status').setDescription('New status').setRequired(true).addChoices(
      { name: 'Open', value: 'open' }, { name: 'Closed', value: 'closed' })),
  cmd('promote', 'Promote a member and send them a DM with the reason (staff)')
    .addUserOption((o) => o.setName('user').setDescription('Who is being promoted').setRequired(true))
    .addRoleOption((o) => o.setName('rank').setDescription('The new rank to give').setRequired(true))
    .addStringOption((o) => o.setName('reason').setDescription('Reason, sent to the member').setRequired(true).setMaxLength(500))
    .addRoleOption((o) => o.setName('previous_rank').setDescription('Their old rank, to remove')),
  cmd('demote', 'Demote a member and send them a DM with the reason (staff)')
    .addUserOption((o) => o.setName('user').setDescription('Who is being demoted').setRequired(true))
    .addRoleOption((o) => o.setName('previous_rank').setDescription('The rank to remove').setRequired(true))
    .addStringOption((o) => o.setName('reason').setDescription('Reason, sent to the member').setRequired(true).setMaxLength(500))
    .addRoleOption((o) => o.setName('rank').setDescription('A lower rank to give instead')),
  cmd('strike', 'Give a member a strike role and send them a DM with the reason (staff)')
    .addUserOption((o) => o.setName('user').setDescription('Who is receiving the strike').setRequired(true))
    .addRoleOption((o) => o.setName('strike').setDescription('The strike role to give').setRequired(true))
    .addStringOption((o) => o.setName('reason').setDescription('Reason, sent to the member').setRequired(true).setMaxLength(500))
    .addRoleOption((o) => o.setName('previous_strike').setDescription('Their earlier strike role, to remove')),
  cmd('setupverification', 'Hide the server from Unverified except the verification category (admin)')
    .addChannelOption((o) => o.setName('category').setDescription('The verification category')
      .setRequired(true).addChannelTypes(ChannelType.GuildCategory))
    .addChannelOption((o) => o.setName('also_visible').setDescription('A channel or category Unverified can also read, such as rules')),
  cmd('verifyrole', 'Choose roles that can only see the verification area (admin)')
    .addSubcommand((s) => s.setName('add').setDescription('Restrict a role to the verification area')
      .addRoleOption((o) => o.setName('role').setDescription('The role').setRequired(true)))
    .addSubcommand((s) => s.setName('remove').setDescription('Give a role normal access again')
      .addRoleOption((o) => o.setName('role').setDescription('The role').setRequired(true)))
    .addSubcommand((s) => s.setName('list').setDescription('Show the restricted roles')),
  cmd('categoryaccess', 'Hide a category from the Londoner role, show it, or reset it (admin)')
    .addChannelOption((o) => o.setName('category').setDescription('The category').setRequired(true).addChannelTypes(ChannelType.GuildCategory))
    .addStringOption((o) => o.setName('access').setDescription('What to do').setRequired(true).addChoices(
      { name: 'Hide from Londoner', value: 'hide' }, { name: 'Show to Londoner', value: 'show' }, { name: 'Back to default', value: 'reset' }))
    .addRoleOption((o) => o.setName('except_role').setDescription('A role that can still see it, such as your staff role')),
  cmd('syncboosters', 'Give the booster role to everyone who is boosting now (staff)'),
  cmd('syncroles', 'Match main server roles to LFB ranks for everyone (staff)'),
].map((c) => c.setDMPermission(false).toJSON());

const vehicleLine = (v) =>
  `**${md(v.Plate || 'No plate')}** ${md(v.Name)} (${md(v.ColorName || 'unknown color')}) owned by ${md(v.Owner)}` +
  (v.Texture ? `, livery: ${md(v.Texture)}` : '');
const clean = (s) => String(s ?? '').replace(/[^a-z0-9]/gi, '').toUpperCase();

const handlers = {
  async status() {
    const s = await erlc.snapshot();
    return embed(md(s.Name)).addFields(
      { name: 'Players', value: `${s.CurrentPlayers}/${s.MaxPlayers}`, inline: true },
      { name: 'Queue', value: String(s.Queue?.length ?? 0), inline: true },
      { name: 'Join code', value: md(s.JoinKey || 'None'), inline: true },
      { name: 'Verification', value: md(s.AccVerifiedReq || 'Unknown'), inline: true },
      { name: 'Team balance', value: s.TeamBalance ? 'On' : 'Off', inline: true },
    );
  },
  async players() {
    const s = await erlc.snapshot();
    const lines = (s.Players ?? []).map(
      (p) => `${md(erlc.playerName(p.Player))}: ${md(p.Team)}${p.Callsign ? ` [${md(p.Callsign)}]` : ''}`,
    );
    return embed(`Players ${s.CurrentPlayers}/${s.MaxPlayers}`, list(lines, 'Nobody is in the server.'));
  },
  async queue() {
    const ids = (await erlc.snapshot()).Queue ?? [];
    const names = await erlc.robloxNames(ids);
    return embed(`Queue (${ids.length})`, list(names.map((n, i) => `${i + 1}. ${md(n)}`), 'The queue is empty.'));
  },
  async vehicles(i) {
    const owner = i.options.getString('owner')?.toLowerCase();
    const found = ((await erlc.snapshot()).Vehicles ?? []).filter((v) => !owner || v.Owner?.toLowerCase() === owner);
    return embed(`Vehicles (${found.length})`, list(found.map(vehicleLine), 'No matching spawned vehicles.'));
  },
  async plate(i) {
    const wanted = clean(i.options.getString('plate'));
    if (!wanted) return embed('Plate lookup', 'Enter at least one letter or number.');
    const found = ((await erlc.snapshot()).Vehicles ?? []).filter((v) => clean(v.Plate).includes(wanted));
    return embed(`Plate lookup: ${wanted}`, list(found.map(vehicleLine), 'No spawned vehicle has that plate.'));
  },
  async discord(i) {
    const s = await discordStats(i.client);
    return embed(md(s.name)).addFields(
      Object.entries({ Members: s.members, Online: s.online, Boosts: s.boosts, Channels: s.channels, Roles: s.roles })
        .map(([name, v]) => ({ name, value: String(v), inline: true })),
    );
  },
  async joinlogs() {
    const rows = await db.query('SELECT * FROM join_logs ORDER BY ts DESC LIMIT 20');
    return embed('Recent joins and leaves', list(rows.map(joinLine), 'No logs yet.'));
  },
  async killlogs() {
    const rows = await db.query('SELECT * FROM kill_logs ORDER BY ts DESC LIMIT 20');
    return embed('Recent kills', list(rows.map(killLine), 'No logs yet.'));
  },
};
const staffOnly = new Set(['joinlogs', 'killlogs', 'ssu', 'ticketpanel', 'verifypanel', 'sessionpanel', 'statschannels', 'rulespanel', 'applicationspanel', 'applicationstatus', 'promote', 'demote', 'strike', 'syncroles', 'setupverification', 'verifyrole', 'categoryaccess', 'syncboosters']);

async function run(i) {
  const name = i.commandName;
  if (staffOnly.has(name) && !isStaff(i)) return i.reply(whisper('Only staff can use this command.'));
  if (name === 'ssu') return ssu.start(i);
  if (name === 'ticketpanel') return tickets.panel(i);
  if (name === 'verifypanel') return verification.panel(i);
  if (name === 'sessionpanel') return session.panel(i);
  if (name === 'statschannels') return stats.setup(i);
  if (name === 'rulespanel') return rules.panel(i);
  if (name === 'applicationspanel') return applications.panel(i);
  if (name === 'applicationstatus') return applications.setStatus(i);
  if (name === 'promote' || name === 'demote' || name === 'strike') return ranks.change(i, name);
  if (name === 'syncroles') return rolesync.syncAll(i);
  if (name === 'setupverification') return verifysetup.setup(i);
  if (name === 'verifyrole') return verifysetup.manageRoles(i);
  if (name === 'categoryaccess') return categoryaccess.change(i);
  if (name === 'syncboosters') return boosters.syncAll(i);
  await i.deferReply(staffOnly.has(name) ? whisper() : {});
  await i.editReply({ embeds: [await handlers[name](i)] });
}

module.exports = { definitions, run };
