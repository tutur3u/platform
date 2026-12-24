/*
  Frames per second of the main movements, with 400 records and with the graph open. It measures and judges nothing.
  Needs Chrome and a computer that does nothing else, takes about a minute: bun test/motion/frames.ts
*/
import { wait, withLumen } from './browser';

await withLumen({ records: 400 }, async ({ run, until, press, toggleSidebar }) => {
  await run(`window.pace = (ms) => new Promise((done) => {
    const at = [], start = performance.now();
    const frame = (time) => { at.push(time); if (performance.now() - start < ms) requestAnimationFrame(frame); else done(at.slice(1).map((time, i) => time - at[i])); };
    requestAnimationFrame(frame);
  }); 0`);
  const sorted = (list: number[]) => list.sort((a, b) => a - b);
  const idle = sorted(await run<number[]>('pace(1500)'));
  const beat = idle[Math.floor(idle.length / 2)]!;
  console.log(`At rest: ${(1000 / beat).toFixed(0)} frames a second`);

  const measure = async (name: string, times: number, act: (turn: number) => Promise<void>) => {
    const gaps: number[] = [];
    for (let turn = 0; turn < times; turn++) {
      const frames = run<number[]>('pace(420)');
      await wait(20);
      await act(turn);
      gaps.push(...await frames);
      await wait(180);
    }
    sorted(gaps);
    const mean = gaps.reduce((all, gap) => all + gap, 0) / gaps.length;
    console.log([name.padEnd(24), `${(1000 / mean).toFixed(0)} a second`, `slowest 5%: ${gaps[Math.floor(gaps.length * 0.95)]!.toFixed(1)} ms`,
      `longest: ${gaps.at(-1)!.toFixed(1)} ms`, `late: ${gaps.filter((gap) => gap > beat * 1.5).length} of ${gaps.length}`].join('  '));
  };
  const open = async (path: string) => { await run(`location.hash = '#${path}'`); await until(`document.querySelector('main h1, main canvas')`); await wait(1500); };
  const tabs = ['sources', 'activity'];
  const pages = ['/explorer', '/home', '/graph', '/home'];

  await open('/explorer');
  await measure('Sidebar, 400 records', 8, toggleSidebar);
  await measure('Tabs of Explorer', 9, (turn) => press(`[data-frame-end] a[href*="#/explorer/${tabs[turn % tabs.length]}"]`));
  await measure('Pages', 12, (turn) => press(`nav.sidebar a[href*="#${pages[turn % pages.length]}"]`));
  await open('/graph');
  await wait(1500);
  await measure('Sidebar, graph open', 8, toggleSidebar);
});
