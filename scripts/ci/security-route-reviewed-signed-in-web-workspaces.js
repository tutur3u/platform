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

const webSessionImports = {
  'apps/web/src/lib/server-timing.ts':
    '11d4ab701d3b6418c8a88acf663ca2a6c76cd0fe9fef0b1478ae1fd8c18706b0',
};

const commonImports = {
  ...supabaseCookieImports,
  ...workspaceRoleImports,
  ...appTokenImports,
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
  'apps/web/src/app/api/v1/workspaces/[wsId]/mind/boards/[boardId]/graph/route.ts':
    {
      ...review,
      digest:
        'b351003695068ea15c8799d5c056156d0afa4cbc740d38213b7e8a04832fc1c1',
      scope:
        'GET reads and PUT saves only that workspace’s board graph. Each requires a Supabase cookie or access bearer or an audience-checked Mind app session and MEMBER access to the normalized workspace. The wrapper refuses detected account suspensions for either credential path and continues if the suspension check fails to load or throws.',
      imports: {
        'packages/utils/src/abuse-protection/user-suspension.ts':
          '08fb478711d624a25436f15253edc510d4b58d84f63a37111f3ec7bfc1c67364',
        ...webSessionImports,
        ...commonImports,
        'apps/web/src/app/api/v1/workspaces/[wsId]/mind/shared.ts':
          '31518ed710488845ef43ea648314e9da0d55b07ea50646e5f25f0ebecabadc6c',
        'apps/web/src/lib/api-auth-app-session.ts':
          'cb93a3d0d761ec11be6dc6a42de3154d313c4edf1dbc2156c99b0c2690b8c073',
        'apps/web/src/lib/api-auth-audiences.ts':
          'f8c18aa020a27bb4d3b9d53c943d97cc78af36f3ed383a9673ffda3d2661c7af',
        'apps/web/src/lib/api-auth.ts':
          'c5a1bd74e5c0282a5b084e68eb004ac44ec6bd1f6375383400ddfad6815b1c5f',
        'apps/web/src/lib/app-coordination/external-app-bearer.ts':
          'b8cdfc774f68d3881e5ff5ace2a184947baddb7e9e954dbf97071adc1eaa161f',
        'apps/web/src/lib/app-coordination/external-app-workspace.ts':
          'cf462c84dbb7b9cd567e09f09936cf9b795762564f9822474320d835148712dc',
        'apps/web/src/lib/app-coordination/reserved-app-names.ts':
          '695ae93fe6afc4467b1948f12c1f51ad454b2d4f690feb243f8ddf9d95da40a1',
        'packages/mind-core/src/access-core.ts':
          '016a382b6b0d7d00930a35ae0ccd27afe9379098b357d0239222ad6792f0224d',
        'packages/mind-core/src/access.ts':
          '114e02e69d8db4c4b5ad1f4f93dc5dbf1e289064dcd72e39cb08a9d8413f5762',
        'packages/mind-core/src/index.ts':
          '3fbb5694243d4c520b6a804d1ba85797cc0b5dd2f194c9bf94d4d6ee44c56f1b',
        'packages/mind-core/src/repository-graph.ts':
          'e8508bf722efc207f58e2952dde19e57516ad4ef7a7fa13a3f314074b4efdef5',
        'packages/mind-core/src/repository-snapshot.ts':
          '9643255cd04e7b8215474396c660493feb012cd081e41cf58282eb4b67f59de6',
      },
    },
  'apps/web/src/app/api/v1/workspaces/[wsId]/mind/boards/[boardId]/patches/route.ts':
    {
      ...review,
      digest:
        'bc47f878e9adc5c60b0346fe91a7de1aaa0bbcbbfbb828ce7396b14bc6295f51',
      scope:
        'GET requires a Supabase cookie or access bearer or an audience-checked Mind app session and MEMBER access to the normalized workspace. It lists patches only for the board in that workspace. The wrapper refuses detected account suspensions for either credential path and continues if the suspension check fails to load or throws.',
      imports: {
        'packages/utils/src/abuse-protection/user-suspension.ts':
          '08fb478711d624a25436f15253edc510d4b58d84f63a37111f3ec7bfc1c67364',
        ...webSessionImports,
        ...commonImports,
        'apps/web/src/app/api/v1/workspaces/[wsId]/mind/shared.ts':
          '31518ed710488845ef43ea648314e9da0d55b07ea50646e5f25f0ebecabadc6c',
        'apps/web/src/lib/api-auth-app-session.ts':
          'cb93a3d0d761ec11be6dc6a42de3154d313c4edf1dbc2156c99b0c2690b8c073',
        'apps/web/src/lib/api-auth-audiences.ts':
          'f8c18aa020a27bb4d3b9d53c943d97cc78af36f3ed383a9673ffda3d2661c7af',
        'apps/web/src/lib/api-auth.ts':
          'c5a1bd74e5c0282a5b084e68eb004ac44ec6bd1f6375383400ddfad6815b1c5f',
        'apps/web/src/lib/app-coordination/external-app-bearer.ts':
          'b8cdfc774f68d3881e5ff5ace2a184947baddb7e9e954dbf97071adc1eaa161f',
        'apps/web/src/lib/app-coordination/external-app-workspace.ts':
          'cf462c84dbb7b9cd567e09f09936cf9b795762564f9822474320d835148712dc',
        'apps/web/src/lib/app-coordination/reserved-app-names.ts':
          '695ae93fe6afc4467b1948f12c1f51ad454b2d4f690feb243f8ddf9d95da40a1',
        'packages/mind-core/src/access-core.ts':
          '016a382b6b0d7d00930a35ae0ccd27afe9379098b357d0239222ad6792f0224d',
        'packages/mind-core/src/access.ts':
          '114e02e69d8db4c4b5ad1f4f93dc5dbf1e289064dcd72e39cb08a9d8413f5762',
        'packages/mind-core/src/index.ts':
          '3fbb5694243d4c520b6a804d1ba85797cc0b5dd2f194c9bf94d4d6ee44c56f1b',
        'packages/mind-core/src/repository-snapshot.ts':
          '9643255cd04e7b8215474396c660493feb012cd081e41cf58282eb4b67f59de6',
      },
    },
  'apps/web/src/app/api/v1/workspaces/[wsId]/mind/boards/[boardId]/route.ts': {
    ...review,
    digest: '0a6cc3fd8d8424ad9fbf00c13025fdd698d7fa56d7f630dd0d1e6b9f10671100',
    scope:
      'GET reads, PATCH updates, and DELETE archives only the named board in the authorized workspace. Each requires a Supabase cookie or access bearer or an audience-checked Mind app session and MEMBER access to the normalized workspace. The wrapper refuses detected account suspensions for either credential path and continues if the suspension check fails to load or throws.',
    imports: {
      'packages/utils/src/abuse-protection/user-suspension.ts':
        '08fb478711d624a25436f15253edc510d4b58d84f63a37111f3ec7bfc1c67364',
      ...webSessionImports,
      ...commonImports,
      'apps/web/src/app/api/v1/workspaces/[wsId]/mind/shared.ts':
        '31518ed710488845ef43ea648314e9da0d55b07ea50646e5f25f0ebecabadc6c',
      'apps/web/src/lib/api-auth-app-session.ts':
        'cb93a3d0d761ec11be6dc6a42de3154d313c4edf1dbc2156c99b0c2690b8c073',
      'apps/web/src/lib/api-auth-audiences.ts':
        'f8c18aa020a27bb4d3b9d53c943d97cc78af36f3ed383a9673ffda3d2661c7af',
      'apps/web/src/lib/api-auth.ts':
        'c5a1bd74e5c0282a5b084e68eb004ac44ec6bd1f6375383400ddfad6815b1c5f',
      'apps/web/src/lib/app-coordination/external-app-bearer.ts':
        'b8cdfc774f68d3881e5ff5ace2a184947baddb7e9e954dbf97071adc1eaa161f',
      'apps/web/src/lib/app-coordination/external-app-workspace.ts':
        'cf462c84dbb7b9cd567e09f09936cf9b795762564f9822474320d835148712dc',
      'apps/web/src/lib/app-coordination/reserved-app-names.ts':
        '695ae93fe6afc4467b1948f12c1f51ad454b2d4f690feb243f8ddf9d95da40a1',
      'packages/mind-core/src/access-core.ts':
        '016a382b6b0d7d00930a35ae0ccd27afe9379098b357d0239222ad6792f0224d',
      'packages/mind-core/src/access.ts':
        '114e02e69d8db4c4b5ad1f4f93dc5dbf1e289064dcd72e39cb08a9d8413f5762',
      'packages/mind-core/src/index.ts':
        '3fbb5694243d4c520b6a804d1ba85797cc0b5dd2f194c9bf94d4d6ee44c56f1b',
      'packages/mind-core/src/repository-boards.ts':
        'ffd8b39690bb81907ddbc9b9515bccbaebfb12dd3d824471a2a6be40d267df79',
      'packages/mind-core/src/repository-snapshot.ts':
        '9643255cd04e7b8215474396c660493feb012cd081e41cf58282eb4b67f59de6',
    },
  },
  'apps/web/src/app/api/v1/workspaces/[wsId]/mind/boards/route.ts': {
    ...review,
    digest: '1660c088e02c577cc818847b72068e61813548b0d8b007a2848b4f36eaf27458',
    scope:
      'GET lists and POST creates boards in the authorized workspace. Each requires a Supabase cookie or access bearer or an audience-checked Mind app session and MEMBER access to the normalized workspace. The wrapper refuses detected account suspensions for either credential path and continues if the suspension check fails to load or throws.',
    imports: {
      'packages/utils/src/abuse-protection/user-suspension.ts':
        '08fb478711d624a25436f15253edc510d4b58d84f63a37111f3ec7bfc1c67364',
      ...webSessionImports,
      ...commonImports,
      'apps/web/src/app/api/v1/workspaces/[wsId]/mind/shared.ts':
        '31518ed710488845ef43ea648314e9da0d55b07ea50646e5f25f0ebecabadc6c',
      'apps/web/src/lib/api-auth-app-session.ts':
        'cb93a3d0d761ec11be6dc6a42de3154d313c4edf1dbc2156c99b0c2690b8c073',
      'apps/web/src/lib/api-auth-audiences.ts':
        'f8c18aa020a27bb4d3b9d53c943d97cc78af36f3ed383a9673ffda3d2661c7af',
      'apps/web/src/lib/api-auth.ts':
        'c5a1bd74e5c0282a5b084e68eb004ac44ec6bd1f6375383400ddfad6815b1c5f',
      'apps/web/src/lib/app-coordination/external-app-bearer.ts':
        'b8cdfc774f68d3881e5ff5ace2a184947baddb7e9e954dbf97071adc1eaa161f',
      'apps/web/src/lib/app-coordination/external-app-workspace.ts':
        'cf462c84dbb7b9cd567e09f09936cf9b795762564f9822474320d835148712dc',
      'apps/web/src/lib/app-coordination/reserved-app-names.ts':
        '695ae93fe6afc4467b1948f12c1f51ad454b2d4f690feb243f8ddf9d95da40a1',
      'packages/mind-core/src/access-core.ts':
        '016a382b6b0d7d00930a35ae0ccd27afe9379098b357d0239222ad6792f0224d',
      'packages/mind-core/src/access.ts':
        '114e02e69d8db4c4b5ad1f4f93dc5dbf1e289064dcd72e39cb08a9d8413f5762',
      'packages/mind-core/src/index.ts':
        '3fbb5694243d4c520b6a804d1ba85797cc0b5dd2f194c9bf94d4d6ee44c56f1b',
      'packages/mind-core/src/repository-boards.ts':
        'ffd8b39690bb81907ddbc9b9515bccbaebfb12dd3d824471a2a6be40d267df79',
    },
  },
  'apps/web/src/app/api/v1/workspaces/[wsId]/mind/search/route.ts': {
    ...review,
    digest: '9cbca5c33ddc43ff33ccdf1170be7f341c58ebc7ff7f08c6f56f31e8e5c758b2',
    scope:
      'GET requires a Supabase cookie or access bearer or an audience-checked Mind app session and MEMBER access to the normalized workspace. Node searches are scoped to that workspace and the requested board when supplied. The wrapper refuses detected account suspensions for either credential path and continues if the suspension check fails to load or throws.',
    imports: {
      'packages/utils/src/abuse-protection/user-suspension.ts':
        '08fb478711d624a25436f15253edc510d4b58d84f63a37111f3ec7bfc1c67364',
      ...webSessionImports,
      ...commonImports,
      'apps/web/src/app/api/v1/workspaces/[wsId]/mind/shared.ts':
        '31518ed710488845ef43ea648314e9da0d55b07ea50646e5f25f0ebecabadc6c',
      'apps/web/src/lib/api-auth-app-session.ts':
        'cb93a3d0d761ec11be6dc6a42de3154d313c4edf1dbc2156c99b0c2690b8c073',
      'apps/web/src/lib/api-auth-audiences.ts':
        'f8c18aa020a27bb4d3b9d53c943d97cc78af36f3ed383a9673ffda3d2661c7af',
      'apps/web/src/lib/api-auth.ts':
        'c5a1bd74e5c0282a5b084e68eb004ac44ec6bd1f6375383400ddfad6815b1c5f',
      'apps/web/src/lib/app-coordination/external-app-bearer.ts':
        'b8cdfc774f68d3881e5ff5ace2a184947baddb7e9e954dbf97071adc1eaa161f',
      'apps/web/src/lib/app-coordination/external-app-workspace.ts':
        'cf462c84dbb7b9cd567e09f09936cf9b795762564f9822474320d835148712dc',
      'apps/web/src/lib/app-coordination/reserved-app-names.ts':
        '695ae93fe6afc4467b1948f12c1f51ad454b2d4f690feb243f8ddf9d95da40a1',
      'packages/mind-core/src/access-core.ts':
        '016a382b6b0d7d00930a35ae0ccd27afe9379098b357d0239222ad6792f0224d',
      'packages/mind-core/src/access.ts':
        '114e02e69d8db4c4b5ad1f4f93dc5dbf1e289064dcd72e39cb08a9d8413f5762',
      'packages/mind-core/src/index.ts':
        '3fbb5694243d4c520b6a804d1ba85797cc0b5dd2f194c9bf94d4d6ee44c56f1b',
      'packages/mind-core/src/repository-snapshot.ts':
        '9643255cd04e7b8215474396c660493feb012cd081e41cf58282eb4b67f59de6',
    },
  },
  'apps/web/src/app/api/v1/workspaces/[wsId]/tutoring/learners/[userId]/preferences/route.ts':
    {
      ...review,
      digest:
        '8a990a1d62363d27762b79a30befc6ed82c260f9524b2fb4501ffc9e3c38eeab',
      scope:
        'GET and PUT require a Supabase cookie or access bearer or Contacts/Platform app session (including Platform-target CLI access) and tutoring enabled for the workspace. GET requires view_user_groups and reports edit capability separately. PUT requires update_user_groups_scores and a resolved actor. Both bind the learner to the authorized workspace.',
      imports: {
        'packages/auth/src/cli-session.ts':
          '11211ca637eca42648e490c02cdaa69f59a1b4bd43449bf76cd0674efe31c7d6',
        ...commonImports,
        'apps/web/src/lib/tutoring/learner-preferences.ts':
          'f40a8fa1130d20e0e52002e662f054761b53b59f2b874fedb2169a1e2cca4b56',
        'apps/web/src/lib/tutoring/module-gate.ts':
          '5a0b7f1ca8bf66276ceadaf32723f344b41fd23eedd3c12c2c91a93309b5e5e1',
        'apps/web/src/lib/tutoring/route-access.ts':
          'd831c14ff2abc72c13a7f1495c9c68eb365646e1530c423744d992c68c002321',
      },
    },
  'apps/web/src/app/api/v1/workspaces/[wsId]/tutoring/queue/route.ts': {
    ...review,
    digest: 'df00b16819eeac7d377abb1efced44d21553493289fb20e04e9b61cb1b8eec33',
    scope:
      'GET and HEAD (through GET) require a Supabase cookie or access bearer or Contacts/Platform app session (including Platform-target CLI access), tutoring enabled, and view_user_groups. Class post text additionally requires view_user_groups_posts. Queue rows are restricted to that workspace. An email address stands in for a missing name only with view_users_private_info or for the caller’s own person.',
    imports: {
      'packages/auth/src/cli-session.ts':
        '11211ca637eca42648e490c02cdaa69f59a1b4bd43449bf76cd0674efe31c7d6',
      ...commonImports,
      'apps/web/src/app/api/v1/workspaces/[wsId]/tutoring/queue/queue-lesson-content.ts':
        'd782dec21ddc13d73c177a387dd532471d31e17e7ac1d4413d97f22f2f4fd6c1',
      'apps/web/src/app/api/v1/workspaces/[wsId]/tutoring/queue/queue-membership.ts':
        '69bf00e92e23443271689db5f290e30c007a88cfe78cfabc002aa99478310612',
      'apps/web/src/legacy-api-routes/head.ts':
        'cbf3f0378c43ef99f2424ead1fbfc8e2babcb3c0765723679176e67ebf998e6e',
      'apps/web/src/lib/tutoring/module-gate.ts':
        '5a0b7f1ca8bf66276ceadaf32723f344b41fd23eedd3c12c2c91a93309b5e5e1',
      'apps/web/src/lib/tutoring/read-scope.ts':
        '77320f11fd50dc71ca4c66255f9ce8001f27c15919829e35162d973f15677f36',
      'apps/web/src/lib/tutoring/route-access.ts':
        'd831c14ff2abc72c13a7f1495c9c68eb365646e1530c423744d992c68c002321',
    },
  },
  'apps/web/src/app/api/v1/workspaces/[wsId]/tutoring/sessions/[id]/message-preview/route.ts':
    {
      ...review,
      digest:
        '2727b3c5a15201f19e1c5f9319da3499fd968d37ef0222b70a6ee4f08199df69',
      scope:
        'POST requires a Supabase cookie or access bearer or Contacts/Platform app session (including Platform-target CLI access), tutoring enabled, and update_user_groups_scores. The workspace session must be in the actor’s teaching scope or the actor must have view_payroll. The operation persists parent_message_preview on that session using the same workspace and teacher filters as the read, then returns the preview. Names in the preview never use an email address.',
      imports: {
        'packages/auth/src/cli-session.ts':
          '11211ca637eca42648e490c02cdaa69f59a1b4bd43449bf76cd0674efe31c7d6',
        ...commonImports,
        'apps/web/src/lib/tutoring/module-gate.ts':
          '5a0b7f1ca8bf66276ceadaf32723f344b41fd23eedd3c12c2c91a93309b5e5e1',
        'apps/web/src/lib/tutoring/read-scope.ts':
          '77320f11fd50dc71ca4c66255f9ce8001f27c15919829e35162d973f15677f36',
        'apps/web/src/lib/tutoring/route-access.ts':
          'd831c14ff2abc72c13a7f1495c9c68eb365646e1530c423744d992c68c002321',
      },
    },
  'apps/web/src/app/api/v1/workspaces/[wsId]/tutoring/sessions/route.ts': {
    ...review,
    digest: '7feedc377466cc4565a8288cae33f26e298d78030a4a399a9e346f1a306119bd',
    scope:
      'GET, HEAD and POST require a Supabase cookie or access bearer or Contacts/Platform app session (including Platform-target CLI access) and tutoring enabled. GET and HEAD need view_user_groups and scope reads to the caller’s linked teacher unless they have view_payroll. Email addresses are returned only with view_users_private_info or for the caller’s own person. POST needs update_user_groups_scores, the corresponding write scope and resolved actor, with class exclusions and weak-content policy enforced.',
    imports: {
      'packages/auth/src/cli-session.ts':
        '11211ca637eca42648e490c02cdaa69f59a1b4bd43449bf76cd0674efe31c7d6',
      ...commonImports,
      'apps/web/src/legacy-api-routes/head.ts':
        'cbf3f0378c43ef99f2424ead1fbfc8e2babcb3c0765723679176e67ebf998e6e',
      'apps/web/src/legacy-api-routes/v1/workspaces/[wsId]/tutoring/sessions/session-create-helpers.ts':
        '3c386010c44a2025ca7b354d9f546bb09eb5380734ffc4ab174b1b7963a2f950',
      'apps/web/src/lib/tutoring/group-exclusion.ts':
        'b52fdc68bd121a709d0a5da11dbf98ef2d73f9d55a81ac844b1a1f2f66c3b961',
      'apps/web/src/lib/tutoring/module-gate.ts':
        '5a0b7f1ca8bf66276ceadaf32723f344b41fd23eedd3c12c2c91a93309b5e5e1',
      'apps/web/src/lib/tutoring/read-scope.ts':
        '77320f11fd50dc71ca4c66255f9ce8001f27c15919829e35162d973f15677f36',
      'apps/web/src/lib/tutoring/route-access.ts':
        'd831c14ff2abc72c13a7f1495c9c68eb365646e1530c423744d992c68c002321',
      'apps/web/src/lib/tutoring/weak-content-access.ts':
        '33dc96fe019d11617633435106a8b79f8d402e32335e92455fbfb5c497be26eb',
    },
  },
  'apps/web/src/app/api/v1/workspaces/[wsId]/users/reports/[reportId]/generate/route.ts':
    {
      ...review,
      digest:
        'f1fb6b8a32bfe5b772bcd60f5ae483c4aed4027032f9c8a92704bf12ecfad8ca',
      scope:
        'POST requires a Supabase cookie or access bearer or Contacts/Platform/Teach app session (including Platform-target CLI access) with manage_user_report_automation or create_user_groups_reports. Consent-required requests must also resolve a Supabase user with AI data consent. The report, learner and group must match the authorized workspace.',
      imports: {
        'packages/auth/src/cli-session.ts':
          '11211ca637eca42648e490c02cdaa69f59a1b4bd43449bf76cd0674efe31c7d6',
        ...appTokenImports,
        ...commonImports,
        'apps/web/src/lib/user-report-automation/context.ts':
          '7b234721500715066d3337e67b6b2884729311f530849c68c4e02d5f9a1a922d',
        'packages/ai/src/chat/ai-data-consent.ts':
          '5ea609e4540cc1882decd062bac126d8f997eebe2aea69b72196193a01cd09f7',
        'packages/users-core/src/lib/user-groups/route-auth.ts':
          '9fbba4acb98450e52450c69ff449e565f33dd15078bf8534bffde57bbb9ba431',
        'packages/users-core/src/lib/user-groups/route-helpers.ts':
          'e292772f81439f3a19397b5b09a7b72a930b4eb212fbf032bf90e36ff6265f17',
        'packages/utils/src/ai-consent-session.ts':
          'e630236216550dec343f23d46b67bf333f59447a73c37d4e6d35f3a78cc07041',
        'packages/utils/src/ai-data-consent-store.ts':
          '3e4763acc16a497514ec17c9e024bcad17ee93b3bbe2bc3690df876ccb6dd5d1',
      },
    },
};
