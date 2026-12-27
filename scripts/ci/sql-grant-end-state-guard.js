#!/usr/bin/env node

// Fails when a new migration or rollback grants privileges to PUBLIC or anon,
// or when a new migration creates a SECURITY DEFINER function without revoking
// EXECUTE from PUBLIC and anon after the creation (same file or a later
// migration; see sql-grant-acl.js for the frozen inherited-ACL allowlist and
// the same-file-only rule for newer migrations). Files before the cutoff are
// legacy; `--report` lists them for visibility without failing.
// Policy: apps/docs/reference/database/migrations-guide.mdx#sql-grant-end-state-guard
//
// This is the ACL-replay (end-state) companion to sql-grant-guard.js, which owns
// the digest-bound historical-debt baseline. The two do not share entries: a
// baselined finding stays in that baseline; the frozen list and the SR-843
// exception live only here, and the security definer guard imports both.

const fs = require('node:fs');
const path = require('node:path');
const {
  OPEN_ROLES: DEFINER_ROLES,
  judgeDefinerAcl,
} = require('./sql-grant-acl');
const { FROZEN_DEFINERS_CUTOFF } = require('./sql-grant-frozen-definers');
const {
  matchReviewedException,
  matchEndStateFinding,
} = require('./sql-grant-reviewed-exceptions');
const {
  readRoutine,
  roleList,
  routineKey,
  signatureTypes,
} = require('./sql-grant-identifiers');

const ROOT_DIR = path.resolve(__dirname, '..', '..');
const MIGRATIONS_DIR = 'apps/database/supabase/migrations';
const ROLLBACKS_DIR = 'apps/database/rollbacks';
// Files whose version prefix is below this predate the rule.
const MIGRATION_CUTOFF = '20261028000000';
const OPEN_ROLES = DEFINER_ROLES;
const RULES = {
  anonGrant: 'anon-grant',
  definerPublic: 'definer-public',
};
const ALLOW_MARKERS = {
  [RULES.anonGrant]: 'allow-anon-grant',
  [RULES.definerPublic]: 'allow-definer-public',
};

// --- Lexing --------------------------------------------------------------

// Returns the SQL with comments, string literals and dollar-quoted bodies
// blanked (newlines kept, so line numbers survive), plus the `--` comments.
function countNewlinesInSlice(text, start, end) {
  let count = 0;
  let pos = text.indexOf('\n', start);
  while (pos !== -1 && pos < end) {
    count++;
    pos = text.indexOf('\n', pos + 1);
  }
  return count;
}

function blankSlice(text, start, end) {
  const len = end - start;
  if (len <= 0) return '';
  if (text.indexOf('\n', start) === -1 || text.indexOf('\n', start) >= end) {
    return ' '.repeat(len);
  }
  return text.slice(start, end).replace(/[^\n]/g, ' ');
}

function lexSql(sql) {
  const codeParts = [];
  let line = 1;
  let index = 0;
  let plainStart = 0;
  const comments = [];
  const flushPlain = () => {
    if (index > plainStart) {
      codeParts.push(sql.slice(plainStart, index));
      plainStart = index;
    }
  };
  const emit = (end, keep) => {
    flushPlain();
    codeParts.push(keep ? sql.slice(index, end) : blankSlice(sql, index, end));
    line += countNewlinesInSlice(sql, index, end);
    index = end;
    plainStart = end;
  };

  const len = sql.length;
  while (index < len) {
    const char = sql[index];
    if (char === '-' && sql[index + 1] === '-') {
      const newline = sql.indexOf('\n', index + 2);
      const end = newline < 0 ? len : newline;
      comments.push({ line, text: sql.slice(index + 2, end) });
      emit(end, false);
    } else if (char === '/' && sql[index + 1] === '*') {
      let depth = 0;
      let cursor = index;
      while (cursor < len) {
        if (sql[cursor] === '/' && sql[cursor + 1] === '*') {
          depth++;
          cursor += 2;
        } else if (sql[cursor] === '*' && sql[cursor + 1] === '/') {
          depth--;
          cursor += 2;
          if (depth === 0) break;
        } else cursor++;
      }
      emit(cursor, false);
    } else if (char === "'") {
      const prev = sql[index - 1] ?? '';
      const prev2 = sql[index - 2] ?? '';
      const escapes = (prev === 'e' || prev === 'E') && !/[\w$]/.test(prev2);
      let cursor = index + 1;
      while (cursor < len) {
        if (escapes && sql[cursor] === '\\') cursor += 2;
        else if (sql[cursor] !== "'") cursor++;
        else if (sql[cursor + 1] === "'") cursor += 2;
        else {
          cursor++;
          break;
        }
      }
      emit(Math.min(cursor, len), false);
    } else if (char === '"') {
      let cursor = index + 1;
      while (cursor < len) {
        if (sql[cursor] !== '"') cursor++;
        else if (sql[cursor + 1] === '"') cursor += 2;
        else {
          cursor++;
          break;
        }
      }
      emit(Math.min(cursor, len), true);
    } else if (char === '$' && !/[\w$]/.test(sql[index - 1] ?? '')) {
      const tag = /^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/.exec(
        sql.slice(index, index + 64)
      );
      if (tag) {
        const close = sql.indexOf(tag[0], index + tag[0].length);
        emit(close < 0 ? len : close + tag[0].length, false);
      } else {
        index++;
      }
    } else {
      if (char === '\n') line++;
      index++;
    }
  }
  flushPlain();
  return { code: codeParts.join(''), comments };
}

function countNewlines(text) {
  return text.split('\n').length - 1;
}

// Splits lexed SQL into normalized (lowercase, single-spaced) statements.
function parseStatements(sql) {
  const { code, comments } = lexSql(sql);
  const statements = [];
  let line = 1;
  for (const part of code.split(';')) {
    const startLine = line + countNewlines(/^\s*/.exec(part)[0]);
    const body = part.trim();
    if (body) {
      statements.push({
        text: body.replace(/\s+/g, ' ').toLowerCase(),
        startLine,
        endLine: startLine + countNewlines(body),
      });
    }
    line += countNewlines(part);
  }
  return { statements, comments, code };
}

function isAllowed(statement, comments, rule) {
  const marker = new RegExp(`^\\s*${ALLOW_MARKERS[rule]}\\s*:\\s*\\S`, 'i');
  return comments.some(
    (comment) =>
      comment.line >= statement.startLine - 1 &&
      comment.line <= statement.endLine &&
      marker.test(comment.text)
  );
}

// --- Rules ---------------------------------------------------------------

const GRANT = /^(?:alter default privileges\s.*?)?\bgrant\s(.+?)\sto\s(.+)$/;
const CREATE_FUNCTION = /^create (?:or replace )?function\s(.+)$/;

function openGrantees(text) {
  if (!/^(?:grant|alter default privileges)\s/.test(text)) return [];
  const match = GRANT.exec(text);
  if (!match) return [];
  return roleList(match[2]).filter((role) => OPEN_ROLES.includes(role));
}

function scanSql(sql, options) {
  return scanParsed(sql, parseStatements(sql), options);
}

function scanParsed(
  sql,
  { statements, comments, code },
  {
    definerRule,
    file = null,
    priorStatements = [],
    laterStatements = [],
    sameFileOnly = false,
    onSatisfied = () => {},
  }
) {
  const findings = [];
  const definers = [];

  for (const statement of statements) {
    const roles = openGrantees(statement.text);
    if (roles.length > 0 && !isAllowed(statement, comments, RULES.anonGrant)) {
      findings.push({
        rule: RULES.anonGrant,
        line: statement.startLine,
        detail: `grants to ${roles.join(', ')}`,
      });
    }

    const create = CREATE_FUNCTION.exec(statement.text);
    if (definerRule && create && /\bsecurity definer\b/.test(statement.text)) {
      const routine = readRoutine(create[1]);
      if (routine && routine.args !== null) {
        definers.push({
          statement,
          name: routine.name,
          types: signatureTypes(routine.args),
        });
      }
    }
  }

  const tagged = statements.map((statement) => ({ ...statement, file }));
  for (const definer of definers) {
    if (isAllowed(definer.statement, comments, RULES.definerPublic)) continue;
    const key = routineKey(definer.name, definer.types);
    const index = statements.indexOf(definer.statement);
    const verdict = judgeDefinerAcl({
      file,
      key,
      history: [...priorStatements, ...tagged.slice(0, index)],
      definer: tagged[index],
      tail: [...tagged.slice(index + 1), ...laterStatements],
      sameFileOnly,
      reviewed: matchReviewedException({
        file,
        sql,
        code,
        key,
        definerLine: definer.statement.startLine,
      }),
    });
    if (verdict.missing.length === 0) {
      onSatisfied({
        line: definer.statement.startLine,
        signature: key,
        mode: verdict.mode,
        evidence: verdict.evidence,
        note: verdict.note,
      });
    } else {
      findings.push({
        rule: RULES.definerPublic,
        line: definer.statement.startLine,
        detail: `creates SECURITY DEFINER function ${key} without revoking EXECUTE from ${verdict.missing.join(', ')}`,
        hint: sameFileOnly
          ? `Migrations after ${FROZEN_DEFINERS_CUTOFF} need the revoke in the same file, after the creation; revokes in later files and inherited ACLs do not count, and a later PUBLIC/anon grant reopens EXECUTE.`
          : '',
      });
    }
  }
  return findings.sort((left, right) => left.line - right.line);
}

const GUIDANCE = {
  [RULES.anonGrant]:
    'Grant to authenticated or service_role instead, or add "-- allow-anon-grant: <reason>" on the same or preceding line.',
  [RULES.definerPublic]:
    'Add "revoke all on function <signature> from public, anon;" after the creation in the same migration (later migrations count only up to the inherited-ACL cutoff), or "-- allow-definer-public: <reason>" on the same or preceding line.',
};

// --- Repository evaluation ----------------------------------------------

function listSqlFiles(rootDir = ROOT_DIR) {
  return [MIGRATIONS_DIR, ROLLBACKS_DIR].flatMap((directory) => {
    const absolute = path.join(rootDir, directory);
    if (!fs.existsSync(absolute)) return [];
    return fs
      .readdirSync(absolute)
      .filter((name) => name.endsWith('.sql'))
      .sort()
      .map((name) => `${directory}/${name}`);
  });
}

function fileVersion(file) {
  return /^(\d{14})/.exec(path.posix.basename(file))?.[1] ?? null;
}

const ACL_RELEVANT = /^(?:revoke\s|grant\s|drop\s|alter\s|create function\s)/;

function evaluateSqlFiles({ files, readFile, cutoff = MIGRATION_CUTOFF }) {
  const violations = [];
  const legacy = [];
  const satisfied = [];
  // Versioned forward migrations in apply order; only these carry ACL history.
  const ordered = files
    .filter(
      (file) =>
        file.startsWith(`${MIGRATIONS_DIR}/`) && fileVersion(file) !== null
    )
    .sort((left, right) => left.localeCompare(right));
  const orderIndex = new Map(ordered.map((file, index) => [file, index]));
  const aclStatementsOf = new Map();
  const aclStatementsIn = (file) => {
    if (!aclStatementsOf.has(file)) {
      const list = [];
      for (const statement of parseStatements(readFile(file)).statements) {
        if (ACL_RELEVANT.test(statement.text)) {
          list.push({ ...statement, file });
        }
      }
      aclStatementsOf.set(file, list);
    }
    return aclStatementsOf.get(file);
  };
  for (const file of files) {
    const definerRule = file.startsWith(`${MIGRATIONS_DIR}/`);
    if (!definerRule && !file.startsWith(`${ROLLBACKS_DIR}/`)) continue;
    const version = fileVersion(file);
    // Unversioned files cannot be shown to predate the rule.
    const enforced = version === null || version >= cutoff;
    const position = orderIndex.get(file) ?? -1;
    const sql = readFile(file);
    const parsed = parseStatements(sql);
    const hasDefiner =
      definerRule &&
      parsed.statements.some(({ text }) => /\bsecurity definer\b/.test(text));
    const withHistory = hasDefiner && enforced && position >= 0;
    const sameFileOnly = version === null || version > FROZEN_DEFINERS_CUTOFF;
    for (const finding of scanParsed(sql, parsed, {
      definerRule,
      file,
      priorStatements:
        withHistory && !sameFileOnly
          ? ordered.slice(0, position).flatMap(aclStatementsIn)
          : [],
      laterStatements: withHistory
        ? ordered.slice(position + 1).flatMap(aclStatementsIn)
        : [],
      sameFileOnly,
      onSatisfied: (entry) => {
        if (enforced) satisfied.push({ ...entry, file });
      },
    })) {
      const entry = {
        ...finding,
        file,
        message:
          `${file}:${finding.line} ${finding.detail}. ${GUIDANCE[finding.rule]} ${finding.hint ?? ''}`.trim(),
      };
      const reviewed =
        enforced &&
        matchEndStateFinding({ file, sql, finding, files, readFile });
      if (reviewed) {
        satisfied.push({
          file,
          line: finding.line,
          signature: finding.detail,
          mode: 'reviewed-disposition',
          evidence: [],
          note: reviewed.reason,
        });
        continue;
      }
      (enforced ? violations : legacy).push(entry);
    }
  }
  return { violations, legacy, satisfied };
}

// Evidence worth printing: inherited passes, and passes that rest on a revoke
// in another migration. Same-file revokes are visible in the file itself.
function formatSatisfied(entry) {
  if (entry.mode === 'reviewed-disposition')
    return `${entry.file}:${entry.line} ${entry.signature} reviewed disposition (source-bound): ${entry.note}`;
  // Group roles by the revoke statement that evidences them.
  const bySource = new Map();
  for (const { role, file, line } of entry.evidence) {
    const source = `${file}:${line}`;
    bySource.set(source, [...(bySource.get(source) ?? []), role]);
  }
  const evidence = [...bySource]
    .map(([source, roles]) => `${roles.join(', ')} revoked at ${source}`)
    .join('; ');
  const subject = `${entry.file}:${entry.line} ${entry.signature}`;
  if (entry.mode === 'reviewed-exception') {
    return `${subject} reviewed exception (source-bound): ${entry.note}`;
  }
  if (entry.mode === 'inherited-acl') {
    const note = entry.note ? `; ${entry.note}` : '';
    return `${subject} inherited ACL (frozen allowlist): ${evidence}${note}`;
  }
  if (entry.evidence.every((item) => item.file === entry.file)) return null;
  return `${subject} satisfied by a revoke outside this file: ${evidence}`;
}

function checkRepository(rootDir = ROOT_DIR) {
  return evaluateSqlFiles({
    files: listSqlFiles(rootDir),
    readFile: (file) => fs.readFileSync(path.join(rootDir, file), 'utf8'),
  });
}

function formatLegacyReport(legacy, cutoff = MIGRATION_CUTOFF) {
  const lines = [
    `Legacy SQL grant findings in files before ${cutoff} (not enforced): ${legacy.length}`,
  ];
  for (const rule of Object.values(RULES)) {
    const findings = legacy.filter((finding) => finding.rule === rule);
    const files = new Set(findings.map((finding) => finding.file));
    lines.push(`  ${rule}: ${findings.length} in ${files.size} files`);
  }
  const perFile = new Map();
  for (const finding of legacy) {
    perFile.set(finding.file, (perFile.get(finding.file) ?? 0) + 1);
  }
  lines.push('By file:');
  for (const [file, count] of [...perFile].sort(
    (left, right) => right[1] - left[1] || left[0].localeCompare(right[0])
  )) {
    lines.push(`  ${String(count).padStart(5)}  ${file}`);
  }
  return lines.join('\n');
}

if (require.main === module) {
  const { violations, legacy, satisfied } = checkRepository();
  for (const entry of satisfied) {
    const line = formatSatisfied(entry);
    if (line) console.log(line);
  }
  if (process.argv.includes('--report')) {
    console.log(formatLegacyReport(legacy));
  } else {
    for (const violation of violations) console.error(violation.message);
    if (violations.length > 0) process.exit(1);
    console.log('SQL grant end-state guard passed.');
  }
}

module.exports = {
  MIGRATION_CUTOFF,
  RULES,
  checkRepository,
  evaluateSqlFiles,
  formatLegacyReport,
  formatSatisfied,
  lexSql,
  scanSql,
};
