/**
 * Operands an assigned value passes through to reach a writer, for
 * scripts/check-csv-export-safety.js: after `=` and any whitespace, zero or
 * more operands each ended by an operator (`??`, `||`, `&&`, `?` or `:`,
 * then any whitespace), an optional `await`, and then, for a writer, its
 * member chain (`XLSX.utils.`, `utils?.`, `utils!.`). An operand is made of
 * names, `.`, `?.`, `!`, spaces and tabs, so only an operator may end a
 * line. The writer itself never follows a `!`: `!utils.f` stays a boolean
 * while `!!w ? w : utils.f` can hold the writer, and `x ?? ! utils.f` does
 * not. `??` reads as two `?` operators and `?.` as `?` then `.`, which
 * accept the same text.
 *
 * The grammar is read by a state-set scan that visits each character once,
 * so a long `?:` / `??` chain costs time linear in its length; a regex for it
 * backtracks over the ways to split the chain into operands, exponentially.
 */

const { scanCounts } = require('./scan.js');

const WORD = /[\w$]/;
const SPACE = /\s/;
const AWAIT = 'await';

/* Scan states, as bits of a state set. */
/** After `=` or an operator: whitespace, an operand, `await` or a chain. */
const BOUNDARY = 1 << 0;
/** Inside an operand. */
const OPERAND = 1 << 1;
/** After the first `|` of `||` / the first `&` of `&&`. */
const PIPE = 1 << 2;
const AMPERSAND = 1 << 3;
/** After `await` and its required whitespace. */
const AWAITED = 1 << 4;
/** Where a member chain step or the target may start. */
const CHAIN = 1 << 5;
/** In a chain step's name, after its `!`, its whitespace, or its `?`. */
const STEP_NAME = 1 << 6;
const STEP_BANG = 1 << 7;
const STEP_SPACE = 1 << 8;
const STEP_QUESTION = 1 << 9;
/** After the first `k` characters of `await` (`k` 0..4), and all five. */
const AWAIT_AT = (k) => 1 << (10 + k);
const AWAIT_DONE = AWAIT_AT(AWAIT.length);

/** `states` with every state reachable without reading a character. */
function closure(states) {
  let next = states;
  if (next & BOUNDARY) next |= OPERAND | AWAIT_AT(0) | CHAIN;
  if (next & AWAITED) next |= CHAIN;
  return next;
}

/** The state set after reading `c` from `states`. */
function step(states, c, members) {
  scanCounts.valueOperandSteps += 1;
  const word = WORD.test(c);
  const space = SPACE.test(c);
  let next = 0;
  if (states & BOUNDARY && space) next |= BOUNDARY;
  if (states & OPERAND) {
    if (word || c === '.' || c === '!' || c === ' ' || c === '\t') {
      next |= OPERAND;
    } else if (c === '?' || c === ':') next |= BOUNDARY;
    else if (c === '|') next |= PIPE;
    else if (c === '&') next |= AMPERSAND;
  }
  if (states & PIPE && c === '|') next |= BOUNDARY;
  if (states & AMPERSAND && c === '&') next |= BOUNDARY;
  for (let k = 0; k < AWAIT.length; k += 1) {
    if (states & AWAIT_AT(k) && c === AWAIT[k]) next |= AWAIT_AT(k + 1);
  }
  if (states & (AWAIT_DONE | AWAITED) && space) next |= AWAITED;
  if (states & CHAIN) {
    if (space) next |= CHAIN;
    else if (members && word) next |= STEP_NAME;
  }
  if (states & STEP_NAME) {
    if (word) next |= STEP_NAME;
    else if (c === '!') next |= STEP_BANG;
  }
  if (states & (STEP_NAME | STEP_BANG | STEP_SPACE)) {
    if (space) next |= STEP_SPACE;
    else if (c === '?') next |= STEP_QUESTION;
    else if (c === '.') next |= CHAIN;
  }
  if (states & STEP_QUESTION && c === '.') next |= CHAIN;
  return closure(next);
}

/**
 * Whether `before`, the text right before a writer name, ends with `=`, its
 * value operands and a member chain: the writer itself is assigned
 * (`= utils.`, `= x ?? await XLSX.utils.`). Any `=` may start it.
 */
function isAssignedBefore(before) {
  const assignment = before.lastIndexOf('=');
  if (assignment === -1) return false;
  let states = closure(BOUNDARY);
  for (let i = assignment + 1; states !== 0 && i < before.length; i += 1) {
    states = step(states, before[i], true);
  }
  return (states & CHAIN) !== 0;
}

/**
 * The `[start, end]` of the target reached by the value assigned at `from`
 * (just after its `=`), or undefined. For a member chain, prefer the
 * rightmost matching member before following another value operator.
 */
function operandTarget(code, from, target, { members }) {
  let states = closure(BOUNDARY);
  let found;
  for (let i = from; states !== 0 && i <= code.length; i += 1) {
    if (states & CHAIN && !WORD.test(code[i - 1] ?? '')) {
      target.lastIndex = i;
      const match = target.exec(code);
      if (match) {
        found = [i, i + match[0].length];
        if (!members) return found;
        // A candidate can be qualified by more members. Keep scanning
        // from its name with only the member-chain state active.
        states = CHAIN;
      }
    }
    if (i < code.length) states = step(states, code[i], members);
  }
  return found;
}

module.exports = { isAssignedBefore, operandTarget };
