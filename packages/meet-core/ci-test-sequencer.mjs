import { relative } from 'node:path';
import { BaseSequencer } from 'vitest/node';
import durations from './ci-test-durations.json' with { type: 'json' };

export default class DurationSequencer extends BaseSequencer {
  async shard(files) {
    const { root, shard } = this.ctx.config;
    const weighted = files.map((spec) => {
      const file = relative(root, spec.moduleId).replaceAll('\\', '/');
      // Vitest's per-file test time excludes worker, import and environment time.
      return { spec, file, weight: 1000 + (durations[file] ?? 100) };
    });
    weighted.sort(
      (a, b) => b.weight - a.weight || a.file.localeCompare(b.file, 'en')
    );
    const shards = Array.from({ length: shard.count }, () => ({
      files: [],
      weight: 0,
    }));
    for (const { spec, weight } of weighted) {
      const next = shards.reduce((left, right) =>
        right.weight < left.weight ? right : left
      );
      next.files.push(spec);
      next.weight += weight;
    }
    return shards[shard.index - 1].files;
  }
}
