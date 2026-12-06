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
export type OraclePathForm =
  | 'own_new'
  | 'own_legacy'
  | 'bare_legacy_name'
  | 'bare_max_length'
  | 'bare_too_long'
  | 'foreign_user_prefix'
  | 'foreign_inquiry_prefix'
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
  pathForm: OraclePathForm;
  storedImagesNull: boolean;
}

export interface SupportInquiryOracleExpected {
  decisionVerdict: string;
  storagePath: string | null;
  validateOnlyVerdict: string;
  allowedSetSize: number;
  directOmitAllowed: boolean;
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
  if (requesterKind === 'anon') {
    return { userId: null, isStaff: false };
  }
  if (requesterKind === 'staff') {
    return { userId: ORACLE_STAFF_USER, isStaff: true };
  }
  if (requesterKind === 'creator') {
    return {
      userId: ownerId ?? ORACLE_OWNER_A,
      isStaff: false,
    };
  }
  return {
    userId: ownerId === ORACLE_OWNER_A ? ORACLE_OWNER_B : ORACLE_OWNER_A,
    isStaff: false,
  };
}

export function resolveInquiryId(kind: OracleInquiryIdKind): string {
  return kind === 'valid' ? ORACLE_INQUIRY_ID : 'bad/inquiry';
}

export function materializePath(
  ownerKind: OracleOwnerKind,
  pathForm: OraclePathForm
): string {
  const ownerPrefixId = resolveOwnerUserId(ownerKind) ?? ORACLE_OWNER_A;
  const foreignUserId =
    ownerPrefixId === ORACLE_OWNER_A ? ORACLE_OWNER_B : ORACLE_OWNER_A;

  switch (pathForm) {
    case 'own_new':
      return `${ownerPrefixId}/${ORACLE_UPLOAD_UUID}-café shot.png`;
    case 'own_legacy':
      return `${ORACLE_INQUIRY_ID}/legacy shot.png`;
    case 'bare_legacy_name':
      return 'photo shot.png';
    case 'bare_max_length':
      return BARE_MAX_LENGTH_NAME;
    case 'bare_too_long':
      return BARE_OVER_LENGTH_NAME;
    case 'foreign_user_prefix':
      return `${foreignUserId}/${ORACLE_UPLOAD_UUID}-secret.png`;
    case 'foreign_inquiry_prefix':
      return `${ORACLE_OTHER_INQUIRY_ID}/secret.png`;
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
  if (testCase.storedImagesNull) {
    return null;
  }
  const requested = materializePath(testCase.ownerKind, testCase.pathForm);
  if (testCase.pathForm === 'unlisted_own_new') {
    const ownerPrefixId =
      resolveOwnerUserId(testCase.ownerKind) ?? ORACLE_OWNER_A;
    return [`${ownerPrefixId}/${ORACLE_UPLOAD_UUID}-different.png`];
  }
  return [requested];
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

const FOREIGN_PREFIX_FORMS = new Set<OraclePathForm>([
  'foreign_user_prefix',
  'foreign_inquiry_prefix',
]);

function predictValidateOnly(testCase: SupportInquiryOracleCase): string {
  if (testCase.inquiryIdKind === 'invalid') {
    return 'denied:invalid_inquiry_id';
  }
  if (testCase.ownerKind === 'none') {
    return 'denied:missing_creator';
  }
  if (testCase.pathForm === 'empty') {
    return 'denied:empty_path';
  }
  if (UNSAFE_PATH_FORMS.has(testCase.pathForm)) {
    return 'denied:unsafe_path_syntax';
  }
  if (FOREIGN_PREFIX_FORMS.has(testCase.pathForm)) {
    return 'denied:foreign_or_missing_prefix';
  }
  if (
    testCase.pathForm === 'bare_legacy_name' ||
    testCase.pathForm === 'bare_max_length'
  ) {
    return 'allowed:legacy_bare_name';
  }
  if (testCase.pathForm === 'own_legacy') {
    return 'allowed:legacy_inquiry';
  }
  return 'allowed:creator';
}

export function predictSupportInquiryOutcome(
  testCase: SupportInquiryOracleCase
): SupportInquiryOracleExpected {
  const validateOnlyVerdict = predictValidateOnly(testCase);
  const requested = materializePath(testCase.ownerKind, testCase.pathForm);
  const resolvedStoragePath =
    testCase.pathForm === 'bare_legacy_name' ||
    testCase.pathForm === 'bare_max_length'
      ? `${ORACLE_INQUIRY_ID}/${requested}`
      : requested;

  let allowedSetSize = 0;
  if (
    !testCase.storedImagesNull &&
    testCase.inquiryIdKind === 'valid' &&
    testCase.ownerKind !== 'none'
  ) {
    if (testCase.pathForm === 'unlisted_own_new') {
      allowedSetSize = 1;
    } else if (validateOnlyVerdict.startsWith('allowed:')) {
      allowedSetSize = 1;
    }
  }

  const requesterAllowed =
    testCase.requesterKind === 'creator' &&
    testCase.inquiryIdKind === 'valid' &&
    testCase.ownerKind !== 'none';
  const directOmitAllowed =
    requesterAllowed && validateOnlyVerdict.startsWith('allowed:');

  if (testCase.requesterKind === 'anon') {
    return {
      decisionVerdict: 'denied:unauthenticated',
      storagePath: null,
      validateOnlyVerdict,
      allowedSetSize,
      directOmitAllowed,
    };
  }
  if (testCase.inquiryIdKind === 'invalid') {
    return {
      decisionVerdict: 'denied:invalid_inquiry_id',
      storagePath: null,
      validateOnlyVerdict,
      allowedSetSize,
      directOmitAllowed,
    };
  }
  if (testCase.ownerKind === 'none') {
    return {
      decisionVerdict: 'denied:missing_creator',
      storagePath: null,
      validateOnlyVerdict,
      allowedSetSize,
      directOmitAllowed,
    };
  }
  if (testCase.requesterKind !== 'creator') {
    return {
      decisionVerdict: 'denied:forbidden_requester',
      storagePath: null,
      validateOnlyVerdict,
      allowedSetSize,
      directOmitAllowed,
    };
  }
  if (!validateOnlyVerdict.startsWith('allowed:')) {
    return {
      decisionVerdict: validateOnlyVerdict,
      storagePath: null,
      validateOnlyVerdict,
      allowedSetSize,
      directOmitAllowed,
    };
  }
  if (testCase.storedImagesNull || testCase.pathForm === 'unlisted_own_new') {
    return {
      decisionVerdict: 'denied:not_listed_on_inquiry',
      storagePath: null,
      validateOnlyVerdict,
      allowedSetSize,
      directOmitAllowed,
    };
  }

  return {
    decisionVerdict: validateOnlyVerdict,
    storagePath: resolvedStoragePath,
    validateOnlyVerdict,
    allowedSetSize,
    directOmitAllowed,
  };
}

export const ALL_PATH_FORMS: readonly OraclePathForm[] = [
  'own_new',
  'own_legacy',
  'bare_legacy_name',
  'bare_max_length',
  'bare_too_long',
  'foreign_user_prefix',
  'foreign_inquiry_prefix',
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
  'denied:foreign_or_missing_prefix',
  'denied:not_listed_on_inquiry',
];

export interface SupportInquiryConstructedHistory {
  name: string;
  enters: readonly string[];
  build: () => SupportInquiryOracleCase;
}

function c(
  name: string,
  history: SupportInquiryOracleCase
): SupportInquiryConstructedHistory {
  return {
    name,
    enters: [predictSupportInquiryOutcome(history).decisionVerdict],
    build: () => history,
  };
}

export const SI_CONSTRUCTED_HISTORIES: readonly SupportInquiryConstructedHistory[] =
  [
    c('creator_own_new_allowed', {
      requesterKind: 'creator',
      ownerKind: 'owner_a',
      inquiryIdKind: 'valid',
      pathForm: 'own_new',
      storedImagesNull: false,
    }),
    c('creator_own_legacy_allowed', {
      requesterKind: 'creator',
      ownerKind: 'owner_a',
      inquiryIdKind: 'valid',
      pathForm: 'own_legacy',
      storedImagesNull: false,
    }),
    c('creator_bare_legacy_allowed', {
      requesterKind: 'creator',
      ownerKind: 'owner_a',
      inquiryIdKind: 'valid',
      pathForm: 'bare_legacy_name',
      storedImagesNull: false,
    }),
    c('creator_bare_max_length_allowed', {
      requesterKind: 'creator',
      ownerKind: 'owner_a',
      inquiryIdKind: 'valid',
      pathForm: 'bare_max_length',
      storedImagesNull: false,
    }),
    c('creator_bare_too_long_denied', {
      requesterKind: 'creator',
      ownerKind: 'owner_a',
      inquiryIdKind: 'valid',
      pathForm: 'bare_too_long',
      storedImagesNull: false,
    }),
    c('creator_foreign_user_prefix_denied', {
      requesterKind: 'creator',
      ownerKind: 'owner_a',
      inquiryIdKind: 'valid',
      pathForm: 'foreign_user_prefix',
      storedImagesNull: false,
    }),
    c('creator_foreign_inquiry_prefix_denied', {
      requesterKind: 'creator',
      ownerKind: 'owner_a',
      inquiryIdKind: 'valid',
      pathForm: 'foreign_inquiry_prefix',
      storedImagesNull: false,
    }),
    c('creator_traversal_dotdot_denied', {
      requesterKind: 'creator',
      ownerKind: 'owner_a',
      inquiryIdKind: 'valid',
      pathForm: 'traversal_dotdot',
      storedImagesNull: false,
    }),
    c('creator_encoded_traversal_denied', {
      requesterKind: 'creator',
      ownerKind: 'owner_a',
      inquiryIdKind: 'valid',
      pathForm: 'encoded_traversal',
      storedImagesNull: false,
    }),
    c('creator_encoded_percent_denied', {
      requesterKind: 'creator',
      ownerKind: 'owner_a',
      inquiryIdKind: 'valid',
      pathForm: 'encoded_percent',
      storedImagesNull: false,
    }),
    c('creator_backslash_denied', {
      requesterKind: 'creator',
      ownerKind: 'owner_a',
      inquiryIdKind: 'valid',
      pathForm: 'backslash',
      storedImagesNull: false,
    }),
    c('creator_double_slash_denied', {
      requesterKind: 'creator',
      ownerKind: 'owner_a',
      inquiryIdKind: 'valid',
      pathForm: 'double_slash',
      storedImagesNull: false,
    }),
    c('creator_leading_slash_denied', {
      requesterKind: 'creator',
      ownerKind: 'owner_a',
      inquiryIdKind: 'valid',
      pathForm: 'leading_slash',
      storedImagesNull: false,
    }),
    c('creator_trailing_slash_denied', {
      requesterKind: 'creator',
      ownerKind: 'owner_a',
      inquiryIdKind: 'valid',
      pathForm: 'trailing_slash',
      storedImagesNull: false,
    }),
    c('creator_https_url_denied', {
      requesterKind: 'creator',
      ownerKind: 'owner_a',
      inquiryIdKind: 'valid',
      pathForm: 'https_url',
      storedImagesNull: false,
    }),
    c('creator_https_bare_denied', {
      requesterKind: 'creator',
      ownerKind: 'owner_a',
      inquiryIdKind: 'valid',
      pathForm: 'https_bare',
      storedImagesNull: false,
    }),
    c('creator_control_char_denied', {
      requesterKind: 'creator',
      ownerKind: 'owner_a',
      inquiryIdKind: 'valid',
      pathForm: 'control_char',
      storedImagesNull: false,
    }),
    c('creator_whitespace_padded_denied', {
      requesterKind: 'creator',
      ownerKind: 'owner_a',
      inquiryIdKind: 'valid',
      pathForm: 'whitespace_padded',
      storedImagesNull: false,
    }),
    c('creator_dot_segment_denied', {
      requesterKind: 'creator',
      ownerKind: 'owner_a',
      inquiryIdKind: 'valid',
      pathForm: 'dot_segment',
      storedImagesNull: false,
    }),
    c('creator_query_string_denied', {
      requesterKind: 'creator',
      ownerKind: 'owner_a',
      inquiryIdKind: 'valid',
      pathForm: 'query_string',
      storedImagesNull: false,
    }),
    c('creator_fragment_denied', {
      requesterKind: 'creator',
      ownerKind: 'owner_a',
      inquiryIdKind: 'valid',
      pathForm: 'fragment',
      storedImagesNull: false,
    }),
    c('creator_empty_path_denied', {
      requesterKind: 'creator',
      ownerKind: 'owner_a',
      inquiryIdKind: 'valid',
      pathForm: 'empty',
      storedImagesNull: false,
    }),
    c('creator_unlisted_own_new_denied', {
      requesterKind: 'creator',
      ownerKind: 'owner_a',
      inquiryIdKind: 'valid',
      pathForm: 'unlisted_own_new',
      storedImagesNull: false,
    }),
    c('creator_stored_images_null_denied', {
      requesterKind: 'creator',
      ownerKind: 'owner_b',
      inquiryIdKind: 'valid',
      pathForm: 'own_new',
      storedImagesNull: true,
    }),
    c('null_creator_denied', {
      requesterKind: 'creator',
      ownerKind: 'none',
      inquiryIdKind: 'valid',
      pathForm: 'own_new',
      storedImagesNull: false,
    }),
    c('other_user_denied', {
      requesterKind: 'other_user',
      ownerKind: 'owner_a',
      inquiryIdKind: 'valid',
      pathForm: 'own_new',
      storedImagesNull: false,
    }),
    c('staff_non_creator_denied', {
      requesterKind: 'staff',
      ownerKind: 'owner_a',
      inquiryIdKind: 'valid',
      pathForm: 'bare_legacy_name',
      storedImagesNull: false,
    }),
    c('anon_denied', {
      requesterKind: 'anon',
      ownerKind: 'owner_a',
      inquiryIdKind: 'valid',
      pathForm: 'own_new',
      storedImagesNull: false,
    }),
    c('invalid_inquiry_id_denied', {
      requesterKind: 'creator',
      ownerKind: 'owner_a',
      inquiryIdKind: 'invalid',
      pathForm: 'own_new',
      storedImagesNull: false,
    }),
  ];

export const supportInquiryCaseArbitrary: fc.Arbitrary<SupportInquiryOracleCase> =
  fc.record({
    requesterKind: fc.constantFrom<OracleRequesterKind>(
      'creator',
      'other_user',
      'staff',
      'anon'
    ),
    ownerKind: fc.constantFrom<OracleOwnerKind>('owner_a', 'owner_b', 'none'),
    inquiryIdKind: fc.constantFrom<OracleInquiryIdKind>('valid', 'invalid'),
    pathForm: fc.constantFrom<OraclePathForm>(...ALL_PATH_FORMS),
    storedImagesNull: fc.boolean(),
  });
