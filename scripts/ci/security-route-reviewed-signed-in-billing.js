// Plan and seat changes in Pay. Each digest pins the route. `imports` names the
// shared files its authorization relies on, pinned once in
// security-route-shared-reviews.json.
const {
  supabaseCookieImports,
} = require('./security-route-reviewed-signed-in-auth-pins');

const review = {
  reviewer: 'independent reviewer (billing)',
  reviewed: '2027-01-01',
  review_by: '2027-01-30',
};

const planPurchaseReview = {
  ...review,
  reviewed: '2027-01-03',
  review_by: '2027-02-01',
};

const signedInImports = [
  ...supabaseCookieImports,
  'packages/auth/src/app-coordination.ts',
  'packages/auth/src/app-session-core.ts',
  'packages/auth/src/app-session-policy.ts',
  'packages/auth/src/app-session-user.ts',
  'packages/auth/src/app-session.ts',
  'packages/auth/src/cli-session.ts',
  'packages/satellite/src/workspace-access.ts',
  'packages/supabase/src/next/auth-session-user.ts',
  'packages/supabase/src/next/server.ts',
  'packages/supabase/src/next/user.ts',
  'packages/utils/src/app-coordination-token.ts',
  'packages/utils/src/required-mfa-policy.ts',
  'packages/utils/src/session-assurance.ts',
  'packages/utils/src/workspace-helper.ts',
];

const subscriptionPermissionImports = [
  ...signedInImports,
  'apps/database/supabase/migrations/20261202202500_harden_qa_workspace_admin_grants.sql',
  'apps/database/supabase/migrations/20261204020543_personal_workspace_access_boundary.sql',
];

const signedIn =
  'a Supabase cookie or access bearer, or a Pay or Platform app session including Platform-target CLI access';

module.exports = {
  'apps/pay/src/app/api/payment/seats/route.ts': {
    ...review,
    digest: '27584393ac291eb19b93dc5ca343584c7ddc5d6dc87ef0a43dcb0f26cfb26a1d',
    scope: `GET and POST require ${signedIn}. GET needs workspace membership of type MEMBER and returns only the seat status. POST needs the caller to be the creator of the workspace and changes only the running subscription of that workspace. A change is refused while the last payment has not gone through.`,
    imports: signedInImports,
  },
  'apps/pay/src/app/api/payment/subscriptions/[subscriptionId]/change/route.ts':
    {
      ...planPurchaseReview,
      digest:
        '658731ec3ae8baee627fabfcc2666588585ba209e3c0ee3d7de3a45d52478732',
      scope: `POST requires ${signedIn}. The workspace comes from the stored subscription, never from the request, and has_workspace_permission must allow the caller manage_subscription there before any product is read or changed. Allowed are the creator, or a member with manage_subscription from a role or the workspace default. The admin permission alone is not enough. A change is refused while the last payment has not gone through. A change the provider has not applied yet is refused while plan purchases are paused.`,
      imports: subscriptionPermissionImports,
    },
  'apps/pay/src/app/api/payment/subscriptions/[subscriptionId]/checkouts/route.ts':
    {
      ...planPurchaseReview,
      digest:
        'ccce2944618cf71088a265c241733c8e2489ebe0e2af2edb678d79038ed8e313',
      scope: `POST requires ${signedIn}. The workspace comes from the request, and has_workspace_permission must allow the caller manage_subscription there before the workspace, a subscription or a product is read. The subscription must belong to that workspace and be on the Free plan. The response returns only the checkout address. A checkout is refused while plan purchases are paused.`,
      imports: subscriptionPermissionImports,
    },
};
