// Structure rules for production publishers that use
// ./.github/actions/deploy-coordinator (Desk ruling FC-4). An unset
// DEPLOY_COORDINATOR_MODE variable must not skip the coordinator, a provider
// effect runs only on a positive grant, and a read of the rollback target must
// fail the job instead of defaulting to empty.

export const ACTION = './.github/actions/deploy-coordinator';

export const RULES = {
  'mode-gated':
    'a coordinator step is gated on vars.DEPLOY_COORDINATOR_MODE, so an unset variable skips it',
  'publish-negative':
    "a step is gated on publish != 'false' instead of publish == 'true'",
  'mode-empty':
    "mode: can evaluate empty; use ${{ vars.DEPLOY_COORDINATOR_MODE || 'enforce' }}",
  'hardcoded-observe':
    'a production coordinator step is hard-coded observe or continue-on-error',
  'swallowed-read':
    'a rollback-target or prior-version read swallows its failure',
  'no-break-glass':
    'a production begin step does not pass vars.DEPLOY_COORDINATOR_BREAK_GLASS',
  'environment-missing':
    'a coordinator step omits environment or sets an unsupported value',
};

const indentOf = (line) => line.length - line.trimStart().length;

// Steps are the list items under a `steps:` key: each starts at a `- ` and
// runs to the next line indented no deeper than that marker.
export function steps(text) {
  const lines = text.split('\n');
  const found = [];
  for (let i = 0; i < lines.length; i += 1) {
    const marker = /^(\s*)- (?=[A-Za-z_-]+:)/.exec(lines[i]);
    if (!marker) continue;
    const indent = marker[1].length;
    let end = i + 1;
    while (
      end < lines.length &&
      (lines[end].trim() === '' || indentOf(lines[end]) > indent)
    )
      end += 1;
    const body = lines.slice(i, end);
    // Only workflow steps carry run/uses/name; skip matrix include items etc.
    if (!body.some((line) => /^\s*(- )?(uses|run):/.test(line))) continue;
    found.push({ line: i + 1, indent, text: body.join('\n') });
  }
  return found;
}

const field = (step, key) =>
  new RegExp(`^\\s*(?:- )?${key}:\\s*(.*)$`, 'm').exec(step.text)?.[1]?.trim();

// `with:` keys sit one level below the step's `with:` line.
const input = (step, key) => {
  const start = step.text.search(/^\s*with:\s*$/m);
  if (start < 0) return undefined;
  const after = step.text.slice(start).split('\n');
  const base = indentOf(after[0]);
  for (const line of after.slice(1)) {
    if (line.trim() !== '' && indentOf(line) <= base) break;
    const match = new RegExp(`^\\s*${key}:\\s*(.*)$`).exec(line);
    if (match) return match[1].trim();
  }
  return undefined;
};

const isCoordinator = (step) => field(step, 'uses') === ACTION;
const ENVIRONMENTS = new Set(['preview', 'staging', 'production']);
const isValidEnvironment = (value) => {
  if (!value) return false;
  const unquoted = value.replace(/^(['"])(.*)\1$/, '$2').trim();
  return (
    ENVIRONMENTS.has(unquoted) ||
    /^\$\{\{\s*[^'"\s}][\s\S]*\}\}$/.test(unquoted)
  );
};
const ROLLBACK_READ =
  /(rollback[_ -]?target|prior[_ -]?(version|deployment)|previous[_ -]?(version|deployment)|rollback[_ -]?version)/i;
// `|| true`, `|| echo ...` or a `|| { ... }` group that does not exit.
const swallows = (run) =>
  /\|\|\s*(true\b|:(\s|$)|echo\b|printf\b)/m.test(run) ||
  [...run.matchAll(/\|\|\s*\{([^}]*)\}/g)].some(
    (group) => !/\b(exit|return)\b/.test(group[1])
  );

export function scanWorkflow(text) {
  const all = steps(text);
  if (!all.some(isCoordinator)) return [];
  const violations = [];
  const add = (rule, step, detail = '') =>
    violations.push({
      rule,
      line: step.line,
      detail: detail || field(step, 'name') || '',
    });
  for (const step of all) {
    const iff = field(step, 'if') ?? '';
    if (/outputs\.publish\s*!=\s*'false'/.test(iff))
      add('publish-negative', step);
    if (isCoordinator(step)) {
      const phase = input(step, 'phase');
      const mode = input(step, 'mode') ?? '';
      const environment = input(step, 'environment');
      if (!isValidEnvironment(environment))
        add('environment-missing', step, phase);
      if (/vars\.DEPLOY_COORDINATOR_MODE/.test(iff))
        add('mode-gated', step, phase);
      if (
        /vars\.DEPLOY_COORDINATOR_MODE/.test(mode) &&
        !/\|\|\s*'(enforce|observe)'/.test(mode)
      )
        add('mode-empty', step, phase);
      if (mode === '') add('mode-empty', step, phase);
      if (
        environment === 'production' &&
        (mode === 'observe' ||
          /\|\|\s*'observe'/.test(mode) ||
          (phase !== 'finish' && field(step, 'continue-on-error') === 'true'))
      )
        add('hardcoded-observe', step, phase);
      if (
        environment === 'production' &&
        phase === 'begin' &&
        !/vars\.DEPLOY_COORDINATOR_BREAK_GLASS/.test(
          input(step, 'break-glass') ?? ''
        )
      )
        add('no-break-glass', step);
    } else {
      const run = field(step, 'run') === undefined ? '' : step.text;
      if (ROLLBACK_READ.test(run) && swallows(run)) add('swallowed-read', step);
    }
  }
  return violations;
}
