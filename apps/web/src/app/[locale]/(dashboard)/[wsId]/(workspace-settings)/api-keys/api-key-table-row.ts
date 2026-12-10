import type { WorkspaceApiKey } from '@tuturuuu/types';

export type ApiKeyTableRow = Pick<
  WorkspaceApiKey,
  | 'id'
  | 'ws_id'
  | 'name'
  | 'description'
  | 'key_prefix'
  | 'role_id'
  | 'expires_at'
  | 'created_at'
  | 'last_used_at'
>;
