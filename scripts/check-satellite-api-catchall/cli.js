const { parseArgs } = require('node:util');

function check(args, findRouteViolations) {
  const { values } = parseArgs({
    args,
    options: { commit: { type: 'string', multiple: true } },
  });
  let failed = false;
  for (const commit of values.commit ?? [undefined]) {
    const violations = findRouteViolations({ commit });
    if (!violations.length) continue;
    failed = true;
    console.error(
      `These dynamic routes can match a Web API path before API dispatch in ${commit ?? 'the working tree'}. Add a static segment before the resource or route the API before rendering:\n${violations
        .map(({ file, matches }) => `  ${file}: ${matches.join(', ')}`)
        .join('\n')}`
    );
  }
  if (!failed)
    console.log('Satellite API dispatch precedes matching dynamic routes');
  return failed ? 1 : 0;
}

function main(args, findRouteViolations) {
  try {
    return check(args, findRouteViolations);
  } catch (error) {
    console.error(error.message);
    return 1;
  }
}
module.exports = { main };
