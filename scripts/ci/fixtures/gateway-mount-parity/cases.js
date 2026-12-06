// Gateway configs where a plain JSON reading and the deploy CLI's JSONC
// reader can disagree. `bound` is the MOUNT_<APP> app list that reader binds
// across the top level and each env (`unstable_readConfig`, 4.152.0), or null
// when it rejects the config. `unsafe` marks a config the guard must refuse:
// one with a prototype-changing key, or one the reader rejects.
const fs = require('node:fs');
const path = require('node:path');

const head = `"name": "gw", "main": "src/index.ts", "compatibility_date": "2025-01-01"`;
const svc = (app) =>
  `{ "binding": "MOUNT_${app.toUpperCase()}", "service": "tuturuuu-${app}" }`;
const HELD_APPS = [
  'admin',
  'ai',
  'apps',
  'calendar',
  'chat',
  'cms',
  'contacts',
  'drive',
  'external',
  'finance',
  'forms',
  'git',
  'learn',
  'lms',
  'mail',
  'meet',
  'nova',
  'roadmap',
  'tasks',
  'teach',
  'tools',
];

module.exports = [
  {
    name: 'proto-top',
    unsafe: true,
    bound: ['ai', 'external'],
    source: `{ ${head}, "__proto__": { "services": [ ${svc('ai')}, ${svc('external')} ] } }`,
  },
  {
    name: 'proto-env',
    unsafe: true,
    bound: ['ai', 'external'],
    source: `{ ${head}, "services": [ ${svc('ai')} ], "env": { "production": { "__proto__": { "services": [ ${svc('ai')}, ${svc('external')} ] } } } }`,
  },
  {
    name: 'proto-item',
    unsafe: true,
    bound: ['external'],
    source: `{ ${head}, "services": [ { "__proto__": { "binding": "MOUNT_EXTERNAL" }, "service": "tuturuuu-external" } ] }`,
  },
  {
    name: 'proto-escaped-key',
    unsafe: true,
    bound: ['external'],
    source: `{ ${head}, "__pro\\u0074o__": { "services": [ ${svc('external')} ] } }`,
  },
  // The held External mount config with its services list moved under
  // `__proto__`: all 21 services are bound, MOUNT_EXTERNAL included.
  {
    name: 'proto-held',
    unsafe: true,
    bound: HELD_APPS,
    source: fs.readFileSync(path.join(__dirname, 'proto-held.jsonc'), 'utf8'),
  },
  {
    name: 'constructor-key',
    unsafe: true,
    bound: ['ai'],
    source: `{ ${head}, "constructor": { "services": [ ${svc('external')} ] }, "services": [ ${svc('ai')} ] }`,
  },
  {
    name: 'dup-services-last-empty',
    bound: [],
    source: `{ ${head}, "services": [ ${svc('external')} ], "services": [] }`,
  },
  {
    name: 'dup-services-last-wins',
    bound: ['external'],
    source: `{ ${head}, "services": [], "services": [ ${svc('external')} ] }`,
  },
  {
    name: 'escaped-value',
    bound: ['external'],
    source: `{ ${head}, "services": [ { "binding": "MOUNT_\\u0045XTERNAL", "service": "tuturuuu-external" } ] }`,
  },
  {
    name: 'slashes-in-string',
    bound: ['external'],
    source: `{ ${head}, "vars": { "U": "https://x//y/*z" }, "services": [ ${svc('external')}, ] /* end */ }`,
  },
  {
    name: 'escaped-quote-then-comment',
    bound: ['external'],
    source: `{ ${head}, "vars": { "Q": "a\\\\" }, // c "\n "services": [ ${svc('external')} ] }`,
  },
  {
    name: 'commented-binding',
    bound: ['ai'],
    source: `{ ${head}, "services": [ ${svc('ai')}, // ${svc('external')}\n /* ${svc('playground')} */ ] }`,
  },
  {
    name: 'env-services',
    bound: ['ai', 'drive'],
    source: `{ ${head}, "services": [ ${svc('ai')} ], "env": { "staging": { "services": [ ${svc('drive')} ] } } }`,
  },
  {
    name: 'nbsp-rejected',
    unsafe: true,
    bound: null,
    source: `{ ${head}, "services": [ ${svc('external')} ] }`,
  },
  // The deploy reader strips exactly one leading BOM. JSON.parse rejects it,
  // and a text scan of the unparsed config cannot see an escaped value or key.
  {
    name: 'bom-escaped-value',
    bound: ['ai', 'external'],
    source: `\uFEFF{ ${head}, "services": [ ${svc('ai')}, { "binding": "MOUNT_\\u0045XTERNAL", "service": "tuturuuu-external" } ] }`,
  },
  {
    name: 'bom-escaped-binding-key',
    bound: ['ai', 'external'],
    source: `\uFEFF{ ${head}, "services": [ ${svc('ai')}, { "bind\\u0069ng": "MOUNT_EXTERNAL", "service": "tuturuuu-external" } ] }`,
  },
  {
    name: 'bom-proto',
    unsafe: true,
    bound: ['ai', 'external'],
    source: `\uFEFF{ ${head}, "__proto__": { "services": [ ${svc('ai')}, ${svc('external')} ] } }`,
  },
  {
    name: 'bom-twice-rejected',
    unsafe: true,
    bound: null,
    source: `\uFEFF\uFEFF{ ${head}, "services": [ ${svc('external')} ] }`,
  },
];
