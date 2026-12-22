// Scope covers all exported HTTP methods. Digests pin the route and its authorization dependencies.
const {
  supabaseCookieImports,
  workspaceRolePermissionImports,
} = require('./security-route-reviewed-signed-in-auth-pins');
const appTokenImports = {
  'packages/utils/src/required-mfa-policy.ts':
    '93c91e5e5a3e808db9e28df33659c74cfefa8ef6a34c87159402acf14dbe9a12',
  'packages/utils/src/app-coordination-token.ts':
    '4181a4157bf4080ddcc4eaaaf4f87d6acf0261953974c076ec12640499f089c1',
  'packages/utils/src/session-assurance.ts':
    '5caf06a962827a4bbac95983dbe626aaf926d28e79e242b47f09b3c2cad10504',
};

const workspaceRoleImports = {
  'packages/utils/src/creator-grant-permissions.ts':
    '5724ea06fffde342eef16b8f4893a12800ea4f60cf113d4ef5d74860721fc980',
  'packages/utils/src/explicit-grant-permissions.ts':
    '40743b07abf38a67f83ffbe8b7e4850f0c59ea87f4360177592f0dfb59eb0eda',
};

const commonImports = {
  ...supabaseCookieImports,
  ...workspaceRoleImports,
  'packages/supabase/src/next/auth-session-user.ts':
    'f032d69bd3949b56f7a1199e5fd7aba9ef60cb190caa808862ac81d3e8f6b13a',
  'packages/supabase/src/next/server.ts':
    'a097dd3bc27053a6b4a6b59de8e6c1179ab56d3221579b49882dc4469d6c3b5c',
  'packages/utils/src/permissions.tsx':
    'ae1021ff826e5c520e8482da0ed38c1d5ad45524224882d0167022d6410948d7',
  'packages/utils/src/workspace-helper.ts':
    '6031a1a1f350f025e11b8bf506dfbef79b81ae3ddb6011a157cb858783fb556a',
  ...workspaceRolePermissionImports,
};

const review = {
  reviewer: 'helper t1',
  reviewed: '2026-12-23',
  review_by: '2027-01-21',
};
// These reviews ended early, so the scan lists their routes until a new review.
const endedReview = { reviewer: 'Codex', review_by: '2026-12-21' };

module.exports = {
  'apps/ai/src/app/api/v1/workspaces/[wsId]/ai/playground/route.ts': {
    ...review,
    digest: 'b0e5e0374becbe6ab0dc686d641c5e5a5127abc6ee19ee5d57b5c8163e7c4cc3',
    scope:
      'GET and POST require an AI app session or Supabase session fallback, a joined workspace and manage_ai_keys. The saved key must be active and belong to that workspace. POST also applies the caller’s AI data consent policy.',
    imports: {
      ...appTokenImports,
      ...commonImports,
      'apps/ai/src/lib/session-api.ts':
        '046550895423df8d8333372e41d4f8575bf68276a834f866f0c586f48b52d7b2',
      'packages/ai/src/chat/ai-data-consent.ts':
        '5ea609e4540cc1882decd062bac126d8f997eebe2aea69b72196193a01cd09f7',
      'packages/auth/src/app-coordination.ts':
        '599cdcd17ab8e27fae3809f18ca404564f2ca2bbf79495e0fe55b1e23d083cad',
      'packages/auth/src/app-session-core.ts':
        '8b25ae975ac1c98c8240aaebcfc32cf9be426cd34c8f704e1dfcee21ff8a6877',
      'packages/auth/src/app-session-policy.ts':
        '87f3339229c899ca5be1fd585d09dd1242df1a2c4fbcc513b611622b896f230b',
      'packages/auth/src/app-session-user.ts':
        '14755299e45a5620cbce3fd1eaef6c011ddfa0bbcd8ef5500e8e9cb293351992',
      'packages/auth/src/app-session.ts':
        '0ee0f04564cf40810bff7641336d64a599e8cef16e4e90fbef22ef7a13efab5e',
      'packages/auth/src/supabase-session-user.ts':
        '01ff6cf4358d6fdca5260aa198c4d1a5226d88367b6504d1f700587ef64b9d39',
      'packages/satellite/src/auth-request.ts':
        '4885cc395ead6b8897cc3de43aa02b711eb962dcb808a1bcec4bc30eac72032c',
      'packages/satellite/src/auth.ts':
        'bae3abd232a2f47077f6a74865420f221f3821c8826507ce1019d8fee1ecfaed',
      'packages/utils/src/ai-consent-session.ts':
        'e630236216550dec343f23d46b67bf333f59447a73c37d4e6d35f3a78cc07041',
      'packages/utils/src/ai-data-consent-store.ts':
        '3e4763acc16a497514ec17c9e024bcad17ee93b3bbe2bc3690df876ccb6dd5d1',
    },
  },
  'apps/mail/src/app/api/ai/email-draft/route.ts': {
    ...review,
    digest: '2f14dfc306c1fc846d7a1d5a4d1c6f49229279ece75bac16e54e3cc3dcda6b4c',
    scope:
      'POST requires a Supabase cookie or access bearer or Mail or Platform app session (including Platform-target CLI access) with ANY workspace membership, or a valid x-tuturuuu-ai-temp-auth token whose body workspace, or token workspace when the body omits it, passes a fresh MEMBER check. Either path requires verified staff, including the configured XWF class, and the user’s AI data consent policy.',
    imports: {
      'packages/auth/src/cli-session.ts':
        '11211ca637eca42648e490c02cdaa69f59a1b4bd43449bf76cd0674efe31c7d6',
      ...appTokenImports,
      ...commonImports,
      'apps/mail/src/lib/mail/auth.ts':
        'cb963545ec7c39aa8469f4b026fe4e990deb9fb7544fd85a3d07f2310f0ba54d',
      'apps/mail/src/lib/mail/mailbox-notification-access.ts':
        '84d4f710e3a8df7a200c7a946492390ea4afa72a4c9a83d3c475f57e9e4e6906',
      'apps/mail/src/lib/mail/reviewer-access.ts':
        '9fe406d550723d10a7325ad8ea91f470a447308ed1f6a9a6ab68363d5a31bbea',
      'packages/ai/src/chat/ai-data-consent.ts':
        '5ea609e4540cc1882decd062bac126d8f997eebe2aea69b72196193a01cd09f7',
      'packages/ai/src/chat/google/route-auth.ts':
        '66fc03a31a78b5c220298fe154bd64509f6a05db48287032d18c48a0c62eabe8',
      'packages/auth/src/app-coordination.ts':
        '599cdcd17ab8e27fae3809f18ca404564f2ca2bbf79495e0fe55b1e23d083cad',
      'packages/auth/src/app-session-core.ts':
        '8b25ae975ac1c98c8240aaebcfc32cf9be426cd34c8f704e1dfcee21ff8a6877',
      'packages/auth/src/app-session-policy.ts':
        '87f3339229c899ca5be1fd585d09dd1242df1a2c4fbcc513b611622b896f230b',
      'packages/auth/src/app-session-user.ts':
        '14755299e45a5620cbce3fd1eaef6c011ddfa0bbcd8ef5500e8e9cb293351992',
      'packages/auth/src/app-session.ts':
        '0ee0f04564cf40810bff7641336d64a599e8cef16e4e90fbef22ef7a13efab5e',
      'packages/supabase/src/next/user.ts':
        '80a80a4982d3429ca71fa40fcd549f45d26ea691f14e8219ccdb206a2195d546',
      'packages/utils/src/ai-consent-session.ts':
        'e630236216550dec343f23d46b67bf333f59447a73c37d4e6d35f3a78cc07041',
      'packages/utils/src/ai-data-consent-store.ts':
        '3e4763acc16a497514ec17c9e024bcad17ee93b3bbe2bc3690df876ccb6dd5d1',
      'packages/utils/src/ai-temp-auth-constants.ts':
        '9d4a0a02d3caf079239a5299b256ed59a92ed0c510c045540e00b561cac94fe9',
      'packages/utils/src/ai-temp-auth.ts':
        'f6d4fae1d02294dc920aa85622fc1dc8948a71e39f7eda62ebe29a3a7bea3978',
      'packages/utils/src/email/staff-session.ts':
        '0b2f1e1112abc49f6196c74ef996343e55f4139ae08e090727aa9b497c54bccb',
      'packages/utils/src/required-mfa-app-session.ts':
        'de5b53167454d8069ebbe8636d06dcb07b3d9034e4d023db87d7dc8a31ebccb2',
    },
  },
  'apps/mail/src/app/api/v1/workspaces/[wsId]/mail/mailboxes/[mailboxId]/ai/draft/route.ts':
    {
      ...review,
      digest:
        'b720b1b041438f8785718d5e48bb5ccfc331f798765c04c4bbeda8e2dff09eb9',
      scope:
        'POST requires a Supabase cookie or access bearer, or a Mail or Platform app session (including Platform-target CLI access). Mail access requires ANY workspace membership. Staff may use the workspace. Non-staff also need a managed mailbox or reviewer eligibility and a personal workspace. The active mailbox requires owner/admin/sender access or the group sending policy, and group access requires a confirmed active personal mailbox. Draft generation checks AI data consent. The authorized mailbox lookup can initialize system labels before the later AI consent gate.',
      imports: {
        'apps/mail/src/lib/mail/repository/shared.ts':
          '7085940c17349d747897d8d27371c1264f46370f00a824d4c85c46f370765ba2',
        'packages/auth/src/cli-session.ts':
          '11211ca637eca42648e490c02cdaa69f59a1b4bd43449bf76cd0674efe31c7d6',
        ...appTokenImports,
        ...commonImports,
        'apps/mail/src/lib/mail/auth.ts':
          'cb963545ec7c39aa8469f4b026fe4e990deb9fb7544fd85a3d07f2310f0ba54d',
        'apps/mail/src/lib/mail/groups/policy.ts':
          'f46c84f7ee80500d7bf7cbb324923d9727e271b54ff1606ecc89ddbb85a4ce37',
        'apps/mail/src/lib/mail/mailbox-notification-access.ts':
          '84d4f710e3a8df7a200c7a946492390ea4afa72a4c9a83d3c475f57e9e4e6906',
        'apps/mail/src/lib/mail/repository.ts':
          'c7f75eae1c6cc52b765aa73593d36cec9eac6c558dfa53b4224b9b54b210c2e0',
        'apps/mail/src/lib/mail/repository/bootstrap.ts':
          'e742e9ca8406b7f8d804fb6f17afae4279402ce2fcd5f5f7acf8d42c2daba372',
        'apps/mail/src/lib/mail/reviewer-access.ts':
          '9fe406d550723d10a7325ad8ea91f470a447308ed1f6a9a6ab68363d5a31bbea',
        'apps/mail/src/lib/mail/route-utils.ts':
          '69bcb0ab1eb93e77774f2bb488c7d9124c43e1276a77ad66586f4097a57d87ed',
        'packages/ai/src/chat/ai-data-consent.ts':
          '5ea609e4540cc1882decd062bac126d8f997eebe2aea69b72196193a01cd09f7',
        'packages/auth/src/app-coordination.ts':
          '599cdcd17ab8e27fae3809f18ca404564f2ca2bbf79495e0fe55b1e23d083cad',
        'packages/auth/src/app-session-core.ts':
          '8b25ae975ac1c98c8240aaebcfc32cf9be426cd34c8f704e1dfcee21ff8a6877',
        'packages/auth/src/app-session-policy.ts':
          '87f3339229c899ca5be1fd585d09dd1242df1a2c4fbcc513b611622b896f230b',
        'packages/auth/src/app-session-user.ts':
          '14755299e45a5620cbce3fd1eaef6c011ddfa0bbcd8ef5500e8e9cb293351992',
        'packages/auth/src/app-session.ts':
          '0ee0f04564cf40810bff7641336d64a599e8cef16e4e90fbef22ef7a13efab5e',
        'packages/supabase/src/next/user.ts':
          '80a80a4982d3429ca71fa40fcd549f45d26ea691f14e8219ccdb206a2195d546',
        'packages/utils/src/ai-consent-session.ts':
          'e630236216550dec343f23d46b67bf333f59447a73c37d4e6d35f3a78cc07041',
        'packages/utils/src/ai-data-consent-store.ts':
          '3e4763acc16a497514ec17c9e024bcad17ee93b3bbe2bc3690df876ccb6dd5d1',
        'packages/utils/src/email/staff-session.ts':
          '0b2f1e1112abc49f6196c74ef996343e55f4139ae08e090727aa9b497c54bccb',
      },
    },
  'apps/mail/src/app/api/v1/workspaces/[wsId]/mail/mailboxes/[mailboxId]/ai/labels/route.ts':
    {
      ...review,
      digest:
        '523219eeb36411cd34bcd518ac5777dee2402cc827dae1668429146416b0fb4d',
      scope:
        'POST requires a Supabase cookie or access bearer or a Mail or Platform app session (including Platform-target CLI access) and ANY workspace membership. Non-staff also need a managed mailbox or reviewer eligibility and a personal workspace. An active mailbox requires owner/admin for label suggestions, and owner/admin/sender or group-send policy for the other action. Group use requires an active personal mailbox. AI work enforces caller consent. The authorized mailbox lookup can initialize system labels before the later AI consent gate.',
      imports: {
        'apps/mail/src/lib/mail/repository/shared.ts':
          '7085940c17349d747897d8d27371c1264f46370f00a824d4c85c46f370765ba2',
        'packages/auth/src/cli-session.ts':
          '11211ca637eca42648e490c02cdaa69f59a1b4bd43449bf76cd0674efe31c7d6',
        ...appTokenImports,
        ...commonImports,
        'apps/mail/src/lib/mail/auth.ts':
          'cb963545ec7c39aa8469f4b026fe4e990deb9fb7544fd85a3d07f2310f0ba54d',
        'apps/mail/src/lib/mail/groups/policy.ts':
          'f46c84f7ee80500d7bf7cbb324923d9727e271b54ff1606ecc89ddbb85a4ce37',
        'apps/mail/src/lib/mail/mailbox-notification-access.ts':
          '84d4f710e3a8df7a200c7a946492390ea4afa72a4c9a83d3c475f57e9e4e6906',
        'apps/mail/src/lib/mail/repository.ts':
          'c7f75eae1c6cc52b765aa73593d36cec9eac6c558dfa53b4224b9b54b210c2e0',
        'apps/mail/src/lib/mail/repository/bootstrap.ts':
          'e742e9ca8406b7f8d804fb6f17afae4279402ce2fcd5f5f7acf8d42c2daba372',
        'apps/mail/src/lib/mail/reviewer-access.ts':
          '9fe406d550723d10a7325ad8ea91f470a447308ed1f6a9a6ab68363d5a31bbea',
        'apps/mail/src/lib/mail/route-utils.ts':
          '69bcb0ab1eb93e77774f2bb488c7d9124c43e1276a77ad66586f4097a57d87ed',
        'packages/ai/src/chat/ai-data-consent.ts':
          '5ea609e4540cc1882decd062bac126d8f997eebe2aea69b72196193a01cd09f7',
        'packages/auth/src/app-coordination.ts':
          '599cdcd17ab8e27fae3809f18ca404564f2ca2bbf79495e0fe55b1e23d083cad',
        'packages/auth/src/app-session-core.ts':
          '8b25ae975ac1c98c8240aaebcfc32cf9be426cd34c8f704e1dfcee21ff8a6877',
        'packages/auth/src/app-session-policy.ts':
          '87f3339229c899ca5be1fd585d09dd1242df1a2c4fbcc513b611622b896f230b',
        'packages/auth/src/app-session-user.ts':
          '14755299e45a5620cbce3fd1eaef6c011ddfa0bbcd8ef5500e8e9cb293351992',
        'packages/auth/src/app-session.ts':
          '0ee0f04564cf40810bff7641336d64a599e8cef16e4e90fbef22ef7a13efab5e',
        'packages/supabase/src/next/user.ts':
          '80a80a4982d3429ca71fa40fcd549f45d26ea691f14e8219ccdb206a2195d546',
        'packages/utils/src/ai-consent-session.ts':
          'e630236216550dec343f23d46b67bf333f59447a73c37d4e6d35f3a78cc07041',
        'packages/utils/src/ai-data-consent-store.ts':
          '3e4763acc16a497514ec17c9e024bcad17ee93b3bbe2bc3690df876ccb6dd5d1',
        'packages/utils/src/email/staff-session.ts':
          '0b2f1e1112abc49f6196c74ef996343e55f4139ae08e090727aa9b497c54bccb',
      },
    },
  'apps/rewise/src/app/api/ai/chat/google/route.ts': {
    ...endedReview,
    digest: 'c882140c2a2095763d09b52450b7c9299ab044066490da46e8cbdd0469f61f90',
    scope:
      'POST accepts a Rewise app session, or falls back to a Supabase cookie or access bearer or a valid x-tuturuuu-ai-temp-auth token. It requires a workspace MEMBER, AI data consent when applicable, and caller-owned persisted chats. Personal or alternate billing is checked against the caller’s permitted credit workspace.',
    imports: {
      ...appTokenImports,
      ...commonImports,
      'apps/rewise/src/app/api/ai/chat/google/route-auth.ts':
        'fcf4eeee38953ac3e43b7177aa6aca4e111bb6ee576c29154a209a1c4b611ee6',
      'packages/ai/src/chat/ai-data-consent.ts':
        '5ea609e4540cc1882decd062bac126d8f997eebe2aea69b72196193a01cd09f7',
      'packages/ai/src/chat/google/route-auth.ts':
        '66fc03a31a78b5c220298fe154bd64509f6a05db48287032d18c48a0c62eabe8',
      'packages/ai/src/chat/google/route-mira-runtime.ts':
        '7d8f85b86b65ec580d6c4dd2e6f62f3cadcce7dcd31d7debe0c6bc0bd36496da',
      'packages/ai/src/chat/google/route.ts':
        'e1532df178b5d53220ded58f0b24a00a1ab63041ad5957dac5dd03e2d8416366',
      'packages/auth/src/app-coordination.ts':
        '599cdcd17ab8e27fae3809f18ca404564f2ca2bbf79495e0fe55b1e23d083cad',
      'packages/auth/src/app-session-core.ts':
        'f6c76761a83dbdea2a6d06984152e1e5df40bd9f4556fdf27b87fb34b69417c8',
      'packages/auth/src/app-session-policy.ts':
        '87f3339229c899ca5be1fd585d09dd1242df1a2c4fbcc513b611622b896f230b',
      'packages/auth/src/app-session-user.ts':
        '14755299e45a5620cbce3fd1eaef6c011ddfa0bbcd8ef5500e8e9cb293351992',
      'packages/auth/src/app-session.ts':
        '0f74ac429a24eb5131959ffdf889675662c63a272a907790975fe40bfdb7a07d',
      'packages/supabase/src/next/user.ts':
        '80a80a4982d3429ca71fa40fcd549f45d26ea691f14e8219ccdb206a2195d546',
      'packages/utils/src/ai-consent-session.ts':
        'e630236216550dec343f23d46b67bf333f59447a73c37d4e6d35f3a78cc07041',
      'packages/utils/src/ai-data-consent-store.ts':
        '3e4763acc16a497514ec17c9e024bcad17ee93b3bbe2bc3690df876ccb6dd5d1',
      'packages/utils/src/ai-temp-auth-constants.ts':
        '9d4a0a02d3caf079239a5299b256ed59a92ed0c510c045540e00b561cac94fe9',
      'packages/utils/src/ai-temp-auth.ts':
        'f6d4fae1d02294dc920aa85622fc1dc8948a71e39f7eda62ebe29a3a7bea3978',
      'packages/utils/src/email/staff-session.ts':
        '0b2f1e1112abc49f6196c74ef996343e55f4139ae08e090727aa9b497c54bccb',
      'packages/utils/src/required-mfa-app-session.ts':
        'de5b53167454d8069ebbe8636d06dcb07b3d9034e4d023db87d7dc8a31ebccb2',
    },
  },
  'apps/web/src/app/api/ai/chatgpt/route.ts': {
    ...endedReview,
    digest: '2450db36891edb951c1fb11c751c18798b77867a578d64e368c176a5a3d4ad15',
    scope:
      'POST returns 404 unless chatGPTEnabled() verifies TUTURUUU_DEPLOYMENT_MODE=self-hosted and OPENAI_CHATGPT_ENABLED=true. It requires a Supabase cookie or access bearer. The caller’s registration must authorize direct ChatGPT token use and may refresh before the workspace guard. Chat requires a supplied workspace with MEMBER access, and persisted chats are caller-owned. The OpenAI subscription path does not run the shared Gemini AI data consent check.',
    evidence:
      'GH-1159 tracks the missing subscription-path AI data consent check.',
    imports: {
      'apps/web/src/lib/chatgpt/oauth.ts':
        'b62442eb04512f179f9d354746f643f8c2938fb0ea677680fbde1c7f0a105f20',
      'apps/web/src/lib/chatgpt/storage-fs.ts':
        '56da1d534362bb1432e669c6db25d7186c099d75b4a3a18330ddc7496627a23a',
      'apps/web/src/lib/chatgpt/storage-r2.ts':
        '2aa99a21f72f526a9ec2f7221c0a32240256b8fbfcdecddd4ec40d3796331b32',
      'apps/web/src/lib/chatgpt/storage-schema.ts':
        '23344e647f3b1d8737454ad544de25ec393f82ffd40e56ca3fdcc1592639ad0f',
      'apps/web/src/lib/chatgpt/storage.ts':
        '4e39111d04e8dc222d62c959c3c4f78d9adc2fafd60e5661e0a3458ac969b3bd',
      ...commonImports,
      'apps/web/src/lib/chatgpt/provider.ts':
        '3c0e831014378ee9d359f71c8a69e13ca1e997b0047862425b14b9afdb4ede0d',
      'packages/ai/src/chat/google/route-auth.ts':
        '66fc03a31a78b5c220298fe154bd64509f6a05db48287032d18c48a0c62eabe8',
      'packages/ai/src/chat/google/route-mira-runtime.ts':
        '7d8f85b86b65ec580d6c4dd2e6f62f3cadcce7dcd31d7debe0c6bc0bd36496da',
      'packages/ai/src/chat/google/route.ts':
        'e1532df178b5d53220ded58f0b24a00a1ab63041ad5957dac5dd03e2d8416366',
    },
  },
  'apps/web/src/app/api/v1/infrastructure/ai/provider-credentials/[id]/[action]/route.ts':
    {
      ...review,
      digest:
        '0b0f413df199b212af7824c4a1c85535641e6bf6da9b8cb994df5a3f1fe43c7e',
      scope:
        'Supported operations return 404 unless ADMIN_AI_PROVIDERS_ENABLED=true. GET events requires verified unbanned staff via Supabase cookie or access bearer, or an Infrastructure app session, with root MEMBER, view_infrastructure and current MFA when required. POST for each supported credential action requires verified unbanned staff via Supabase cookie or access bearer or an Infrastructure app session, root MEMBER, manage_workspace_secrets, CSRF validation and fresh current-factor MFA. Other actions return an empty 404.',
      imports: {
        ...appTokenImports,
        ...commonImports,
        'apps/web/src/app/api/v1/infrastructure/ai/provider-credentials/access.ts':
          'a414caad64bed9437b0994267ccabf1bb9d5f9e1b50b9db673ab3ea1c5db3c43',
        'apps/web/src/app/api/v1/infrastructure/ai/provider-credentials/handler.ts':
          'be1134507e8a2d35a3c21f9eb60056dbbb1d9bdcbead432b528ecf5ee373d757',
        'apps/web/src/lib/auth/mfa-proof-age.ts':
          '2bf22a3c9860603ba7cdc9bcd930325e704ecf0cb86147dbbcda2605033ec96b',
        'packages/auth/src/app-coordination.ts':
          '599cdcd17ab8e27fae3809f18ca404564f2ca2bbf79495e0fe55b1e23d083cad',
        'packages/auth/src/app-session-core.ts':
          '8b25ae975ac1c98c8240aaebcfc32cf9be426cd34c8f704e1dfcee21ff8a6877',
        'packages/auth/src/app-session-policy.ts':
          '87f3339229c899ca5be1fd585d09dd1242df1a2c4fbcc513b611622b896f230b',
        'packages/auth/src/app-session-user.ts':
          '14755299e45a5620cbce3fd1eaef6c011ddfa0bbcd8ef5500e8e9cb293351992',
        'packages/auth/src/app-session.ts':
          '0ee0f04564cf40810bff7641336d64a599e8cef16e4e90fbef22ef7a13efab5e',
        'packages/auth/src/csrf.ts':
          '2f3ffc23b6e537e9b90010150a7c68fcdb54f29c25db0b215e5ddd9bb00c9cd3',
        'packages/satellite/src/workspace-access.ts':
          'a76d7c98027944fb7776600b607551c79f9cbaf2512c57ed61ffff7f4788449f',
        'packages/supabase/src/next/user.ts':
          '80a80a4982d3429ca71fa40fcd549f45d26ea691f14e8219ccdb206a2195d546',
        'packages/utils/src/email/staff-session.ts':
          '0b2f1e1112abc49f6196c74ef996343e55f4139ae08e090727aa9b497c54bccb',
        'packages/utils/src/required-mfa-lineage.ts':
          '2ef9181357db3da3076c22e8e7abdbbef5dd95acc64ddf5fbf118758635e6b18',
        'packages/utils/src/required-mfa-policy.ts':
          '93c91e5e5a3e808db9e28df33659c74cfefa8ef6a34c87159402acf14dbe9a12',
      },
    },
  'apps/web/src/app/api/v1/infrastructure/ai/provider-credentials/[id]/route.ts':
    {
      ...review,
      digest:
        '7f84279dff66682c635278a22dd6080d48f8f85f244902ed83857cc8c04d8343',
      scope:
        'Supported operations return 404 unless ADMIN_AI_PROVIDERS_ENABLED=true. PATCH requires verified unbanned staff via Supabase cookie or access bearer or an Infrastructure app session, root MEMBER, manage_workspace_secrets, CSRF validation and fresh current-factor MFA.',
      imports: {
        ...appTokenImports,
        ...commonImports,
        'apps/web/src/app/api/v1/infrastructure/ai/provider-credentials/access.ts':
          'a414caad64bed9437b0994267ccabf1bb9d5f9e1b50b9db673ab3ea1c5db3c43',
        'apps/web/src/app/api/v1/infrastructure/ai/provider-credentials/handler.ts':
          'be1134507e8a2d35a3c21f9eb60056dbbb1d9bdcbead432b528ecf5ee373d757',
        'apps/web/src/lib/auth/mfa-proof-age.ts':
          '2bf22a3c9860603ba7cdc9bcd930325e704ecf0cb86147dbbcda2605033ec96b',
        'packages/auth/src/app-coordination.ts':
          '599cdcd17ab8e27fae3809f18ca404564f2ca2bbf79495e0fe55b1e23d083cad',
        'packages/auth/src/app-session-core.ts':
          '8b25ae975ac1c98c8240aaebcfc32cf9be426cd34c8f704e1dfcee21ff8a6877',
        'packages/auth/src/app-session-policy.ts':
          '87f3339229c899ca5be1fd585d09dd1242df1a2c4fbcc513b611622b896f230b',
        'packages/auth/src/app-session-user.ts':
          '14755299e45a5620cbce3fd1eaef6c011ddfa0bbcd8ef5500e8e9cb293351992',
        'packages/auth/src/app-session.ts':
          '0ee0f04564cf40810bff7641336d64a599e8cef16e4e90fbef22ef7a13efab5e',
        'packages/auth/src/csrf.ts':
          '2f3ffc23b6e537e9b90010150a7c68fcdb54f29c25db0b215e5ddd9bb00c9cd3',
        'packages/satellite/src/workspace-access.ts':
          'a76d7c98027944fb7776600b607551c79f9cbaf2512c57ed61ffff7f4788449f',
        'packages/supabase/src/next/user.ts':
          '80a80a4982d3429ca71fa40fcd549f45d26ea691f14e8219ccdb206a2195d546',
        'packages/utils/src/email/staff-session.ts':
          '0b2f1e1112abc49f6196c74ef996343e55f4139ae08e090727aa9b497c54bccb',
        'packages/utils/src/required-mfa-lineage.ts':
          '2ef9181357db3da3076c22e8e7abdbbef5dd95acc64ddf5fbf118758635e6b18',
        'packages/utils/src/required-mfa-policy.ts':
          '93c91e5e5a3e808db9e28df33659c74cfefa8ef6a34c87159402acf14dbe9a12',
      },
    },
  'apps/web/src/app/api/v1/infrastructure/ai/provider-credentials/route.ts': {
    ...review,
    digest: 'e9651c4e4d72ca87b26ac7125580c4bed0feb9b94c0e1b00664fb9bfeebb2d30',
    scope:
      'Supported operations return 404 unless ADMIN_AI_PROVIDERS_ENABLED=true. GET list requires verified unbanned staff via Supabase cookie or access bearer, or an Infrastructure app session, with root MEMBER, view_infrastructure and current MFA when required. POST creation requires verified unbanned staff via Supabase cookie or access bearer or an Infrastructure app session, root MEMBER, manage_workspace_secrets, CSRF validation and fresh current-factor MFA.',
    imports: {
      ...appTokenImports,
      ...commonImports,
      'apps/web/src/app/api/v1/infrastructure/ai/provider-credentials/access.ts':
        'a414caad64bed9437b0994267ccabf1bb9d5f9e1b50b9db673ab3ea1c5db3c43',
      'apps/web/src/app/api/v1/infrastructure/ai/provider-credentials/handler.ts':
        'be1134507e8a2d35a3c21f9eb60056dbbb1d9bdcbead432b528ecf5ee373d757',
      'apps/web/src/lib/auth/mfa-proof-age.ts':
        '2bf22a3c9860603ba7cdc9bcd930325e704ecf0cb86147dbbcda2605033ec96b',
      'packages/auth/src/app-coordination.ts':
        '599cdcd17ab8e27fae3809f18ca404564f2ca2bbf79495e0fe55b1e23d083cad',
      'packages/auth/src/app-session-core.ts':
        '8b25ae975ac1c98c8240aaebcfc32cf9be426cd34c8f704e1dfcee21ff8a6877',
      'packages/auth/src/app-session-policy.ts':
        '87f3339229c899ca5be1fd585d09dd1242df1a2c4fbcc513b611622b896f230b',
      'packages/auth/src/app-session-user.ts':
        '14755299e45a5620cbce3fd1eaef6c011ddfa0bbcd8ef5500e8e9cb293351992',
      'packages/auth/src/app-session.ts':
        '0ee0f04564cf40810bff7641336d64a599e8cef16e4e90fbef22ef7a13efab5e',
      'packages/auth/src/csrf.ts':
        '2f3ffc23b6e537e9b90010150a7c68fcdb54f29c25db0b215e5ddd9bb00c9cd3',
      'packages/satellite/src/workspace-access.ts':
        'a76d7c98027944fb7776600b607551c79f9cbaf2512c57ed61ffff7f4788449f',
      'packages/supabase/src/next/user.ts':
        '80a80a4982d3429ca71fa40fcd549f45d26ea691f14e8219ccdb206a2195d546',
      'packages/utils/src/email/staff-session.ts':
        '0b2f1e1112abc49f6196c74ef996343e55f4139ae08e090727aa9b497c54bccb',
      'packages/utils/src/required-mfa-lineage.ts':
        '2ef9181357db3da3076c22e8e7abdbbef5dd95acc64ddf5fbf118758635e6b18',
      'packages/utils/src/required-mfa-policy.ts':
        '93c91e5e5a3e808db9e28df33659c74cfefa8ef6a34c87159402acf14dbe9a12',
    },
  },
  'apps/web/src/app/api/v1/workspaces/[wsId]/ai/memory/items/route.ts': {
    ...review,
    digest: 'cac63016884adf44d4d0df3d216f66a301a2b74b2acc9dd118c4e50bc9d6b47e',
    scope:
      'GET, HEAD and POST require a Supabase cookie or access bearer and MEMBER access to the workspace. List, search and creation use the caller’s workspace memory scope. GET search and POST enforce applicable AI data consent before embedding. HEAD calls GET and inherits its search gate.',
    imports: {
      ...appTokenImports,
      ...commonImports,
      'packages/ai/src/chat/ai-data-consent.ts':
        '5ea609e4540cc1882decd062bac126d8f997eebe2aea69b72196193a01cd09f7',
      'packages/ai/src/memory/index.ts':
        'b274739f10c91fed6ad42a2f033131d6aa0f50d8d537a15f3e1de6b6f32141f8',
      'packages/ai/src/memory/operations.ts':
        'c17288245e433a292eab3fa0c5cbf866a108c8eadc2591801e990a444ad8938c',
      'packages/ai/src/memory/scope.ts':
        'f3b8a61ff8322c9ab9ad2c2a3779634fe21406bb9554a965c4160972f7e3bf4d',
      'packages/utils/src/ai-consent-session.ts':
        'e630236216550dec343f23d46b67bf333f59447a73c37d4e6d35f3a78cc07041',
      'packages/utils/src/ai-data-consent-store.ts':
        '3e4763acc16a497514ec17c9e024bcad17ee93b3bbe2bc3690df876ccb6dd5d1',
    },
  },
  'apps/web/src/legacy-api-routes/ai/chat/google/route.ts': {
    ...endedReview,
    digest: '6652e4016d1d1941b9f939e47451a2723e11bb836fc9a1dd1479a8b6c77baa16',
    scope:
      'POST requires a Supabase cookie or access bearer or valid x-tuturuuu-ai-temp-auth token and enforces applicable AI consent. Supplied workspaces must pass MEMBER checks, personal or separate billing is authorized for the caller, persisted chats are owner-scoped, and Mira tools check their workspace and permissions. The deployment’s legacy provider policy gates use of the configured provider.',
    imports: {
      'packages/ai/src/routing/legacy-provider-policy.ts':
        '3c3f7e23b3f2d4daa404fc70d5b109846a04f35ca3b1049e1881e31dcbf766c5',
      ...appTokenImports,
      ...commonImports,
      'apps/web/src/lib/web-identity-abuse-guard.ts':
        'fce21749d020caec8f87c4694de42283f650d34484d2f48ed3491828b87d94f9',
      'packages/ai/src/chat/ai-data-consent.ts':
        '5ea609e4540cc1882decd062bac126d8f997eebe2aea69b72196193a01cd09f7',
      'packages/ai/src/chat/google/route-auth.ts':
        '66fc03a31a78b5c220298fe154bd64509f6a05db48287032d18c48a0c62eabe8',
      'packages/ai/src/chat/google/route-mira-runtime.ts':
        '7d8f85b86b65ec580d6c4dd2e6f62f3cadcce7dcd31d7debe0c6bc0bd36496da',
      'packages/ai/src/chat/google/route.ts':
        'e1532df178b5d53220ded58f0b24a00a1ab63041ad5957dac5dd03e2d8416366',
      'packages/supabase/src/next/user.ts':
        '80a80a4982d3429ca71fa40fcd549f45d26ea691f14e8219ccdb206a2195d546',
      'packages/utils/src/ai-consent-session.ts':
        'e630236216550dec343f23d46b67bf333f59447a73c37d4e6d35f3a78cc07041',
      'packages/utils/src/ai-data-consent-store.ts':
        '3e4763acc16a497514ec17c9e024bcad17ee93b3bbe2bc3690df876ccb6dd5d1',
      'packages/utils/src/ai-temp-auth-constants.ts':
        '9d4a0a02d3caf079239a5299b256ed59a92ed0c510c045540e00b561cac94fe9',
      'packages/utils/src/ai-temp-auth.ts':
        'f6d4fae1d02294dc920aa85622fc1dc8948a71e39f7eda62ebe29a3a7bea3978',
      'packages/utils/src/email/staff-session.ts':
        '0b2f1e1112abc49f6196c74ef996343e55f4139ae08e090727aa9b497c54bccb',
      'packages/utils/src/required-mfa-app-session.ts':
        'de5b53167454d8069ebbe8636d06dcb07b3d9034e4d023db87d7dc8a31ebccb2',
    },
  },
  'apps/web/src/legacy-api-routes/ai/chat/google/summary/route.ts': {
    ...review,
    digest: '810dc78fe6c34fe30db1b636440dd5c7d783a26af2c13a761e3b1f3fb03de317',
    scope:
      'PATCH requires a Supabase cookie or access bearer or valid x-tuturuuu-ai-temp-auth token and the applicable AI consent policy. A supplied workspace requires MEMBER access; otherwise memory uses the caller’s resolved workspace. Reads and writes are scoped to the caller’s chat. The deployment’s legacy provider policy gates use of the configured provider.',
    imports: {
      'packages/ai/src/routing/legacy-provider-policy.ts':
        '3c3f7e23b3f2d4daa404fc70d5b109846a04f35ca3b1049e1881e31dcbf766c5',
      ...appTokenImports,
      ...commonImports,
      'apps/web/src/lib/web-identity-abuse-guard.ts':
        'fce21749d020caec8f87c4694de42283f650d34484d2f48ed3491828b87d94f9',
      'packages/ai/src/chat/ai-data-consent.ts':
        '5ea609e4540cc1882decd062bac126d8f997eebe2aea69b72196193a01cd09f7',
      'packages/ai/src/chat/google/route-auth.ts':
        '66fc03a31a78b5c220298fe154bd64509f6a05db48287032d18c48a0c62eabe8',
      'packages/ai/src/chat/google/summary/route.ts':
        '466f60ad665b3f4ba43bdc4f573be90efdec70f3759a742df23198622996665a',
      'packages/ai/src/memory/index.ts':
        'b274739f10c91fed6ad42a2f033131d6aa0f50d8d537a15f3e1de6b6f32141f8',
      'packages/ai/src/memory/workspace.ts':
        '7e157d081089655e5884f44ae10ac240df9bb7aa6cc907d1ccdadd0430d52a05',
      'packages/utils/src/ai-consent-session.ts':
        'e630236216550dec343f23d46b67bf333f59447a73c37d4e6d35f3a78cc07041',
      'packages/utils/src/ai-data-consent-store.ts':
        '3e4763acc16a497514ec17c9e024bcad17ee93b3bbe2bc3690df876ccb6dd5d1',
      'packages/utils/src/ai-temp-auth-constants.ts':
        '9d4a0a02d3caf079239a5299b256ed59a92ed0c510c045540e00b561cac94fe9',
      'packages/utils/src/ai-temp-auth.ts':
        'f6d4fae1d02294dc920aa85622fc1dc8948a71e39f7eda62ebe29a3a7bea3978',
      'packages/utils/src/required-mfa-app-session.ts':
        'de5b53167454d8069ebbe8636d06dcb07b3d9034e4d023db87d7dc8a31ebccb2',
    },
  },
  'apps/web/src/legacy-api-routes/ai/chat/route.ts': {
    ...endedReview,
    digest: 'a47d8ff8a59e3d8b4509032dafeda47a34dc3b632134848f3bd483a7a98d9f70',
    scope:
      'POST requires a Supabase cookie or access bearer or valid x-tuturuuu-ai-temp-auth token and enforces applicable AI consent. Supplied workspaces must pass MEMBER checks, personal or separate billing is authorized for the caller, persisted chats are owner-scoped, and Mira tools check their workspace and permissions. The deployment’s legacy provider policy gates use of the configured provider.',
    imports: {
      'packages/ai/src/routing/legacy-provider-policy.ts':
        '3c3f7e23b3f2d4daa404fc70d5b109846a04f35ca3b1049e1881e31dcbf766c5',
      ...appTokenImports,
      ...commonImports,
      'apps/web/src/lib/web-identity-abuse-guard.ts':
        'fce21749d020caec8f87c4694de42283f650d34484d2f48ed3491828b87d94f9',
      'packages/ai/src/chat/ai-data-consent.ts':
        '5ea609e4540cc1882decd062bac126d8f997eebe2aea69b72196193a01cd09f7',
      'packages/ai/src/chat/google/route-auth.ts':
        '66fc03a31a78b5c220298fe154bd64509f6a05db48287032d18c48a0c62eabe8',
      'packages/ai/src/chat/google/route-mira-runtime.ts':
        '7d8f85b86b65ec580d6c4dd2e6f62f3cadcce7dcd31d7debe0c6bc0bd36496da',
      'packages/ai/src/chat/google/route.ts':
        'e1532df178b5d53220ded58f0b24a00a1ab63041ad5957dac5dd03e2d8416366',
      'packages/supabase/src/next/user.ts':
        '80a80a4982d3429ca71fa40fcd549f45d26ea691f14e8219ccdb206a2195d546',
      'packages/utils/src/ai-consent-session.ts':
        'e630236216550dec343f23d46b67bf333f59447a73c37d4e6d35f3a78cc07041',
      'packages/utils/src/ai-data-consent-store.ts':
        '3e4763acc16a497514ec17c9e024bcad17ee93b3bbe2bc3690df876ccb6dd5d1',
      'packages/utils/src/ai-temp-auth-constants.ts':
        '9d4a0a02d3caf079239a5299b256ed59a92ed0c510c045540e00b561cac94fe9',
      'packages/utils/src/ai-temp-auth.ts':
        'f6d4fae1d02294dc920aa85622fc1dc8948a71e39f7eda62ebe29a3a7bea3978',
      'packages/utils/src/email/staff-session.ts':
        '0b2f1e1112abc49f6196c74ef996343e55f4139ae08e090727aa9b497c54bccb',
      'packages/utils/src/required-mfa-app-session.ts':
        'de5b53167454d8069ebbe8636d06dcb07b3d9034e4d023db87d7dc8a31ebccb2',
    },
  },
  'apps/web/src/legacy-api-routes/ai/chat/summary/route.ts': {
    ...review,
    digest: '79cd7f638a1cc179f7b6beb2afe18eb09490512943fc6474f2cfdac887824228',
    scope:
      'PATCH requires a Supabase cookie or access bearer or valid x-tuturuuu-ai-temp-auth token and the applicable AI consent policy. A supplied workspace requires MEMBER access; otherwise memory uses the caller’s resolved workspace. Reads and writes are scoped to the caller’s chat. The deployment’s legacy provider policy gates use of the configured provider.',
    imports: {
      'packages/ai/src/routing/legacy-provider-policy.ts':
        '3c3f7e23b3f2d4daa404fc70d5b109846a04f35ca3b1049e1881e31dcbf766c5',
      ...appTokenImports,
      ...commonImports,
      'apps/web/src/lib/web-identity-abuse-guard.ts':
        'fce21749d020caec8f87c4694de42283f650d34484d2f48ed3491828b87d94f9',
      'packages/ai/src/chat/ai-data-consent.ts':
        '5ea609e4540cc1882decd062bac126d8f997eebe2aea69b72196193a01cd09f7',
      'packages/ai/src/chat/google/route-auth.ts':
        '66fc03a31a78b5c220298fe154bd64509f6a05db48287032d18c48a0c62eabe8',
      'packages/ai/src/chat/google/summary/route.ts':
        '466f60ad665b3f4ba43bdc4f573be90efdec70f3759a742df23198622996665a',
      'packages/ai/src/memory/index.ts':
        'b274739f10c91fed6ad42a2f033131d6aa0f50d8d537a15f3e1de6b6f32141f8',
      'packages/ai/src/memory/workspace.ts':
        '7e157d081089655e5884f44ae10ac240df9bb7aa6cc907d1ccdadd0430d52a05',
      'packages/utils/src/ai-consent-session.ts':
        'e630236216550dec343f23d46b67bf333f59447a73c37d4e6d35f3a78cc07041',
      'packages/utils/src/ai-data-consent-store.ts':
        '3e4763acc16a497514ec17c9e024bcad17ee93b3bbe2bc3690df876ccb6dd5d1',
      'packages/utils/src/ai-temp-auth-constants.ts':
        '9d4a0a02d3caf079239a5299b256ed59a92ed0c510c045540e00b561cac94fe9',
      'packages/utils/src/ai-temp-auth.ts':
        'f6d4fae1d02294dc920aa85622fc1dc8948a71e39f7eda62ebe29a3a7bea3978',
      'packages/utils/src/required-mfa-app-session.ts':
        'de5b53167454d8069ebbe8636d06dcb07b3d9034e4d023db87d7dc8a31ebccb2',
    },
  },
  'apps/web/src/legacy-api-routes/ai/temp-auth/token/route.ts': {
    ...review,
    digest: '5e7d3e859fb9e7db3e269bde20cc4f0e792bb8fd21a79a4997209185cd66f570',
    scope:
      'POST requires a Supabase cookie or access bearer and the caller’s AI data consent policy. A supplied workspace requires membership. Personal credit is tied to the caller’s personal workspace; other selected credit must match the checked workspace or pass its own membership check. The temporary credential is minted for that caller.',
    imports: {
      ...appTokenImports,
      ...commonImports,
      'apps/web/src/lib/workspace-helper.ts':
        'e525f2ed97ed4fb2fc5f990f783ad50d1b3218633c79d6e927ab2d2fa55cba3f',
      'packages/ai/src/chat/ai-data-consent.ts':
        '5ea609e4540cc1882decd062bac126d8f997eebe2aea69b72196193a01cd09f7',
      'packages/utils/src/ai-consent-session.ts':
        'e630236216550dec343f23d46b67bf333f59447a73c37d4e6d35f3a78cc07041',
      'packages/utils/src/ai-data-consent-store.ts':
        '3e4763acc16a497514ec17c9e024bcad17ee93b3bbe2bc3690df876ccb6dd5d1',
      'packages/utils/src/ai-temp-auth-constants.ts':
        '9d4a0a02d3caf079239a5299b256ed59a92ed0c510c045540e00b561cac94fe9',
      'packages/utils/src/ai-temp-auth.ts':
        'f6d4fae1d02294dc920aa85622fc1dc8948a71e39f7eda62ebe29a3a7bea3978',
      'packages/utils/src/required-mfa-app-session.ts':
        'de5b53167454d8069ebbe8636d06dcb07b3d9034e4d023db87d7dc8a31ebccb2',
    },
  },
};
