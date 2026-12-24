/*
  Whether the main pages hold still while their data arrives, slowly, and whether the page wraps its text once while the
  sidebar opens. Needs Chrome, takes about a minute: bun test/motion/layout-shifts.ts [desk|phone|settings]
*/
import { check, wait, withLumen } from './browser';

/** What the browser itself calls a small shift adds up to 0.1. One page may have a tenth of it. */
const MOST = 0.01;
const PAGES = ['/home', '/explorer', '/explorer/sources', '/explorer/activity', '/c/default-notes', '/graph', '/chat', '/tasks', '/notes', '/calendar', '/benchmark'];
const SETTINGS = ['general', 'appearance', 'profile', 'conversation', 'memory', 'autopilot', 'models', 'retrieval', 'skills', 'projects', 'datasets', 'data', 'insights', 'logs', 'guide', 'about'];
const part = process.argv[2] ?? 'desk';
if (!['desk', 'phone', 'settings'].includes(part)) throw new Error('desk, phone or settings');

/** Answers come late and one after another, and every shift is written down with what moved. */
const WATCH = `
  const real = window.fetch; let n = 0;
  window.fetch = async (...a) => { if (String(a[0]?.url ?? a[0]).includes('/api/')) await new Promise((r) => setTimeout(r, 60 + ((n++ * 83) % 240))); return real(...a); };
  window.moved = [];
  new PerformanceObserver((list) => { for (const e of list.getEntries()) window.moved.push({ value: e.value, who: e.sources.slice(0, 3).map((s) => {
    const node = s.node?.nodeType === 1 ? s.node : s.node?.parentElement;
    return (node?.textContent ?? '').trim().slice(0, 30) + ' ' + Math.round(s.previousRect.y) + ' to ' + Math.round(s.currentRect.y);
  }) }); }).observe({ type: 'layout-shift', buffered: true });`;

await withLumen(part === 'phone' ? { width: 390, height: 844 } : {}, async ({ send, run, until, early, toggleSidebar }) => {
  await early(WATCH);
  const holds = async (name: string) => {
    const moved = await run<{ value: number; who: string[] }[]>('window.moved.splice(0)');
    const sum = moved.reduce((all, { value }) => all + value, 0);
    check(`${name} holds still: ${sum.toFixed(4)}`, sum < MOST, moved.sort((a, b) => b.value - a.value).slice(0, 2));
  };
  for (const path of part === 'settings' ? SETTINGS.map((tab) => `/home?settingsTab=${tab}`) : PAGES) {
    await run(`location.hash = '#${path}'`);
    await send('Page.reload');
    await wait(250);
    await until(`document.querySelector('main')`);
    await wait(1500);
    await holds(path);
  }
  if (part !== 'desk') return;
  for (const what of ['closes', 'opens']) {
    const widths = run<number[]>(`new Promise((done) => {
      const page = document.querySelector('main').parentElement, seen = new Set(), start = performance.now();
      const look = () => { seen.add(page.offsetWidth); if (performance.now() - start < 700) requestAnimationFrame(look); else done([...seen]); };
      look();
    })`);
    await wait(50);
    await toggleSidebar();
    check(`the page wraps once while the sidebar ${what}`, (await widths).length === 2, await widths);
  }
});
