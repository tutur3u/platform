// Allow extra scheduling time on contended hosts while keeping a finite ceiling.
function testProcessBudget(baseMs) {
  const scale = Number(process.env.TUTURUUU_CI_TEST_TIMEOUT_SCALE);
  const multiplier = Number.isFinite(scale)
    ? Math.min(3, Math.max(1, scale))
    : 1;
  return Math.min(120_000, Math.ceil(baseMs * multiplier));
}

module.exports = { testProcessBudget };
