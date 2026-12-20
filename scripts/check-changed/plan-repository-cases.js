module.exports = ({ assert, test, planChecks, changed, context, ids }) => {
  test('always runs cheap repository guards and flags bad branch names', () => {
    const plan = planChecks(
      changed('README.md'),
      context([], { branch: 'ci/x' })
    );
    assert.deepEqual(ids(plan), [
      'branch-name',
      'source-size',
      'canonical-routes',
      'canonical-links',
      'docs-inventory',
      'app-seo',
      'meet-tsconfig-routes',
    ]);
    assert.equal(plan.steps[0].inline(), false);
    assert.deepEqual(plan.steps[1].args, [
      'scripts/check-source-size.js',
      '--base',
      'abc123',
    ]);
  });
};
