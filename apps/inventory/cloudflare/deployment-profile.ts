export function deploymentProfile(
  value = process.env.VITE_INVENTORY_NATIVE_PROFILE ?? 'staging'
) {
  if (value !== 'staging' && value !== 'production') {
    throw new Error('Expected inventory native profile staging or production');
  }
  const name =
    value === 'production'
      ? 'tuturuuu-inventory'
      : 'tuturuuu-inventory-vite-staging';
  return {
    name,
    vars: {
      TUTURUUU_NOINDEX: value === 'production' ? '0' : '1',
      ABUSE_GUARD_FAMILIES: 'proxy,ratelimit,integrity',
      TUTURUUU_SERVICE_NAME: name,
    },
  };
}
