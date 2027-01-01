const passed = (name, step) => ({
  name,
  status: 'completed',
  conclusion: 'success',
  steps: step ? [{ name: step, conclusion: 'success' }] : [],
});

export function greenJobs() {
  return [
    passed('Type Check', 'Run type check'),
    passed('Secret scan'),
    passed('Oxlint Lint Check'),
    passed('Oxfmt Format Check'),
    passed('Root script tests (24)', 'Run complete root script suite'),
    ...[0, 1, 2, 3, 4, 5].map((index) => passed(`Unit test shard (${index})`)),
    passed('Run tests and collect coverage'),
  ];
}
