const config = require('./config');

module.exports = async function discordStats(client) {
  const guild = await client.guilds.fetch({ guild: config.guildId, withCounts: true, force: true });
  const channels = await guild.channels.fetch();
  return {
    name: guild.name,
    members: guild.approximateMemberCount,
    online: guild.approximatePresenceCount,
    boosts: guild.premiumSubscriptionCount ?? 0,
    channels: channels.size,
    roles: guild.roles.cache.size - 1,
  };
};
