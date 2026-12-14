const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const config = require('./config');

// 1 -> 1st, 2 -> 2nd, 11 -> 11th
function ordinal(n) {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  return n + (teen ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
}

async function welcome(member) {
  if (member.guild.id !== config.guildId || member.user.bot) return;
  const channel = await member.guild.channels.fetch(config.welcomeChannel);
  const buttons = [
    new ButtonBuilder().setCustomId('welcome:count').setEmoji('👥').setLabel(String(member.guild.memberCount))
      .setStyle(ButtonStyle.Secondary).setDisabled(true),
  ];
  if (config.infoChannel) {
    buttons.push(new ButtonBuilder().setLabel('Information').setStyle(ButtonStyle.Link)
      .setURL(`https://discord.com/channels/${config.guildId}/${config.infoChannel}`));
  }
  await channel.send({
    content: `👋 **Welcome** ${member}! You have arrived in **${config.serverName}**. You are our **${ordinal(member.guild.memberCount)}** member!`,
    components: [new ActionRowBuilder().addComponents(buttons)],
    allowedMentions: { users: [member.id] },
  });
}

module.exports = welcome;
