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

function medianMs(fn: () => void, rounds: number, innerRuns: number): number {
  const samples: number[] = [];
  for (let round = 0; round < rounds; round += 1) {
    const started = performance.now();
    for (let i = 0; i < innerRuns; i += 1) fn();
    samples.push(performance.now() - started);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)] ?? 0;
}

describe('linear-time scanner scaling guarantees', () => {
  it('completes all 200k-character pathological workloads within a generous bound', () => {
    const size = 200_000;
    const inputs = workloads.map((workload) => ({
      workload,
      input: workload.build(size),
    }));
    const started = performance.now();
    for (const { workload, input } of inputs) {
      expect(input.length).toBeGreaterThanOrEqual(size - 8);
      workload.run(input);
    }
    expect(performance.now() - started).toBeLessThan(3_000);
  });

  it('scales linearly per workload and overall from 50k to 100k to 200k characters', () => {
    const sizes = [50_000, 100_000, 200_000] as const;

    // Warm up JIT tiers once before timing.
    for (const workload of workloads) {
      workload.run(workload.build(4_000));
    }

    for (const workload of workloads) {
      const [s50k, s100k, s200k] = sizes.map((size) => workload.build(size));
      const t50k = medianMs(() => workload.run(s50k!), 3, 2);
      const t100k = medianMs(() => workload.run(s100k!), 3, 2);
      const t200k = medianMs(() => workload.run(s200k!), 3, 2);

      // Protect against sub-millisecond timer noise with a small denominator floor.
      const ratio100Over50 = t100k / Math.max(t50k, 1);
      const ratio200Over100 = t200k / Math.max(t100k, 1);
      const ratio200Over50 = t200k / Math.max(t50k, 1);

      expect(ratio100Over50, `${workload.name} 100k/50k`).toBeLessThan(4);
      expect(ratio200Over100, `${workload.name} 200k/100k`).toBeLessThan(4);
      expect(ratio200Over50, `${workload.name} 200k/50k`).toBeLessThan(8);
    }
  });
});
