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
const startWeb = require('./web');
const { startPolling } = require('./logs');
const { whisper } = require('./ui');

// The members intent is privileged, so only request it when welcome messages are switched on.
const intents = [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages];
if (config.welcomeChannel) intents.push(GatewayIntentBits.GuildMembers);
const client = new Client({ intents });
client.on(Events.GuildMemberAdd, (member) => {
  if (config.welcomeChannel) welcome(member).catch((e) => console.error('Welcome failed:', e.message));
});

client.once(Events.ClientReady, async () => {
  console.log(`Logged in as ${client.user.tag}`);
  try {
    await client.application.commands.set(commands.definitions, config.guildId);
    console.log('Slash commands registered');
  } catch (e) {
    console.error('Command registration failed. Check GUILD_ID and the bot invite:', e.message);
  }
  startPolling(client);
  session.start(client);
  stats.start(client);
  tickets.start(client);
});

client.on(Events.InteractionCreate, async (i) => {
  try {
    if (i.guildId !== config.guildId) return;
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
