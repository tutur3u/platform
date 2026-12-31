// Only bounded diagnostic lines may leave a disposable test account.
export function maskEngineLines(lines) {
  return lines.slice(0, 200).map((line) =>
    line
      .replace(/[^\x20-\x7e]/gu, ' ')
      .replace(/::|##\[/gu, ' ')
      .replace(/(?:[a-z]:)?[\\/]+(?:users|home)[\\/]+[^\\/\r\n]+/giu, '[home]')
      .replace(
        /(?:token|password|secret|cookie|authorization|api.?key|bearer|private.?key|key\b).*/iu,
        '[redacted]'
      )
      .replace(/[A-Za-z0-9_+/=-]{24,}/gu, '[redacted]')
      .slice(0, 512)
  );
}

// Return only failure diagnostics. TAP can nest tests, and a timeout can
// interrupt a subtest before the reporter writes its YAML block.
export function failureDetails(run) {
  const lines = ['Test process status ' + run.status + ' signal ' + run.signal];
  if (run.error)
    lines.push(String(run.error.code), ...String(run.error.stack).split('\n'));
  const tap = (run.stdout ?? '').split(/\r?\n/u);
  const active = tap.findLast((line) => /^\s*# Subtest: /u.test(line));
  if (active && run.error) lines.push('Last ' + active);
  let failed = false;
  let field = false;
  for (const line of tap) {
    if (/^\s*not ok /u.test(line)) {
      lines.push(line);
      failed = true;
      field = false;
    } else if (/^\s*(?:ok |# Subtest: |\.\.\.)/u.test(line)) {
      failed = false;
    } else if (failed && !/^\s*#/u.test(line)) {
      if (/^\s*[\w-]+:/u.test(line))
        field =
          /^\s*(?:error|message|name|code|expected|actual|stack|location|failureType|operator):/u.test(
            line
          );
      if (field && line.trim()) lines.push(line);
    }
  }
  if (run.error || !tap.some((line) => /^\s*not ok /u.test(line))) {
    const errors = (run.stderr ?? '')
      .split(/\r?\n/u)
      .filter((line) => /^\s*(?:\w*Error(?: \[.+?\])?:|at )/u.test(line));
    lines.push(...errors.slice(0, 25));
  }
  return lines;
}
