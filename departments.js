// Edit the text here. "short" shows in the dropdown (100 characters max), "about" shows after selecting.
// Optional images in the assets folder: dept-<key>.png (banner) and dept-<key>-logo.png (small logo).
// "apply" adds an Apply Now link button (only the Staff Team has one).
// Optional Railway variable per department: the "discord" one is the link for the Department Discord button.
module.exports = [
  {
    key: 'mps',
    name: 'Metropolitan Police Services',
    short: 'Patrol West London and respond to emergencies.',
    about: 'Protect and serve West London. Officers respond to emergency calls, patrol the streets, ' +
      'investigate crime and keep the community safe.',
    discord: process.env.DEPT_MPS_DISCORD,
  },
  {
    key: 'lfb',
    name: 'London Fire Brigade',
    short: 'Fight fires and carry out rescues.',
    about: 'Respond to fires, rescues and emergencies across West London. Firefighters protect lives and ' +
      'property and work alongside police and highways teams.',
    discord: process.env.DEPT_LFB_DISCORD,
  },
  {
    key: 'nh',
    name: 'National Highways',
    short: 'Keep the roads safe, clear and moving.',
    about: 'Keep the road network safe and moving. Traffic officers manage incidents, closures and ' +
      'breakdowns, recover vehicles and support emergency services at roadside incidents.',
    discord: process.env.DEPT_NH_DISCORD,
  },
  {
    key: 'staff',
    name: 'Staff Team',
    short: 'Help run and moderate the community.',
    about: 'Help run the community. Staff moderate the server, host sessions, support players and uphold ' +
      'our rules. Members are chosen for maturity, activity and good judgement.',
    discord: process.env.DEPT_STAFF_DISCORD,
    apply: 'https://melon.ly/form/7507158158683410432',
  },
];
