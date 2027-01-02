import { confetti } from './confetti';
import { icon, type Product } from './icons';
import type { Copy } from './copy';
import { signup } from './pricing';

const groups = [
  ['organize', ['tasks', 'calendar', 'meet', 'chat', 'mail', 'track']],
  ['create', ['docs', 'sheets', 'slides', 'drive', 'wiki', 'mind']],
  [
    'manage',
    ['finance', 'contacts', 'inventory', 'storefront', 'forms', 'cms'],
  ],
  ['education', ['learn', 'teach', 'nova']],
  ['experiment', ['worlds', 'hive', 'tulletin']],
  ['assist', ['mira', 'studio', 'tools']],
] as const satisfies readonly (readonly [keyof Copy, readonly Product[]])[];

type Listed = (typeof groups)[number][1][number];

const links: Record<Listed, string> = {
  tasks: '/products/tasks',
  calendar: '/products/calendar',
  meet: '/products/meet',
  chat: '/products/chat',
  mail: '/products/mail',
  track: '/products/track',
  docs: '/products/documents',
  sheets: '/products/documents',
  slides: '/products/documents',
  drive: '/products/drive',
  wiki: '/wiki',
  mind: '/worlds#worlds-mind',
  finance: '/products/finance',
  contacts: '/products/crm',
  inventory: '/products/inventory',
  storefront: '/products/storefront',
  forms: '/products/forms',
  cms: '/cms',
  learn: '/products/lms',
  teach: '/products/lms',
  nova: '/nova',
  worlds: '/worlds',
  hive: '/products/hive',
  tulletin: '/roadmap#track-tulletin',
  mira: '/products/ai',
  studio: '/products/ai',
  tools: '/tools',
};

const labels: Partial<Record<Listed, string>> = {
  studio: 'AI Studio',
  cms: 'CMS',
};
function appName(id: Listed) {
  return labels[id] ?? id.slice(0, 1).toUpperCase() + id.slice(1);
}

export function directory(t: Copy) {
  const families = groups.map(
    ([heading, products]) => `<div>
    <h3>${t[heading]}</h3>
    <ul>${products
      .map(
        (id) => `<li><a href="${links[id]}">${icon(id)}
      <span><b>${appName(id)}</b><small>${t[`${id}Desc`]}</small></span>
    </a></li>`
      )
      .join('')}</ul>
  </div>`
  );
  const staff = `<div class="staff"><h3>${t.privateTools}</h3>
    <p>${icon('master')}<span><b>Mastermind</b><small>${t.staff}</small></span></p></div>`;
  const columns = [
    families[0],
    families[1],
    families[2],
    `${families[3]}${families[4]}`,
    `${families[5]}${staff}`,
  ];
  return `<span id="products"></span><section id="apps" tabindex="-1" class="line"><div class="wrap">
    <div class="head"><h2>${t.directory}</h2><a class="link" href="/products">${t.allProducts}</a></div>
    <details class="directory"><summary>${t.directoryOpen}</summary><div class="fams">${columns.map((col) => `<div class="fcol">${col}</div>`).join('')}</div></details>
  </div></section>`;
}

export function openSource(t: Copy) {
  return `<section class="open" id="open" tabindex="-1"><div class="wrap">
    <div class="oh"><h2>${t.proof}</h2><a class="btn inv" href="https://github.com/tutur3u/platform">${t.github}</a></div>
    <dl>
      <div><dt class="k">${t.commits}</dt><dd>${t.repository}</dd></div>
      <div><dt class="k2">Apache 2.0</dt><dd>${t.licenseCopy}</dd></div>
      <div><dt class="k3">${t.built}</dt><dd>${t.languages}</dd></div>
    </dl>
    <div class="pt"><div><h3>${t.ourPartners}</h3><a class="link" href="/partners">${t.partnerLink}</a></div>
      <ul><li>RMIT Neo Culture Tech Club</li><li>SPARK Hub</li><li>Google for Startups</li>
        <li>RMIT Business Analytics Champion</li><li>EXOCORPSE</li><li>AllMind</li><li>SOKI</li></ul>
    </div>
  </div></section>`;
}

export function closing(t: Copy) {
  const doors = [
    [signup, t.students, t.studentsCopy],
    [signup, t.teams, t.teamsCopy],
    ['/partners', t.partners, t.partnersCopy],
    ['/contact', t.investors, t.investorsCopy],
  ];
  return `<section class="end"><div class="wrap"><h2>${t.closing}</h2>
    <a class="btn big pop" href="${signup}">${t.start}${confetti()}</a>
    <div class="doors">${doors.map(([path, title, body]) => `<a href="${path}"><b>${title}</b><span>${body}</span></a>`).join('')}</div>
    </div><div class="giant" aria-hidden="true"><span>Tutur</span><i>u</i><i>u</i><i>u</i></div>
  </section>`;
}
