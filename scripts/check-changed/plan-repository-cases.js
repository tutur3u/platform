module.exports = ({ assert, test, planChecks, changed, context, ids }) => {
  test('always runs cheap repository guards regardless of branch naming', () => {
    const plan = planChecks(
      changed('README.md'),
      context([], { branch: 'ci/x' })
    );
    assert.deepEqual(ids(plan), [
      'source-size',
      'canonical-routes',
      'canonical-links',
      'docs-inventory',
      'app-seo',
      'meet-tsconfig-routes',
    ]);
    assert.deepEqual(plan.steps[0].args, [
      'scripts/check-source-size.js',
      '--base',
      'abc123',
    ]);
  });
};
