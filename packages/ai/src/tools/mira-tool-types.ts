import type { TypedSupabaseClient } from '@tuturuuu/supabase/next/client';
import type { PermissionId } from '@tuturuuu/types';
import type { MiraClientCapability } from './mira-client-capabilities';
import type { MiraWorkspaceContextState } from './workspace-context';

export interface MiraToolContext {
  userId: string;
  wsId: string;
  creditWsId?: string;
  /** Verified latest user text for an isolated public Search request. */
  publicSearchQuestion?: string;
  requestId?: string;
  workspaceContext?: MiraWorkspaceContextState;
  restrictToPersonalWorkspace?: boolean;
  chatId?: string;
  supabase: TypedSupabaseClient;
  /**
   * Admin client resolved at request start. Tool calls run while the response
   * streams, outside the request scope, so billing reads use this client
   * instead of creating one through `cookies()`.
   */
  adminSupabase?: TypedSupabaseClient;
  timezone?: string;
  requestHeaders?: Pick<Headers, 'get'>;
  executionState?: object;
  /** UI effects the requesting client declared; undefined means none. */
  clientCapabilities?: ReadonlySet<MiraClientCapability>;
  authorizeWorkspaceTools?: (
    wsId: string,
    permissions: PermissionId[]
  ) => Promise<boolean>;
  /** Speculative get_day_overview result started before the model asked. */
  dayOverviewPrefetch?: { wsId: string; result: Promise<unknown> };
  canReadUserGroupStorage?: (input: {
    groupId: string;
    storagePath: string;
    wsId: string;
  }) => boolean | Promise<boolean>;
}
