import { describe, expect, it } from 'vitest';
import {
  extractWikiHeadings,
  extractWikiLinks,
  headingText,
  markdownToPlainText,
  rewriteWikiLinks,
  safeWikiRenderHref,
  slugifyWikiSegment,
} from './index';
import {
  parseAtxHeading,
  parseCodeFence,
  replaceInlineLinks,
  replaceWikiLinks,
  stripAtxClosingSequence,
  stripBlockMarker,
  stripHtmlTags,
  trimEndChar,
} from './scan';

interface Workload {
  name: string;
  build: (size: number) => string;
  run: (input: string) => unknown;
}

function repeatTo(chunk: string, size: number): string {
  return chunk.repeat(Math.ceil(size / chunk.length)).slice(0, size);
}

const workloads: readonly Workload[] = [
  {
    name: 'unclosed wikilinks and pipes',
    build: (n) =>
      `${repeatTo('[[', n / 4)}${repeatTo('[[a|', n / 4)}${repeatTo('[[a#', n / 4)}${repeatTo('[[a|b]x', n / 4 - 2)}a]`,
    run: (s) => {
      replaceWikiLinks(s, (t, l) => l ?? t);
      extractWikiLinks(s);
    },
  },
  {
    name: 'long runs of backticks and code spans',
    build: (n) =>
      `${'`'.repeat(n / 2)}\n${repeatTo('`a', n / 4)}\n\`\`\`${'`'.repeat(n / 4)}\u2028`,
    run: (s) => {
      parseCodeFence(s);
      extractWikiHeadings(s);
      extractWikiLinks(s);
      rewriteWikiLinks(s, (target) => `/wiki/s/${target.path}`);
    },
  },
  {
    name: 'long runs of brackets and inline link openers',
    build: (n) =>
      `${'['.repeat(n / 4)}${repeatTo('![', n / 4)}${repeatTo('[a](', n / 4)}${'['.repeat(n / 8)}${']'.repeat(n / 8)}`,
    run: (s) => {
      replaceInlineLinks(s, true);
      replaceInlineLinks(s, false);
      headingText(s);
    },
  },
  {
    name: 'alternating angle, bracket, and block delimiters',
    build: (n) =>
      `${repeatTo('<a', n / 4)}${repeatTo('<>', n / 4)}${repeatTo('[![', n / 4)}${repeatTo('- [x] ', n / 4)}`,
    run: (s) => {
      stripHtmlTags(s, '');
      stripHtmlTags(s, ' ');
      stripBlockMarker(s);
      markdownToPlainText(s);
    },
  },
  {
    name: 'long heading, slug, and trailing-char runs',
    build: (n) =>
      `# ${' '.repeat(n / 2)}${'/'.repeat(n / 4)}${'-'.repeat(n / 4)}#`,
    run: (s) => {
      parseAtxHeading(s);
      stripAtxClosingSequence(s);
      trimEndChar(s, '/');
      trimEndChar(s, '-');
      slugifyWikiSegment(s);
      safeWikiRenderHref(`/x${s.slice(0, 64)}`, [s]);
    },
  },
];

function cpuMs(run: () => void): number {
  const start = process.threadCpuUsage();
  run();
  const { user, system } = process.threadCpuUsage(start);
  return (user + system) / 1_000;
}

function median(samples: number[]): number {
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)]!;
}

describe('linear-time scanner scaling guarantees', () => {
  it('completes all 200k-character pathological workloads within a generous CPU budget', () => {
    const size = 200_000;
    const inputs = workloads.map((workload) => ({
      workload,
      input: workload.build(size),
    }));
    const elapsed = cpuMs(() => {
      for (const { workload, input } of inputs) {
        expect(input.length).toBeGreaterThanOrEqual(size - 8);
        workload.run(input);
      }
    });
    expect(elapsed).toBeLessThan(3_000);
  });

  it('scales linearly per workload from 50k to 100k to 200k characters', () => {
    for (const { name, build, run } of workloads) {
      const small = build(50_000);
      const medium = build(100_000);
      const large = build(200_000);
      const measure = (input: string) =>
        cpuMs(() => {
          run(input);
          run(input);
        });

      // Warm up all sizes before comparing work on this thread. Other workers
      // and time spent waiting for a CPU should not affect the ratios.
      run(small);
      run(medium);
      run(large);

      const ratio100Over50 = [];
      const ratio200Over100 = [];
      const ratio200Over50 = [];
      for (let round = 0; round < 5; round += 1) {
        const t50 = measure(small);
        const t100 = measure(medium);
        const t200 = measure(large);
        ratio100Over50.push(t100 / Math.max(t50, 1));
        ratio200Over100.push(t200 / Math.max(t100, 1));
        ratio200Over50.push(t200 / Math.max(t50, 1));
      }

      expect(median(ratio100Over50), `${name} 100k/50k`).toBeLessThan(4);
      expect(median(ratio200Over100), `${name} 200k/100k`).toBeLessThan(4);
      expect(median(ratio200Over50), `${name} 200k/50k`).toBeLessThan(8);
    }
  });
});
