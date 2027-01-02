import * as fc from 'fast-check';

export const ORACLE_OWNER_A = '00000000-0000-4000-8000-000000009001';
export const ORACLE_OWNER_B = '00000000-0000-4000-8000-000000009002';
export const ORACLE_STAFF_USER = '00000000-0000-4000-8000-000000009003';
export const ORACLE_INQUIRY_ID = '00000000-0000-4000-8000-000000009010';
export const ORACLE_OTHER_INQUIRY_ID = '00000000-0000-4000-8000-000000009011';
export const ORACLE_UPLOAD_UUID = '11111111-1111-4111-8111-111111111111';

const BARE_MAX_LENGTH_NAME = `${'b'.repeat(251)}.png`; // 255 chars
const BARE_OVER_LENGTH_NAME = `${'b'.repeat(252)}.png`; // 256 chars

export type OracleRequesterKind = 'creator' | 'other_user' | 'staff' | 'anon';
export type OracleOwnerKind = 'owner_a' | 'owner_b' | 'none';
export type OracleInquiryIdKind = 'valid' | 'invalid';
export type OracleInquiryCollisionKind =
  | 'none'
  | 'foreign_user_id'
  | 'own_user_id'
  | 'lookup_error';
export type OraclePathForm =
  | 'own_new'
  | 'own_legacy'
  | 'bare_legacy_name'
  | 'bare_max_length'
  | 'bare_too_long'
  | 'bare_stored_own_requested'
  | 'foreign_user_prefix'
  | 'foreign_inquiry_prefix'
  | 'lookalike_prefix'
  | 'traversal_dotdot'
  | 'encoded_traversal'
  | 'encoded_percent'
  | 'backslash'
  | 'double_slash'
  | 'leading_slash'
  | 'trailing_slash'
  | 'https_url'
  | 'https_bare'
  | 'control_char'
  | 'whitespace_padded'
  | 'dot_segment'
  | 'query_string'
  | 'fragment'
  | 'empty'
  | 'unlisted_own_new';

export interface SupportInquiryOracleCase {
  requesterKind: OracleRequesterKind;
  ownerKind: OracleOwnerKind;
  inquiryIdKind: OracleInquiryIdKind;
  collisionKind: OracleInquiryCollisionKind;
  pathForm: OraclePathForm;
  storedImagesNull: boolean;
}

export interface SupportInquiryOracleExpected {
  decisionVerdict: string;
  storagePath: string | null;
  validateOnlyVerdict: string;
  allowedSetSize: number;
}

export function resolveOwnerUserId(ownerKind: OracleOwnerKind): string | null {
  if (ownerKind === 'owner_a') return ORACLE_OWNER_A;
  if (ownerKind === 'owner_b') return ORACLE_OWNER_B;
  return null;
}

export function resolveRequester(
  requesterKind: OracleRequesterKind,
  ownerKind: OracleOwnerKind
): { userId: string | null; isStaff: boolean } {
  const ownerId = resolveOwnerUserId(ownerKind);
  if (requesterKind === 'anon') return { userId: null, isStaff: false };
  if (requesterKind === 'staff') {
    return { userId: ORACLE_STAFF_USER, isStaff: true };
  }
  if (requesterKind === 'creator') {
    return { userId: ownerId ?? ORACLE_OWNER_A, isStaff: false };
  }
  return {
    userId: ownerId === ORACLE_OWNER_A ? ORACLE_OWNER_B : ORACLE_OWNER_A,
    isStaff: false,
  };
}

export function resolveInquiryId(
  kind: OracleInquiryIdKind,
  ownerKind: OracleOwnerKind,
  collisionKind: OracleInquiryCollisionKind
): string {
  if (kind === 'invalid') return 'bad/inquiry';
  const ownerId = resolveOwnerUserId(ownerKind) ?? ORACLE_OWNER_A;
  if (collisionKind === 'own_user_id') return ownerId;
  if (collisionKind === 'foreign_user_id') {
    return ownerId === ORACLE_OWNER_A ? ORACLE_OWNER_B : ORACLE_OWNER_A;
  }
  return ORACLE_INQUIRY_ID;
}

export function resolveInquiryIdCollides(
  collisionKind: OracleInquiryCollisionKind
): boolean {
  return collisionKind !== 'none';
}

export function materializePath(testCase: SupportInquiryOracleCase): string {
  const ownerPrefixId =
    resolveOwnerUserId(testCase.ownerKind) ?? ORACLE_OWNER_A;
  const foreignUserId =
    ownerPrefixId === ORACLE_OWNER_A ? ORACLE_OWNER_B : ORACLE_OWNER_A;
  const inquiryId = resolveInquiryId(
    testCase.inquiryIdKind,
    testCase.ownerKind,
    testCase.collisionKind
  );
  const effectiveInquiryPrefix =
    testCase.inquiryIdKind === 'valid' ? inquiryId : ORACLE_INQUIRY_ID;

  switch (testCase.pathForm) {
    case 'own_new':
      return `${ownerPrefixId}/${ORACLE_UPLOAD_UUID}-café shot.png`;
    case 'own_legacy':
      return `${effectiveInquiryPrefix}/legacy shot.png`;
    case 'bare_legacy_name':
      return 'photo shot.png';
    case 'bare_max_length':
      return BARE_MAX_LENGTH_NAME;
    case 'bare_too_long':
      return BARE_OVER_LENGTH_NAME;
    case 'bare_stored_own_requested':
      return `${ownerPrefixId}/bare-collision.png`;
    case 'foreign_user_prefix':
      return `${foreignUserId}/${ORACLE_UPLOAD_UUID}-secret.png`;
    case 'foreign_inquiry_prefix':
      return `${ORACLE_OTHER_INQUIRY_ID}/secret.png`;
    case 'lookalike_prefix':
      return `${ownerPrefixId}-evil/secret.png`;
    case 'traversal_dotdot':
      return `${ownerPrefixId}/../${foreignUserId}/secret.png`;
    case 'encoded_traversal':
      return `${ownerPrefixId}/%2e%2e/${foreignUserId}/secret.png`;
    case 'encoded_percent':
      return `${ownerPrefixId}/photo%20name.png`;
    case 'backslash':
      return `${ownerPrefixId}\\secret.png`;
    case 'double_slash':
      return `${ownerPrefixId}//photo.png`;
    case 'leading_slash':
      return `/${ownerPrefixId}/photo.png`;
    case 'trailing_slash':
      return `${ownerPrefixId}/photo/`;
    case 'https_url':
      return 'https://evil.example.test/secret.png';
    case 'https_bare':
      return 'https:evil.png';
    case 'control_char':
      return `${ownerPrefixId}/photo\u0000name.png`;
    case 'whitespace_padded':
      return ` ${ownerPrefixId}/photo.png`;
    case 'dot_segment':
      return `${ownerPrefixId}/./photo.png`;
    case 'query_string':
      return `${ownerPrefixId}/photo.png?download=1`;
    case 'fragment':
      return `${ownerPrefixId}/photo.png#top`;
    case 'empty':
      return '';
    case 'unlisted_own_new':
      return `${ownerPrefixId}/${ORACLE_UPLOAD_UUID}-unlisted.png`;
  }
}

export function materializeStoredImages(
  testCase: SupportInquiryOracleCase
): string[] | null {
  if (testCase.storedImagesNull) return null;
  if (testCase.pathForm === 'bare_stored_own_requested') {
    return ['bare-collision.png'];
  }
  if (testCase.pathForm === 'unlisted_own_new') {
    const ownerPrefixId =
      resolveOwnerUserId(testCase.ownerKind) ?? ORACLE_OWNER_A;
    return [`${ownerPrefixId}/${ORACLE_UPLOAD_UUID}-different.png`];
  }
  return [materializePath(testCase)];
}

const UNSAFE_PATH_FORMS = new Set<OraclePathForm>([
  'bare_too_long',
  'traversal_dotdot',
  'encoded_traversal',
  'encoded_percent',
  'backslash',
  'double_slash',
  'leading_slash',
  'trailing_slash',
  'https_url',
  'https_bare',
  'control_char',
  'whitespace_padded',
  'dot_segment',
  'query_string',
  'fragment',
]);

function predictValidateOnly(testCase: SupportInquiryOracleCase): string {
  if (testCase.inquiryIdKind === 'invalid') return 'denied:invalid_inquiry_id';
  if (testCase.ownerKind === 'none') return 'denied:missing_creator';
  if (testCase.pathForm === 'empty') return 'denied:empty_path';
  if (UNSAFE_PATH_FORMS.has(testCase.pathForm)) {
    return 'denied:unsafe_path_syntax';
  }
  if (
    testCase.pathForm === 'bare_legacy_name' ||
    testCase.pathForm === 'bare_max_length'
  ) {
    return testCase.collisionKind !== 'none'
      ? 'denied:inquiry_id_collides_with_user'
      : 'allowed:legacy_bare_name';
  }
  if (
    testCase.pathForm === 'own_new' ||
    testCase.pathForm === 'unlisted_own_new' ||
    testCase.pathForm === 'bare_stored_own_requested'
  ) {
    return 'allowed:creator';
  }
  if (testCase.pathForm === 'own_legacy') {
    if (testCase.collisionKind === 'own_user_id') return 'allowed:creator';
    return testCase.collisionKind !== 'none'
      ? 'denied:inquiry_id_collides_with_user'
      : 'allowed:legacy_inquiry';
  }
  if (
    testCase.pathForm === 'foreign_user_prefix' &&
    testCase.collisionKind === 'foreign_user_id'
  ) {
    return 'denied:inquiry_id_collides_with_user';
  }
  return 'denied:foreign_or_missing_prefix';
}

export function predictSupportInquiryOutcome(
  testCase: SupportInquiryOracleCase
): SupportInquiryOracleExpected {
  const validateOnlyVerdict = predictValidateOnly(testCase);
  const requested = materializePath(testCase);
  const inquiryId = resolveInquiryId(
    testCase.inquiryIdKind,
    testCase.ownerKind,
    testCase.collisionKind
  );
  const resolvedStoragePath =
    testCase.pathForm === 'bare_legacy_name' ||
    testCase.pathForm === 'bare_max_length'
      ? `${inquiryId}/${requested}`
      : requested;

  let allowedSetSize = 0;
  if (
    !testCase.storedImagesNull &&
    testCase.inquiryIdKind === 'valid' &&
    testCase.ownerKind !== 'none'
  ) {
    if (testCase.pathForm === 'bare_stored_own_requested') {
      allowedSetSize = testCase.collisionKind === 'none' ? 1 : 0;
    } else if (testCase.pathForm === 'unlisted_own_new') {
      allowedSetSize = 1;
    } else if (validateOnlyVerdict.startsWith('allowed:')) {
      allowedSetSize = 1;
    }
  }

  if (testCase.requesterKind === 'anon') {
    return {
      decisionVerdict: 'denied:unauthenticated',
      storagePath: null,
      validateOnlyVerdict,
      allowedSetSize,
    };
  }
  if (testCase.inquiryIdKind === 'invalid') {
    return {
      decisionVerdict: 'denied:invalid_inquiry_id',
      storagePath: null,
      validateOnlyVerdict,
      allowedSetSize,
    };
  }
  if (testCase.ownerKind === 'none') {
    return {
      decisionVerdict: 'denied:missing_creator',
      storagePath: null,
      validateOnlyVerdict,
      allowedSetSize,
    };
  }
  if (testCase.requesterKind === 'other_user') {
    return {
      decisionVerdict: 'denied:forbidden_requester',
      storagePath: null,
      validateOnlyVerdict,
      allowedSetSize,
    };
  }
  if (!validateOnlyVerdict.startsWith('allowed:')) {
    return {
      decisionVerdict: validateOnlyVerdict,
      storagePath: null,
      validateOnlyVerdict,
      allowedSetSize,
    };
  }
  if (
    testCase.storedImagesNull ||
    testCase.pathForm === 'unlisted_own_new' ||
    testCase.pathForm === 'bare_stored_own_requested'
  ) {
    return {
      decisionVerdict: 'denied:not_listed_on_inquiry',
      storagePath: null,
      validateOnlyVerdict,
      allowedSetSize,
    };
  }

  return {
    decisionVerdict: validateOnlyVerdict,
    storagePath: resolvedStoragePath,
    validateOnlyVerdict,
    allowedSetSize,
  };
}

export const ALL_PATH_FORMS: readonly OraclePathForm[] = [
  'own_new',
  'own_legacy',
  'bare_legacy_name',
  'bare_max_length',
  'bare_too_long',
  'bare_stored_own_requested',
  'foreign_user_prefix',
  'foreign_inquiry_prefix',
  'lookalike_prefix',
  'traversal_dotdot',
  'encoded_traversal',
  'encoded_percent',
  'backslash',
  'double_slash',
  'leading_slash',
  'trailing_slash',
  'https_url',
  'https_bare',
  'control_char',
  'whitespace_padded',
  'dot_segment',
  'query_string',
  'fragment',
  'empty',
  'unlisted_own_new',
];

export const SI_DECLARED_STATES: readonly string[] = [
  'allowed:creator',
  'allowed:legacy_inquiry',
  'allowed:legacy_bare_name',
  'denied:unauthenticated',
  'denied:invalid_inquiry_id',
  'denied:missing_creator',
  'denied:forbidden_requester',
  'denied:empty_path',
  'denied:unsafe_path_syntax',
  'denied:inquiry_id_collides_with_user',
  'denied:foreign_or_missing_prefix',
  'denied:not_listed_on_inquiry',
];

export interface SupportInquiryConstructedHistory {
  name: string;
  enters: readonly string[];
  build: () => SupportInquiryOracleCase;
}

const DEFAULT_CASE: SupportInquiryOracleCase = {
  requesterKind: 'creator',
  ownerKind: 'owner_a',
  inquiryIdKind: 'valid',
  collisionKind: 'none',
  pathForm: 'own_new',
  storedImagesNull: false,
};

function c(
  name: string,
  patch: Partial<SupportInquiryOracleCase>
): SupportInquiryConstructedHistory {
  const history: SupportInquiryOracleCase = { ...DEFAULT_CASE, ...patch };
  return {
    name,
    enters: [predictSupportInquiryOutcome(history).decisionVerdict],
    build: () => history,
  };
}

export const SI_CONSTRUCTED_HISTORIES: readonly SupportInquiryConstructedHistory[] =
  [
    c('creator_own_new_allowed', { pathForm: 'own_new' }),
    c('creator_own_legacy_allowed', { pathForm: 'own_legacy' }),
    c('creator_bare_legacy_allowed', { pathForm: 'bare_legacy_name' }),
    c('creator_bare_max_length_allowed', { pathForm: 'bare_max_length' }),
    c('creator_bare_too_long_denied', { pathForm: 'bare_too_long' }),
    c('creator_foreign_user_prefix_denied', {
      pathForm: 'foreign_user_prefix',
    }),
    c('creator_foreign_inquiry_prefix_denied', {
      pathForm: 'foreign_inquiry_prefix',
    }),
    c('creator_lookalike_prefix_denied', { pathForm: 'lookalike_prefix' }),
    c('creator_row_id_equals_foreign_user_legacy_denied', {
      collisionKind: 'foreign_user_id',
      pathForm: 'own_legacy',
    }),
    c('creator_row_id_equals_foreign_user_bare_denied', {
      collisionKind: 'foreign_user_id',
      pathForm: 'bare_legacy_name',
    }),
    c('creator_row_id_equals_own_user_bare_stored_denied', {
      collisionKind: 'own_user_id',
      pathForm: 'bare_stored_own_requested',
    }),
    c('creator_collision_lookup_error_fail_closed_denied', {
      collisionKind: 'lookup_error',
      pathForm: 'bare_legacy_name',
    }),
    c('creator_row_id_collision_still_allows_creator_prefix', {
      collisionKind: 'foreign_user_id',
      pathForm: 'own_new',
    }),
    c('creator_traversal_dotdot_denied', { pathForm: 'traversal_dotdot' }),
    c('creator_encoded_traversal_denied', { pathForm: 'encoded_traversal' }),
    c('creator_encoded_percent_denied', { pathForm: 'encoded_percent' }),
    c('creator_backslash_denied', { pathForm: 'backslash' }),
    c('creator_double_slash_denied', { pathForm: 'double_slash' }),
    c('creator_leading_slash_denied', { pathForm: 'leading_slash' }),
    c('creator_trailing_slash_denied', { pathForm: 'trailing_slash' }),
    c('creator_https_url_denied', { pathForm: 'https_url' }),
    c('creator_https_bare_denied', { pathForm: 'https_bare' }),
    c('creator_control_char_denied', { pathForm: 'control_char' }),
    c('creator_whitespace_padded_denied', { pathForm: 'whitespace_padded' }),
    c('creator_dot_segment_denied', { pathForm: 'dot_segment' }),
    c('creator_query_string_denied', { pathForm: 'query_string' }),
    c('creator_fragment_denied', { pathForm: 'fragment' }),
    c('creator_empty_path_denied', { pathForm: 'empty' }),
    c('creator_unlisted_own_new_denied', { pathForm: 'unlisted_own_new' }),
    c('creator_stored_images_null_denied', {
      ownerKind: 'owner_b',
      storedImagesNull: true,
    }),
    c('null_creator_denied', { ownerKind: 'none' }),
    c('other_user_denied', { requesterKind: 'other_user' }),
    c('staff_non_creator_allowed', {
      requesterKind: 'staff',
      pathForm: 'bare_legacy_name',
    }),
    c('staff_unlisted_path_denied', {
      requesterKind: 'staff',
      pathForm: 'unlisted_own_new',
    }),
    c('staff_foreign_user_prefix_denied', {
      requesterKind: 'staff',
      pathForm: 'foreign_user_prefix',
    }),
    c('staff_null_creator_denied', {
      requesterKind: 'staff',
      ownerKind: 'none',
    }),
    c('anon_denied', { requesterKind: 'anon' }),
    c('invalid_inquiry_id_denied', { inquiryIdKind: 'invalid' }),
  ];

// Weighted distribution preserves full shrinkability while ensuring generated
// histories under fixed seed 20261206 reach every allowed and denied outcome.
export const supportInquiryCaseArbitrary: fc.Arbitrary<SupportInquiryOracleCase> =
  fc.record({
    requesterKind: fc.constantFrom<OracleRequesterKind>(
      'creator',
      'creator',
      'creator',
      'creator',
      'other_user',
      'staff',
      'anon'
    ),
    ownerKind: fc.constantFrom<OracleOwnerKind>(
      'owner_a',
      'owner_a',
      'owner_b',
      'owner_b',
      'none'
    ),
    inquiryIdKind: fc.constantFrom<OracleInquiryIdKind>(
      'valid',
      'valid',
      'valid',
      'valid',
      'invalid'
    ),
    collisionKind: fc.constantFrom<OracleInquiryCollisionKind>(
      'none',
      'none',
      'none',
      'foreign_user_id',
      'own_user_id',
      'lookup_error'
    ),
    pathForm: fc.constantFrom<OraclePathForm>(
      'own_new',
      'own_new',
      'own_legacy',
      'own_legacy',
      'bare_legacy_name',
      'bare_legacy_name',
      'unlisted_own_new',
      'unlisted_own_new',
      'empty',
      'empty',
      ...ALL_PATH_FORMS
    ),
    storedImagesNull: fc.constantFrom<boolean>(false, false, false, true),
  });
