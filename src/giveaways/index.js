const createGiveaways = require('./giveaways');
const createPolls = require('./polls');

/**
 * createGiveawaySystem({ client, pool, color, staffRoleId })
 *   client       your discord.js Client
 *   pool         a pg Pool (same database your bot already uses is fine)
 *   color        accent colour for the messages (default #565eab)
 *   staffRoleId  optional role that may manage giveaways and polls, besides people with Manage Server
 * Returns { commands, start, handle }.
 */
function createGiveawaySystem({ client, pool, color = 0x565eab, staffRoleId = null }) {
  const db = async (text, params) => (await pool.query(text, params)).rows;
  const isStaff = (i) => Boolean(i.memberPermissions?.has('ManageGuild')
    || (staffRoleId && i.member?.roles?.cache?.has(staffRoleId)));
  const ctx = { client, db, color, isStaff };
  const giveaways = createGiveaways(ctx);
  const polls = createPolls(ctx);

  const init = () => pool.query(`
    CREATE TABLE IF NOT EXISTS gw_giveaways (
      id SERIAL PRIMARY KEY, guild_id TEXT NOT NULL, channel_id TEXT NOT NULL, message_id TEXT,
      host_id TEXT NOT NULL, prize TEXT NOT NULL, winners INT NOT NULL DEFAULT 1,
      ends_at TIMESTAMPTZ NOT NULL, required_role TEXT, status TEXT NOT NULL DEFAULT 'active',
      winner_ids TEXT[] NOT NULL DEFAULT '{}', created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS gw_entries (
      giveaway_id INT NOT NULL REFERENCES gw_giveaways(id) ON DELETE CASCADE, user_id TEXT NOT NULL,
      PRIMARY KEY (giveaway_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS gw_polls (
      id SERIAL PRIMARY KEY, guild_id TEXT NOT NULL, channel_id TEXT NOT NULL, message_id TEXT,
      host_id TEXT NOT NULL, question TEXT NOT NULL, options JSONB NOT NULL, multiple BOOLEAN NOT NULL DEFAULT false,
      ends_at TIMESTAMPTZ, status TEXT NOT NULL DEFAULT 'open', created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS gw_votes (
      poll_id INT NOT NULL REFERENCES gw_polls(id) ON DELETE CASCADE, user_id TEXT NOT NULL, option_idx INT NOT NULL,
      PRIMARY KEY (poll_id, user_id, option_idx)
    );
  `);

  let timer;
  async function start() {
    await init();
    const run = async () => {
      await giveaways.tick().catch((e) => console.error('Giveaway check failed:', e.message));
      await polls.tick().catch((e) => console.error('Poll check failed:', e.message));
    };
    clearInterval(timer);
    timer = setInterval(run, 15_000);
    await run();
  }

  // Call this from your interactionCreate handler. It returns true when it handled the interaction.
  async function handle(i) {
    try {
      if (i.isChatInputCommand() && i.commandName === 'giveaway') await giveaways.command(i);
      else if (i.isChatInputCommand() && i.commandName === 'poll') await polls.command(i);
      else if (i.isButton() && i.customId.startsWith('gw:')) await giveaways.button(i);
      else if (i.isButton() && i.customId.startsWith('pl:')) await polls.button(i);
      else return false;
    } catch (e) {
      console.error('Giveaway or poll interaction failed:', e);
      const reply = { content: 'Something went wrong. Please try again.', flags: 64 };
      await (i.deferred || i.replied ? i.followUp(reply) : i.reply(reply)).catch(() => {});
    }
    return true;
  }

  return { commands: [giveaways.definition.toJSON(), polls.definition.toJSON()], start, handle };
}

module.exports = { createGiveawaySystem };
