// Source-bound findings for the unlimited AI credit allowance migration. The
// applied file stays byte-for-byte unchanged; each entry is bound to its
// digest and records the effective ACL it leaves in place.
const path =
  'apps/database/supabase/migrations/20261203223000_unlimited_ai_credit_workspace_allowance.sql';
const fileDigest =
  '9bb36128d1ccfcc3fbd767de8d9dfdd2194afb2e1b09c36c8938ef47d122d2cb';
const getOrCreate =
  'CREATE OR REPLACE of the SECURITY DEFINER public.get_or_create_credit_balance(uuid,uuid) with a pinned search_path keeps its existing ACL: PUBLIC, anon and authenticated cannot EXECUTE and service_role can, as the anon-definer-migration-b and definer-execute-inventory pgTAP tests assert on the full migration chain';
const checkAllowance =
  'CREATE OR REPLACE of the SECURITY DEFINER public.check_ai_credit_allowance(uuid,text,text,integer,uuid) with a pinned search_path keeps the ACL restated by 20261124111000_meet_transcription_model_entitlement.sql: REVOKE ALL from PUBLIC, anon and authenticated, EXECUTE for service_role only';
module.exports = [
  {
    path,
    line: 146,
    rule: 'function-acl',
    fileDigest,
    digest: '373504721c0e8e6fc23a17f1a22867730892d1adab19898b9a91cf7a8c0e333a',
    reason:
      'SECURITY DEFINER private.revoke_unlimited_ai_credit_allowance(uuid,uuid) with a pinned search_path; REVOKE ALL from PUBLIC, anon, authenticated and service_role follows in the same file and no role is granted EXECUTE. It is an internal operator routine without the no-grant (internal) marker',
  },
  ...[
    [
      207,
      '16255c327b1fffb1cbdfed82d66c36e2c929314a864fd07b7a9467cac68ccbc9',
      getOrCreate,
    ],
    [
      349,
      'a924367a9b48e318a228330a687bfea01f57996c8c28ceb60c8db8219ea028b4',
      checkAllowance,
    ],
  ].flatMap(([line, digest, reason]) =>
    ['definer-public', 'function-acl'].map((rule) => ({
      path,
      line,
      rule,
      fileDigest,
      digest,
      reason,
    }))
  ),
];
