const { ButtonStyle } = require('discord.js');

// fields: [label (45 characters max), true for a paragraph box]
module.exports.TYPES = {
  general: {
    label: 'General Support', emoji: '🛠️', style: ButtonStyle.Secondary,
    summary: 'Questions, assistance and server-related issues.',
    fields: [['Subject', false], ['How can we help?', true]],
  },
  staff: {
    label: 'Staff Reports', emoji: '👮', style: ButtonStyle.Secondary,
    summary: 'Staff misconduct, abuse of permissions or inappropriate behaviour.',
    fields: [['Staff member you are reporting', false], ['What happened, and when?', true], ['Evidence links (or "attaching below")', true]],
  },
  player: {
    label: 'Player Reports', emoji: '🚨', style: ButtonStyle.Secondary,
    summary: 'Rule violations, player misconduct or disruptive behaviour.',
    fields: [['Roblox username of the player', false], ['What happened, and when?', true], ['Evidence links (or "attaching below")', true]],
  },
  application: {
    label: 'Applications', emoji: '📋', style: ButtonStyle.Secondary,
    summary: 'Staff, department and other official applications.',
    fields: [['Which application?', false], ['Your time zone and availability', false], ['Relevant experience and why you', true]],
  },
};
