const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {
  tokens,
  statements,
  definitions,
  identity,
  values,
} = require('./security-sql');

function assertShrinkingBlocks(reviewed, proposed) {
  const keys = new Set(
    reviewed.map((entry) => JSON.stringify([entry.file, entry.blockDigest]))
  );
  const seen = new Set();
  for (const entry of proposed) {
    const key = JSON.stringify([entry.file, entry.blockDigest]);
    if (
      entry.classification !== 'historical debt, not safe' ||
      !keys.has(key) ||
      seen.has(key)
    )
      throw new Error(
        `Historical block baseline may only shrink: ${entry.file}`
      );
    seen.add(key);
  }
}

function assertReviewedBlocks(reviewed, proposed) {
  const keys = new Set(reviewed.map((entry) => JSON.stringify(entry)));
  for (const entry of proposed) {
    if (!keys.has(JSON.stringify(entry)))
      throw new Error(
        `Reviewed block source or grant roles changed: ${entry.file}`
      );
  }
}

function grantedRoles(ts) {
  const roles = new Set();
  for (const token of ts) {
    if (!['body', 'string'].includes(token.kind)) continue;
    for (const role of grantedRoles(tokens(token.value))) roles.add(role);
    const match = token.value.match(
      /^\s*GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+[\s\S]+?\s+TO\s+([\w,\s]+)$/i
    );
    if (match)
      for (const role of match[1]
        .toLowerCase()
        .split(/[,\s]+/)
        .filter(Boolean))
        roles.add(role);
  }
  return [...roles].sort();
}

function reviewedBlockMatches(entry, file, finding, sql) {
  if (
    entry.file !== file ||
    entry.blockDigest !== finding.blockDigest ||
    typeof entry.reason !== 'string' ||
    !entry.reason.trim()
  )
    return false;
  const block = statements(sql).find(
    (ts) => sql.slice(0, ts[0].start).split('\n').length === finding.line
  );
  if (!block) return false;
  const roles = grantedRoles(block);
  // Revoke-only reviews have no grant recipients. Mixed blocks require the
  // complete, exact set, independently checked against the source bytes.
  return roles.length
    ? JSON.stringify(entry.grantedRoles) === JSON.stringify(roles) &&
        roles.every((role) => ['authenticated', 'service_role'].includes(role))
    : entry.grantedRoles === undefined || entry.grantedRoles.length === 0;
}

// Task RPC migrations that rewrite fixed catalog function definitions. Each
// review binds the full migration bytes and the exact DO block.
const taskBlockReviews = [
  {
    file: 'apps/database/supabase/migrations/20261121093435_bind_task_update_actor.sql',
    blockDigest:
      'f204cc1107b3bf87683b0b0246af2c56597ab934ae05768c0657c102691f6619',
    sourceDigest:
      'f6b8e954d254544471de428ce1b7c83248f42463e5ab48ee7e9604dd4acd0115',
    reason:
      'The migration rewrites a fixed catalog invoker function with two checked literal substitutions, preserving ownership, search path and ACLs.',
  },
  {
    file: 'apps/database/supabase/migrations/20261201030000_reset_task_display_number_on_board_move.sql',
    blockDigest:
      'a4c8d71d99c4a95a317d23dcc7de7f49ec2ebc541f4c44d7132c20e2a4809c07',
    sourceDigest:
      '0c28f82eb64f08b9b84679eb9333e90a6918dcfbad6cde875eaf0acf80d4ead6',
    reason:
      'The migration rewrites the fixed catalog definition of the invoker display-number trigger with one checked literal substitution, preserving ownership, search path and ACLs.',
  },
  {
    file: 'apps/database/supabase/migrations/20261201030100_task_rpc_require_active.sql',
    blockDigest:
      '0840dda0546be8fd02ec4eb3a37398b602ef31ce443cb76cb55ca5fde9f1b24d',
    sourceDigest:
      '1bebf1d8543c4f78c1ba1c304eae4d4fb5e5444c1955d43c4de3d4350eee186d',
    reason:
      'The migration rewrites the fixed catalog definition of an invoker task RPC with four checked literal substitutions and drops the two md5-checked invoker wrappers it then creates statically; the file revokes and grants EXECUTE on all three outside the DO block.',
  },
  {
    file: 'apps/database/supabase/migrations/20261229100040_task_notification_names.sql',
    blockDigest:
      '673bdee5cb36a8c7e8e30878bfa1a0c822d23818be5d9b21d4ba0cc07c1596bb',
    sourceDigest:
      '3645b9482f5d4681a97add2630faf9ad5974fe97ff8009628495dd63ce14e9b2',
    reason:
      'The migration rewrites the fixed catalog definitions of three invoker task functions with fixed substitutions, each checked for its exact number of matches, preserving ownership, search path and ACLs.',
  },
  {
    file: 'apps/database/supabase/migrations/20261229100040_task_notification_names.sql',
    blockDigest:
      'da540171d91fb1634681603d0c6cd9efa6103c842fe1b12a5a720d1c5bac445c',
    sourceDigest:
      '3645b9482f5d4681a97add2630faf9ad5974fe97ff8009628495dd63ce14e9b2',
    reason:
      'The migration rewrites the fixed catalog definitions of two task history functions with two checked literal substitutions each, preserving ownership, security mode, search path and ACLs.',
  },
];

function reviewedTaskActorBlockMatches(file, finding, sql, sourceDigest) {
  return taskBlockReviews.some(
    (review) =>
      sourceDigest === review.sourceDigest &&
      reviewedBlockMatches(review, file, finding, sql)
  );
}

module.exports = {
  assertShrinkingBlocks,
  assertReviewedBlocks,
  reviewedBlockMatches,
  reviewedTaskActorBlockMatches,
};

function readReviewedFile(root, trustedDirectory, name) {
  const proposed = JSON.parse(
    fs.readFileSync(path.join(root, 'scripts/ci', name), 'utf8')
  );
  assertReviewedBlocks(
    JSON.parse(fs.readFileSync(path.join(trustedDirectory, name), 'utf8')),
    proposed
  );
  return proposed;
}

function verifiedFindingMatches(entry, file, finding, sourceDigest) {
  return (
    entry.classification === 'verified false positive' &&
    entry.file === file &&
    entry.line === finding.line &&
    entry.sourceDigest === sourceDigest &&
    entry.rule === finding.rule &&
    entry.signature === finding.signature &&
    entry.digest === finding.digest &&
    typeof entry.reason === 'string' &&
    entry.reason.trim().length > 0
  );
}
module.exports.readReviewedFile = readReviewedFile;
module.exports.verifiedFindingMatches = verifiedFindingMatches;

const keyword = (token, value) =>
  token?.kind === 'word' && !token.quoted && token.value === value;

function routineStatement(ts, start, routineTarget) {
  const end = identity(ts, start).end;
  const target = routineTarget(ts.slice(start, end));
  if (
    !target.qualified ||
    target.parts.length !== 2 ||
    target.args.some((arg) => arg.ambiguous)
  )
    return null;
  return { target, end };
}

function routineKey(target) {
  return JSON.stringify([target.parts, target.args.map(({ key }) => key)]);
}

function originalTarget(sql, entry, routineTarget) {
  const matches = statements(sql).flatMap((ts) => {
    const line = sql.slice(0, ts[0].start).split('\n').length;
    if (line !== entry.line) return [];
    const start =
      ts.findIndex((t) => keyword(t, 'function') || keyword(t, 'procedure')) +
      1;
    if (!start || !['create', 'alter'].some((verb) => keyword(ts[0], verb)))
      return [];
    if (
      identity(ts, start, keyword(ts[0], 'create')).signature !==
      entry.signature
    )
      return [];
    const parsed = routineStatement(ts, start, routineTarget);
    return parsed ? [{ ...parsed, offset: ts.at(-1).end }] : [];
  });
  return matches.length === 1 ? matches[0] : null;
}

function rollbackControl(ts) {
  return ['rollback', 'abort', 'savepoint', 'release'].some((verb) =>
    keyword(ts[0], verb)
  );
}

// Schemas of the routine's custom input types (`qualified:["schema","type"]`).
function customInputSchemas(target) {
  return new Set(
    target.args
      .filter(({ key }) => key.startsWith('qualified:'))
      .map(({ key }) => JSON.parse(key.slice(10).replace(/\[\]$/, ''))[0])
  );
}

// Relation DDL on a schema-qualified object outside every custom input type's
// schema cannot drop or move those types; anything else stays unproven.
function relationOutsideSchemas(ts, schemas) {
  if (
    hidesIdentifiers(ts) ||
    ts.some((token) => keyword(token, 'cascade') || schemas.has(token.value)) ||
    (keyword(ts[0], 'drop') && ts.some((token) => keyword(token, ',')))
  )
    return false;
  let index = ['foreign', 'materialized'].some((kind) => keyword(ts[1], kind))
    ? 3
    : 2;
  while (
    ['if', 'not', 'exists', 'only'].some((word) => keyword(ts[index], word))
  )
    index += 1;
  return (
    ts[index]?.kind === 'word' &&
    keyword(ts[index + 1], '.') &&
    ts[index + 2]?.kind === 'word' &&
    !keyword(ts[index + 3], '.') &&
    !schemas.has(ts[index].value)
  );
}

// `U&"..."` identifiers carry escapes the token scan does not decode.
function hidesIdentifiers(ts) {
  return ts.some(
    (token, index) =>
      keyword(token, 'u') &&
      keyword(ts[index + 1], '&') &&
      ts[index + 2]?.start === token.end + 1
  );
}

function replayRoutineIdentity(target, migrations, routineTarget) {
  const hasCustomInput = target.args.some(({ key }) =>
    key.startsWith('qualified:')
  );
  const customSchemas = customInputSchemas(target);
  for (const sql of migrations) {
    for (const ts of statements(sql)) {
      const alter = keyword(ts[0], 'alter');
      const drop = keyword(ts[0], 'drop');
      if (
        rollbackControl(ts) ||
        ['do', 'call', 'execute'].some((verb) => keyword(ts[0], verb))
      )
        return null;
      // Table and view DDL can drop or move composite input types.
      const typeKinds = hasCustomInput
        ? ['type', 'domain', 'table', 'view', 'foreign', 'materialized']
        : ['type', 'domain'];
      if (
        ['create', 'alter', 'drop'].some((verb) => keyword(ts[0], verb)) &&
        typeKinds.some((kind) => keyword(ts[1], kind))
      ) {
        if (
          ['type', 'domain'].some((kind) => keyword(ts[1], kind)) ||
          !relationOutsideSchemas(ts, customSchemas)
        )
          return null;
        continue;
      }
      if (!alter && !drop) continue;
      if (
        drop &&
        (keyword(ts[1], 'owned') ||
          keyword(ts[1], 'extension') ||
          ts.some((token) => keyword(token, 'cascade')))
      )
        return null;
      if (
        keyword(ts[1], 'schema') &&
        ts.some((token) => keyword(token, 'rename'))
      )
        return null;
      if (drop && keyword(ts[1], 'schema')) return null;
      if (
        !['function', 'procedure', 'routine'].some((kind) =>
          keyword(ts[1], kind)
        )
      )
        continue;
      const rename = ts.findIndex((token) => keyword(token, 'rename'));
      const move = ts.findIndex(
        (token, index) =>
          keyword(token, 'set') && keyword(ts[index + 1], 'schema')
      );
      if (!drop && rename < 0 && move < 0) continue;
      if (drop) return null;
      const parsed = routineStatement(ts, 2, routineTarget);
      if (!parsed) return null;
      if (routineKey(parsed.target) !== routineKey(target)) continue;
      const parts = [...target.parts];
      if (
        parsed.end === rename &&
        keyword(ts[rename + 1], 'to') &&
        ts[rename + 2]?.kind === 'word'
      )
        parts[1] = ts[rename + 2].value;
      else if (parsed.end === move && ts[move + 2]?.kind === 'word')
        parts[0] = ts[move + 2].value;
      else return null;
      target = { ...target, parts };
    }
  }
  return target;
}

const storageAclProof = {
  file: 'apps/database/supabase/migrations/20261122181200_workspace_storage_ascii_roots.sql',
  line: 6,
  rule: 'public-execute',
  signature:
    'workspace_storage.object_access(text,text,workspace_storage . actor_access)',
  sourceDigest:
    '71caf459cd0aa9b657f2f02319f0df45ed77f783d089bda39fa792ba2d789cdc',
  remediationMigration:
    'apps/database/supabase/migrations/20261122182652_workspace_storage_ascii_root_grants.sql',
  remediationDigest:
    'f44dbb1fc517cf0aae39a38fe87a37806c5d62ae5dd734a17b17c1ff64fe374b',
};

// Exact later migrations reviewed not to change the storage helper's ACL.
// The pin is the file's SHA-256, so any edit falls back to the full proof.
const storagePin = (spec) => {
  const [file, sourceDigest, reason] = spec.split('|');
  return {
    file: `apps/database/supabase/migrations/${file}`,
    sourceDigest,
    reason,
  };
};
const storageAclReviewedLater = [
  '20261202202500_harden_qa_workspace_admin_grants.sql|88592d68cf0d28f79daa9b44efcbb10a0676578a82e2e73b6df8dc180a78283c|Applies the temporary-grant predicate in workspace_storage.actor_access and restates its authenticated and service_role EXECUTE grants. The object_access routine and its ACL are untouched. The migration uses static SQL and changes no role membership or default privileges.',
  '20261123061000_memory_postgrest.sql|61d5fdb82345f491276d1ef1e8138a1d5a74886b2e9ab57474813d088847700a|Creates the NOLOGIN memory roles and schemas. It never names workspace_storage, grants authenticated or service_role, or runs dynamic SQL; its execute literals are PostgREST paths and privilege-check arguments.',
  "20261124133300_protect_teacher_contact_merges.sql|c67ba55471ee8fb5e17222c354a00c497e12e47398744cc02293e77a94118739|Adds the manage_courses teacher-transfer fence to the Contacts merge routines. It never names workspace_storage, changes role membership or runs dynamic SQL; the only escape literal is the E'\\n\\n[Merged from user ...]' note separator in an UPDATE of public.workspace_users, and its ACL statements touch only the three merge routines it defines.",
  "20261124150100_workspace_secrets_credential_rpcs.sql|0fdf29faac13c1b55d43adf93d002b28ca5ad374d92470b201da3a56877cb9c9|Workspace secrets step 1 credential RPCs. It never names workspace_storage, changes role membership or has ALTER DEFAULT PRIVILEGES; its only GRANTs give service_role EXECUTE on public.put_, get_workspace_secret_credential and workspace_secret_credential_status. It runs no dynamic SQL: the end-of-migration DO block only passes the 'EXECUTE' privilege name to has_function_privilege() and raises.",
  '20261124150200_workspace_secrets_config_vault.sql|5d27cfaf2d9fce91d4ad43b532fffe0d48b2731428d8dc7b06e745fb5c5965c2|Workspace secrets step 1 config tier. It never names workspace_storage and has no ALTER DEFAULT PRIVILEGES. Every GRANT targets workspace_secrets_definer (vault, private.workspace_secret_* and public.workspace_secrets objects, plus a CREATE on private and public revoked right after ALTER OWNER), service_role (public.list_ and put_workspace_secret_config) or the migration user (role membership, private config readers). Its only dynamic EXECUTE grants vault._crypto_aead_det_decrypt, resolved from pg_proc, to workspace_secrets_definer.',
  '20261125073000_sso_signer_transaction_confirmation.sql|775a62679521a2790619a36dbd17dd1eb0de8dabdf097d0d381f0029973ae895|SSO signer S1d transaction confirmation. It never names workspace_storage, has no ALTER DEFAULT PRIVILEGES and runs no dynamic SQL. Its role statements are CREATE ROLE sso_signer NOLOGIN NOINHERIT with no IN ROLE, ROLE or ADMIN clause, and three ALTER ROLE sso_signer SET timeouts. Its only GRANTs give sso_signer USAGE on schema public and EXECUTE on public.sso_signer_confirm_transaction(uuid, uuid, text); its only REVOKE removes that function from PUBLIC, anon, authenticated and service_role.',
  '20261125085300_workspace_storage_service_roots.sql|f732c594b90b962f1fdaaf29ae90ea1eafac6fffb9b01ba49e5d8cc278d365de|Redefines the body of workspace_storage.object_access with the same signature to classify external-projects, project-updates and template-backgrounds roots, then ends with REVOKE ALL on that function from public, anon and authenticated and a reviewed GRANT EXECUTE to authenticated and service_role, the same final ACL as 20261122182652. It has no role membership changes, no ALTER DEFAULT PRIVILEGES and no dynamic SQL; its only other statements are COMMENT ON FUNCTION and session-local lock and statement timeouts.',
  '20261129150000_ai_provider_credentials.sql|7bbcbfb01adc14f45763e5d5c31e20972a72fb715ed6704f6a1c61e0d7eec7c6|Creates four dedicated NOLOGIN NOINHERIT credential roles. Its sole membership grant gives the migration user SET access to the credential definer with INHERIT FALSE. Object grants and revokes target the private schema and its credential tables and routines. It has no dynamic SQL, default privilege changes, or references to workspace_storage.',
  '20261130012500_workspace_review_grant_entitlement_boundaries.sql|78bb65ef80c9f2496557aadc3c696cf22c00da204cbf5b074ebfed9bb6d11619|Defines public workspace tier and storage limit routines and scopes EXECUTE grants to those exact routines. The public.get_workspace_storage_limit name shares a substring with workspace_storage. The migration changes no workspace_storage objects or privileges and uses no dynamic SQL, role membership changes, or default privilege changes.',
  '20261201172800_ai_provider_credential_login_roles.sql|29d1c80faac63a5ebca76c1e614fe38db540d32046339db8b32966f6313faf24|Creates three dedicated passwordless LOGIN roles (tuturuuu_ai_provider_{admin,verify,runtime}_login) and grants exact 1-to-1 INHERIT membership in ai_provider_credentials_{admin,verify,runtime} with ADMIN FALSE and SET FALSE. Revokes direct privileges on private.provider_credential* tables, runs no dynamic SQL, changes no default privileges, and never references workspace_storage.',
  '20261221080500_credits_r3_companion_acl.sql|87ff0e8f97a31c21a683eab0b5c5b8d7261e5731f8b71acc75bd3f7ce3cbde14|Revokes PUBLIC EXECUTE on public.has_workspace_permission(uuid, uuid, text) while keeping its reviewed API-role and predefined-reader EXECUTE grants after static catalog checks. Never names workspace_storage, changes role membership, alters default privileges, or runs dynamic SQL; its DO block only passes the EXECUTE privilege name to catalog checks.',
  '20261221081000_public_credits.sql|0de8d5216a7d26e098048fd5753055a544cdc0c2e48bad340085fcbc36f4ae1e|Creates the dedicated credits_reader LOGIN NOINHERIT role with no role memberships, adds the public_credits_enabled column and RLS policies, and defines the policy RPC and visibility helper. Never names workspace_storage, alters default privileges, or runs dynamic SQL; its DO block runs static catalog assertions only.',
  "20261223060000_finance_instruments_integrity_guards.sql|a4d66c65c551fd2b29355b799c5fc169ef35384e7592c35dcdb4bf4514dfe01b|Adds the certificate integrity guards: seven SECURITY INVOKER functions in schema private, six triggers on private.finance_instrument_* tables and one CHECK constraint on private.finance_rate_table_cells, under two transaction-local timeouts. It never names workspace_storage, changes no role or role membership, has no ALTER DEFAULT PRIVILEGES and runs no dynamic SQL. Each new function gets a REVOKE ALL from public, anon and authenticated and a GRANT EXECUTE to service_role only; there are no other GRANTs. Its one DO block only reads the catalogs and raises if something is missing; the word execute in it is the 'EXECUTE' privilege name passed to has_function_privilege() and text in two error messages.",
  "20261223060030_learning_xp_server_only.sql|765bb2c87e9b8dc796f74278aa3f32ef7f228104484fe0bcf6e1813f81e35b0d|Leaves EXECUTE on public.award_tulearn_xp and public.lose_tulearn_heart to service_role: it revokes ALL on both from public, anon and authenticated, and those two service_role grants are its only GRANTs. It also revokes INSERT, UPDATE, DELETE and TRUNCATE on public.tulearn_learner_state and public.tulearn_gamification_events from anon and authenticated, and defines no function or policy. It never names workspace_storage or its types, changes no role or role membership, has no ALTER DEFAULT PRIVILEGES and runs no dynamic SQL. Its one DO block only reads the catalogs and raises if policies, row security or privileges differ; the word execute in it is the 'EXECUTE' privilege name passed to has_function_privilege().",
  "20261223060070_platform_statistics_server_only.sql|45b5e558a06d82944a85a977b3ea2ca941913237c87662c872c5a3d99794fbf8|Leaves EXECUTE on 15 named public.get_ statistics functions to service_role: one REVOKE ALL from public, anon and authenticated and one GRANT EXECUTE to service_role, both naming exactly those functions. It has no other GRANT and defines no function, table or policy. It never names workspace_storage or its types, changes no role or role membership, has no ALTER DEFAULT PRIVILEGES and runs no dynamic SQL. Its one DO block only reads pg_proc and raises if function privileges differ; the word execute in it is the 'EXECUTE' privilege name passed to has_function_privilege().",
  "20261229100003_task_write_receipts.sql|cb1f683688aab185e3521aaa92f4d0f5e1ac7d244715425ba5d5989a692f5543|Adds private.task_write_receipts and six functions that save an offline change of a task or task list exactly once. It never names workspace_storage or its types, changes no role or role membership, has no ALTER DEFAULT PRIVILEGES and runs no dynamic SQL. Each new function gets a REVOKE ALL from public, anon and authenticated and a GRANT EXECUTE to service_role only; the only other GRANT gives service_role SELECT, INSERT and UPDATE (outcome) on the new table. The proof stops at its two U&'...' string constants, which hold the same list of blank characters for trimming names and are never used as identifiers.",
  "20261229100046_desktop_canary_admin.sql|ddfc51abaa1031df504c2a044fc89fc3bb57b6c211b49fccf3e0645c31a19415|Adds private.canary_ tables, functions and triggers that decide who may use desktop Canary. It never names workspace_storage or its types, changes no role or role membership, has no ALTER DEFAULT PRIVILEGES and runs no dynamic SQL. Its only GRANTs give service_role EXECUTE on ten named private.canary_ functions. The proof stops at the one escape literal E'\\\\1@tuturuuu.com', the replacement text that reduces a team address to its base mailbox.",
  '20261229100049_fleet_knowledge.sql|9d2ad78d4fc33cfa8b50b71dc27a1d8bcaed95776f63466da0f591900afdbbfe|Creates the dedicated role fleet_knowledge_runtime with NOLOGIN, default attributes and no IN ROLE, ROLE or ADMIN clause. It has no explicit membership grant; on PostgreSQL 16 and later a non-superuser creator implicitly receives ADMIN membership in this new role only. Its only GRANTs give fleet_knowledge_runtime USAGE on schema private and EXECUTE on private.fleet_knowledge_session(uuid,uuid,uuid,text,bigint,bigint,bigint,jsonb); its REVOKEs touch only the two tables and two functions it creates. It never names workspace_storage, object_access or actor_access, has no ALTER DEFAULT PRIVILEGES and runs no dynamic SQL. The storage ACL proof stops only at the CREATE ROLE statement.',
].map(storagePin);

function withoutReviewedLater(sources, reviewed = storageAclReviewedLater) {
  return sources.filter((source) => {
    const digest = crypto.createHash('sha256').update(source).digest('hex');
    return !reviewed.some(
      (entry) =>
        entry.sourceDigest === digest &&
        typeof entry.reason === 'string' &&
        entry.reason.trim().length > 0
    );
  });
}
module.exports.storageAclReviewedLater = storageAclReviewedLater;
module.exports.withoutReviewedLater = withoutReviewedLater;

// Statements around the follow-up that name the routine, its schema or its
// input types may only be revokes or exact two-part grants to the allowed
// roles.
function storageAclStaysScoped(sources, target, parseAcl, targetMatches) {
  const allowed = ['authenticated', 'service_role'];
  const names = [
    ...target.parts,
    ...target.args
      .filter(({ key }) => key.startsWith('qualified:'))
      .flatMap(({ key }) => JSON.parse(key.slice(10).replace(/\[\]$/, ''))),
  ];
  return sources.every((source) =>
    statements(source).every((ts) => {
      const text = source.slice(ts[0].start, ts.at(-1).end).toLowerCase();
      if (/u&\s*['"]/.test(text) || hidesIdentifiers(ts)) return false;
      const nested = nestedStatements(ts, names);
      if (
        !nested ||
        nested.some(
          (nested) =>
            changesMembership(nested) && !(nested === ts && grantsPrivilege(ts))
        )
      )
        return false;
      if (!names.some((name) => text.includes(name))) return true;
      if (keyword(ts[0], 'revoke')) return true;
      if (!keyword(ts[0], 'grant')) return false;
      let acl;
      try {
        acl = parseAcl(ts);
      } catch {
        return false;
      }
      return Boolean(
        acl?.action === 'grant' &&
        !acl.schemas?.length &&
        acl.targets?.length &&
        acl.targets.every(
          (routine) =>
            routine.parts?.length === 2 &&
            targetMatches(routine, { target }, acl.action)
        ) &&
        acl.roles.every((name) => allowed.includes(name)) &&
        !ts.some(
          (token) =>
            keyword(token, 'with') || (token.quoted && token.value === 'public')
        )
      );
    })
  );
}

// Routine bodies and string literals are lexed again so comments and quoting
// inside them cannot split keywords. Adjacent string literals are joined as
// PostgreSQL joins them. A body that does not lex, nesting deeper than eight
// levels, or a string that does not lex but carries escapes or membership
// keywords leaves the proof unproven (`null`). So does any literal that names
// the routine or carries `U&` or `E` escapes, and dynamic `EXECUTE` below the
// first body level, which the repository scan does not reach.
function nestedStatements(ts, names, depth = 0) {
  if (depth >= 2 && ts.some((token) => keyword(token, 'execute'))) return null;
  const literals = [];
  for (const [index, token] of ts.entries()) {
    if (token.kind !== 'body' && token.kind !== 'string') continue;
    const before = ts[index - 1];
    if (
      token.kind === 'string' &&
      keyword(before, 'e') &&
      before.end === token.start &&
      token.value.includes('\\')
    )
      return null;
    if (token.kind === 'string' && before?.kind === 'string')
      literals.at(-1).value += token.value;
    else literals.push({ value: token.value, body: token.kind === 'body' });
  }
  const nested = [ts];
  for (const literal of literals) {
    const text = literal.value.toLowerCase();
    if (/u&\s*['"]/.test(text) || names.some((name) => text.includes(name)))
      return null;
    let inner;
    try {
      inner = statements(literal.value);
    } catch {
      if (literal.body || mayChangeMembership(literal.value)) return null;
      continue;
    }
    if (inner.length && depth >= 8) return null;
    for (const statement of inner) {
      const more = nestedStatements(statement, names, depth + 1);
      if (!more) return null;
      nested.push(...more);
    }
  }
  return nested;
}

function mayChangeMembership(text) {
  if (text.includes('\\')) return true;
  const words = new Set(text.toLowerCase().match(/[a-z_]+/g) ?? []);
  return (
    (words.has('alter') && words.has('group')) ||
    (words.has('create') &&
      ['role', 'user', 'group'].some((word) => words.has(word))) ||
    (words.has('grant') && words.has('to'))
  );
}

// Role membership changes are never proven here, whatever role they name.
function changesMembership(ts) {
  return ts.some((token, index) => {
    if (keyword(token, 'alter') && keyword(ts[index + 1], 'group')) return true;
    if (
      keyword(token, 'create') &&
      ['role', 'user', 'group'].some((kind) => keyword(ts[index + 1], kind))
    )
      return true;
    if (!keyword(token, 'grant')) return false;
    for (const next of ts.slice(index + 1)) {
      if (keyword(next, 'on')) return false;
      if (keyword(next, 'to')) return true;
    }
    return false;
  });
}

function grantsPrivilege(ts) {
  return keyword(ts[0], 'grant') && ts.some((token) => keyword(token, 'on'));
}

function verifyStorageAcl(
  sql,
  { entry, target, intervening = [], later },
  parseAcl,
  targetMatches
) {
  if (
    Object.entries(storageAclProof).some(([key, value]) => entry[key] !== value)
  )
    return false;
  const revoked = new Set();
  const granted = new Set();
  const allowed = ['authenticated', 'service_role'];
  for (const ts of statements(sql)) {
    if (
      ts.length === 1 &&
      ['begin', 'commit'].some((word) => keyword(ts[0], word))
    )
      continue;
    const acl = parseAcl(ts);
    const routine = acl?.targets?.[0];
    if (
      acl?.targets?.length !== 1 ||
      !routine?.qualified ||
      !routine.args ||
      routine.args.some((argument) => argument.ambiguous) ||
      routineKey(routine) !== routineKey(target) ||
      ts.some(
        (token) =>
          keyword(token, 'with') ||
          keyword(token, 'granted') ||
          (token.quoted && token.value === 'public')
      )
    )
      return false;
    for (const role of acl.roles) {
      if (acl.action === 'grant') {
        if (!allowed.includes(role)) return false;
        granted.add(role);
      } else {
        if (!['public', 'anon'].includes(role)) return false;
        revoked.add(role);
      }
    }
  }
  return (
    revoked.has('public') &&
    revoked.has('anon') &&
    allowed.every((role) => granted.has(role)) &&
    storageAclStaysScoped(
      [...intervening, ...withoutReviewedLater(later)],
      target,
      parseAcl,
      targetMatches
    )
  );
}

// Fix-forward proof is restricted to static routine definitions and ACLs.
function verifyRemediation(
  sql,
  { original, entry, intervening, later = [] },
  { catalogEntry, lintMigration, parseAcl, routineTarget, targetMatches }
) {
  if (statements(original).some(rollbackControl)) return false;
  const source = originalTarget(original, entry, routineTarget);
  if (!source) return false;
  const target = replayRoutineIdentity(
    source.target,
    [original.slice(source.offset), ...intervening],
    routineTarget
  );
  if (!target) return false;
  if (entry.remediationMode === 'acl-only')
    return verifyStorageAcl(
      sql,
      { entry, target, intervening, later },
      parseAcl,
      targetMatches
    );
  if (entry.remediationMode !== undefined) return false;
  const defs = definitions(sql);
  const matches = defs
    .map(catalogEntry)
    .filter(
      ({ target: candidate }) =>
        candidate.args &&
        candidate.args.every((arg) => !arg.ambiguous) &&
        routineKey(candidate) === routineKey(target)
    );
  if (matches.length !== 1 || lintMigration(sql).length) return false;
  const [fn] = matches;
  if (
    !fn.target.qualified ||
    !keyword(fn.tokens[1], 'or') ||
    !keyword(fn.tokens[2], 'replace')
  )
    return false;
  const configs = fn.tokens.flatMap((token, index, ts) =>
    keyword(token, 'set') && ts[index + 1]?.value === 'search_path'
      ? [index]
      : []
  );
  if (configs.length !== 1) return false;
  const [config] = configs;
  const setting = fn.tokens.slice(config + 2, config + 7);
  if (
    !/^(?:=|to) pg_catalog , pg_temp (?:as|language|security)$/.test(
      values(setting)
    ) ||
    !keyword(setting[1], 'pg_catalog') ||
    !keyword(setting[3], 'pg_temp')
  )
    return false;
  const offsets = new Set(defs.map((def) => def.offset));
  const clients = new Set(['public', 'anon', 'authenticated']);
  for (const ts of statements(sql)) {
    if (offsets.has(ts[0].start)) continue;
    if (
      ts.length === 1 &&
      ['begin', 'commit'].some((word) => keyword(ts[0], word))
    )
      continue;
    if (
      ts.length === 4 &&
      keyword(ts[0], 'notify') &&
      keyword(ts[1], 'pgrst') &&
      keyword(ts[2], ',') &&
      ts[3].kind === 'string' &&
      ts[3].value === 'reload schema'
    )
      continue;
    if (
      ts.length === 5 &&
      /^set local (?:lock_timeout|statement_timeout) = /.test(values(ts)) &&
      ts[4].kind === 'string'
    )
      continue;
    const acl = parseAcl(ts);
    if (!acl?.targets || ts.some((token) => keyword(token, 'granted')))
      return false;
    if (!acl.targets.some((target) => targetMatches(target, fn, acl.action)))
      continue;
    if (acl.action === 'grant') {
      if (acl.roles.some((role) => role !== 'service_role')) return false;
    } else if (ts[0].start > fn.offset) {
      const from = ts.findIndex((token) => keyword(token, 'from'));
      for (const token of ts.slice(from + 1)) {
        if (
          acl.roles.includes(token.value) &&
          token.kind === 'word' &&
          (!token.quoted || token.value !== 'public')
        )
          clients.delete(token.value);
      }
    }
  }
  return clients.size === 0;
}

module.exports.verifyRemediation = verifyRemediation;
