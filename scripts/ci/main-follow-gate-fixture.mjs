const passed = (name, step) => ({
  name,
  status: 'completed',
  conclusion: 'success',
  steps: step ? [{ name: step, conclusion: 'success' }] : [],
});

export function greenShardJobs() {
  return [
    passed(
      'Root script tests (24)',
      'Require all root script shards from one plan'
    ),
    ...[0, 1, 2, 3].map((index) =>
      passed(`Root script shard (${index})`, 'Run root script shard')
    ),
    ...[0, 1, 2, 3, 4, 5].map((index) =>
      passed(`Unit test shard (${index})`, 'Test')
    ),
  ];
}

export function greenJobs() {
  return [
    passed('Type Check', 'Run type check'),
    passed('Secret scan'),
    passed('Oxlint Lint Check'),
    passed('Oxfmt Format Check'),
    ...greenShardJobs(),
    passed('Run tests and collect coverage'),
  ];
}
