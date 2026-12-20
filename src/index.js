const { Client, Events, GatewayIntentBits } = require('discord.js');
const config = require('./config');
const db = require('./db');
const commands = require('./commands');
const ssu = require('./ssu');
const tickets = require('./tickets');
const verification = require('./verification');
const session = require('./session');
const stats = require('./stats');
const welcome = require('./welcome');
const rules = require('./rules');
const applications = require('./applications');
const rolesync = require('./rolesync');
const boosters = require('./boosters');
const { createGiveawaySystem } = require('./giveaways');
const startWeb = require('./web');
const { startPolling } = require('./logs');
const { whisper } = require('./ui');

// The members intent is privileged, so only request it when welcome messages or LFB role sync need it.
const intents = [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages];
if (config.welcomeChannel || config.lfbGuildId || config.unverifiedRole || config.boosterRole) intents.push(GatewayIntentBits.GuildMembers);
const client = new Client({ intents });
const giveaways = createGiveawaySystem({ client, pool: db.pool, color: 0x565eab, staffRoleId: config.staffRole });
const logError = (label) => (e) => console.error(`${label}:`, e.message);
client.on(Events.GuildMemberAdd, (member) => {
  // New members are held in Unverified until they pass verification.
  if (config.unverifiedRole && member.guild.id === config.guildId && !member.user.bot) {
    member.roles.add(config.unverifiedRole, 'New member, awaiting verification').catch(logError('Could not give the Unverified role'));
  }
  if (config.welcomeChannel) welcome(member).catch(logError('Welcome failed'));
  // Someone who already holds an LFB rank gets their main server role when they join.
  if (member.guild.id === config.guildId) rolesync.syncUser(client, member.id).catch(logError('Role sync failed'));
});
// LFB rank changes: roles added or removed there are mirrored in the main server.
client.on(Events.GuildMemberUpdate, (_, member) => {
  if (member.guild.id === config.lfbGuildId) rolesync.syncUser(client, member.id, member).catch(logError('Role sync failed'));
  if (member.guild.id === config.guildId) boosters.syncMember(member).catch(logError('Booster role failed'));
});
client.on(Events.GuildMemberRemove, (member) => {
  if (member.guild.id === config.lfbGuildId) rolesync.syncUser(client, member.id, null).catch(logError('Role sync failed'));
});

client.once(Events.ClientReady, async () => {
  console.log(`Logged in as ${client.user.tag}`);
  try {
    await client.application.commands.set([...commands.definitions, ...giveaways.commands], config.guildId);
    console.log('Slash commands registered');
  } catch (e) {
    console.error('Command registration failed. Check GUILD_ID and the bot invite:', e.message);
  }
  if (config.lfbGuildId) {
    try {
      await client.application.commands.set(commands.definitions.filter((c) => ['promote', 'demote', 'strike'].includes(c.name)), config.lfbGuildId);
      console.log('LFB slash commands registered');
    } catch (e) {
      console.error('LFB command registration failed. Is the bot in the LFB server?', e.message);
    }
  }
  startPolling(client);
  giveaways.start().catch((e) => console.error('Giveaways could not start:', e.message));
  session.start(client);
  stats.start(client);
  tickets.start(client);
});

client.on(Events.InteractionCreate, async (i) => {
  try {
    const inLfb = config.lfbGuildId && i.guildId === config.lfbGuildId;
    if (i.guildId !== config.guildId && !(inLfb && i.isChatInputCommand() && ['promote', 'demote', 'strike'].includes(i.commandName))) return;
    if (await giveaways.handle(i)) return;
    if (i.isChatInputCommand()) return await commands.run(i);
    if (i.isModalSubmit() && i.customId.startsWith('ticket:submit')) {
      return await tickets.create(i, i.customId.split(':')[2]);
    }
    if (i.isModalSubmit() && i.customId.startsWith('verify:submit')) {
      return await verification.submit(i, i.customId.split(':')[2]);
    }
    if (i.isStringSelectMenu() && i.customId === 'apps:select') return await applications.show(i);
    if (!i.isButton()) return;
    if (i.customId.startsWith('rules:')) return await rules.show(i, i.customId.split(':')[1]);
    if (i.customId === 'verify:start') return await verification.start(i);
    const [area, action, id] = i.customId.split(':');
    if (area === 'ssu') await ssu.button(i, action, Number(id));
    else if (action === 'open') await tickets.showForm(i, id);
    else if (action === 'close') await tickets.close(i);
    else if (action === 'claim' || action === 'unclaim') await tickets.claim(i, action === 'unclaim');
  } catch (e) {
    console.error('Interaction failed:', e);
    const msg = `Something went wrong: ${e.message}`.slice(0, 500);
    const send = i.deferred || i.replied ? i.followUp(whisper(msg)) : i.reply(whisper(msg));
    await send.catch(() => {});
  }
});

client.on(Events.MessageCreate, (m) => {
  if (m.guildId === config.guildId) tickets.onMessage(m).catch((e) => console.error(e.message));
});
client.on(Events.ChannelDelete, (c) => tickets.markClosed(c.id).catch((e) => console.error(e.message)));
client.on(Events.Error, (e) => console.error('Discord error:', e.message));

(async () => {
  await db.init();
  startWeb(client);
  await client.login(config.token);
})().catch((e) => {
  console.error('Startup failed:', e.message);
  process.exit(1);
});

process.on('SIGTERM', async () => {
  await client.destroy();
  await db.pool.end();
  process.exit(0);
});
