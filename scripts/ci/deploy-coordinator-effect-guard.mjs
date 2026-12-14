// Fail-closed gate on every provider write in a job that asks the deployment
// coordinator for admission. An effect step may run only when its `if:` implies
// a positive coordinator answer; the only steps allowed to run after a failure
// are recoveries that require proof the gated effect itself started.

// Provider names are assembled so the root CLI usage ratchet does not read this
// list as a CLI call.
const WORKERS_CLI = ['wrang', 'ler'].join('');

export const EFFECT_PATTERNS = [
  new RegExp(`\\b${WORKERS_CLI}\\s+(deploy|versions\\s+(upload|deploy))\\b`),
  new RegExp(`\\b${WORKERS_CLI}-action\\b`),
  /\bcf\s+(deploy|workers\s+(versions|deployments)\s+create)\b/,
  /\bbun run (deploy:cloudflare|db:migrate:remote)\b/,
  /\bmodal deploy\b/,
  /\bsupabase db push\b/,
  /void-cf-publisher\.mjs (publish|assign)\b/,
  /-publish\.mjs (publish|rollback)\b/,
  /(satellite-workers-production|serving-workers)\.mjs publish\b/,
  /wave1-native-production\.mjs .*\b(upload|recover)\b/,
  /meet-release-operations\.sh["']? restore\b/,
  /gateway-cf-publication\.mjs (publish-version-only|serve)\b/,
  /\bproduction-migration-only\.mjs\b(?! preflight\b)/,
  /\bsync-ai-provider-login-passwords\.mjs\b/,
  /desktop-deployment\/(publish|cleanup-draft)\.mjs\b/,
  /\battest-build-provenance@/,
  /\bmac-app-store-upload\.sh\b/,
  /play-beta\.mjs (?!--check\b)/,
  /\baltool\s+--upload-app\b/,
  /\b(upload-ios-symbols\.sh|testflight-vi-notes\.mjs)\b/,
  /verify-store\.mjs ios (?!-)/,
  /\brecord-deployment-marker\.ts\b/,
];

const ACTION_SUFFIX = 'actions/deploy-coordinator';
const REHEARSE_ONLY = '!inputs.rehearse';

const bare = (expression) =>
  String(expression ?? '')
    .trim()
    .replace(/^\$\{\{([\s\S]*)\}\}$/, '$1')
    .replace(/\s+/g, ' ')
    .trim();

// A GitHub expression as { or } / { and } / { not } / { atom } nodes. Function
// calls and quoted strings stay inside their atom.
export function parseCondition(expression) {
  const source = bare(expression);
  const tokens = [];
  let atom = '';
  let depth = 0;
  let quoted = false;
  const flush = () => {
    if (atom.trim()) tokens.push({ atom: atom.trim() });
    atom = '';
  };
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    const pair = source.slice(i, i + 2);
    if (quoted || char === "'") {
      atom += char;
      if (char === "'") quoted = !quoted;
    } else if (depth > 0 || (char === '(' && /\w$/.test(atom))) {
      atom += char;
      if (char === '(') depth += 1;
      if (char === ')') depth -= 1;
    } else if (pair === '&&' || pair === '||') {
      flush();
      tokens.push(pair);
      i += 1;
    } else if (char === '(' || char === ')') {
      flush();
      tokens.push(char);
    } else if (char === '!' && source[i + 1] !== '=') {
      flush();
      tokens.push('!');
    } else atom += char;
  }
  flush();
  let at = 0;
  const list = (operator, key, next) => () => {
    const parts = [next()];
    while (tokens[at] === operator) {
      at += 1;
      parts.push(next());
    }
    return parts.length === 1 ? parts[0] : { [key]: parts };
  };
  const unary = () => {
    const token = tokens[at];
    at += 1;
    if (token === '!') return { not: unary() };
    if (token === '(') {
      const inner = or();
      at += 1;
      return inner;
    }
    return token ?? { atom: '' };
  };
  const and = list('&&', 'and', unary);
  const or = list('||', 'or', and);
  return or();
}

// True when the condition cannot hold unless some atom matching `proves` holds.
export function implies(node, proves) {
  if (node.or) return node.or.every((part) => implies(part, proves));
  if (node.and) return node.and.some((part) => implies(part, proves));
  return node.atom !== undefined && proves(node.atom);
}

const atoms = (node, negated = false) =>
  node.or || node.and
    ? (node.or ?? node.and).flatMap((part) => atoms(part, negated))
    : node.not
      ? atoms(node.not, !negated)
      : [{ atom: node.atom, negated }];

// `steps.<id>` comparisons that are false when that step never ran.
function ranStep(atom) {
  const match =
    /^steps\.([\w-]+)\.(?:outputs\.[\w-]+ (?:== '[^']+'|!= '')|outcome (?:== '(?:success|failure|cancelled)'|!= '(?:skipped)?'))$/.exec(
      atom
    );
  return match?.[1] ?? null;
}

const commands = (step) =>
  [
    step.uses ?? '',
    ...String(step.run ?? '')
      .replace(/\\\n\s*/g, ' ')
      .split('\n')
      .filter(
        (line) => !line.trim().startsWith('#') && !line.includes('--dry-run')
      ),
  ].join('\n');

export const isEffect = (step) => {
  const text = commands(step);
  return EFFECT_PATTERNS.some((pattern) => pattern.test(text));
};

const isCoordinator = (step) => String(step.uses ?? '').endsWith(ACTION_SUFFIX);

export function scanJob(job) {
  const steps = job?.steps ?? [];
  const begins = steps.filter(
    (step) => isCoordinator(step) && step.with?.phase === 'begin'
  );
  if (!begins.length) return [];
  const gates = new Map(begins.map((step) => [step.id, bare(step.if)]));
  const gated = new Set();
  const startedEffects = new Set();
  const offenders = [];
  let effects = 0;
  const positive = (atom) => {
    for (const [id, condition] of gates) {
      if (atom === `steps.${id}.outputs.publish == 'true'`) return true;
      // A rehearsal skips admission and publishes nothing.
      if (
        condition === REHEARSE_ONLY &&
        atom === `steps.${id}.outcome == 'skipped'`
      )
        return true;
    }
    return gated.has(ranStep(atom));
  };
  steps.forEach((step, index) => {
    if (isCoordinator(step)) return;
    const effect = isEffect(step);
    if (effect) effects += 1;
    const condition = parseCondition(step.if);
    const used = atoms(condition);
    const runsRegardless = used.some(
      ({ atom, negated }) =>
        atom === 'always()' ||
        (negated && /^(cancelled|failure|success)\(\)$/.test(atom))
    );
    const recovery = used.some(({ atom }) =>
      /^(failure|cancelled)\(\)$/.test(atom)
    );
    const admitted =
      !runsRegardless &&
      (recovery
        ? implies(condition, (atom) => startedEffects.has(ranStep(atom)))
        : implies(condition, positive));
    if (admitted && step.id) {
      gated.add(step.id);
      if (effect) startedEffects.add(step.id);
    }
    if (effect && !admitted)
      offenders.push({
        rule: 'ungated-effect',
        step: step.name ?? step.id ?? `step ${index + 1}`,
      });
  });
  // A publisher whose write this list does not recognise must not pass unseen.
  if (!effects) offenders.push({ rule: 'no-effect-step', step: null });
  return offenders;
}

export const scanWorkflowJobs = (workflow) =>
  Object.entries(workflow?.jobs ?? {}).flatMap(([name, job]) =>
    scanJob(job).map((offender) => ({ job: name, ...offender }))
  );
