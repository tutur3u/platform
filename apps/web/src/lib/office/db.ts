import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  OfficeContent,
  OfficeItem,
  OfficeItemRevision,
  OfficeItemSummary,
  OfficeMember,
} from '@tuturuuu/internal-api/office';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { Database } from '@tuturuuu/types/db';

export type OfficeItemRow = Omit<OfficeItem, 'has_share_link'> & {
  share_token: string | null;
};
export type OfficeItemMetadata = Omit<OfficeItemRow, 'content'>;

export const OFFICE_ITEM_METADATA =
  'id, ws_id, kind, parent_id, title, content_schema, content_schema_version, revision, visibility, share_token, created_by, updated_by, created_at, updated_at, archived_at';

type OfficeMemberRow = OfficeMember & { item_id: string };

type Table<Row, Required extends keyof Row = never> = {
  Row: Row;
  Insert: Partial<Row> & Pick<Row, Required>;
  Update: Partial<Row>;
  Relationships: [];
};

type OfficeDatabase = Omit<Database, 'private'> & {
  private: Omit<Database['private'], 'Tables' | 'Functions'> & {
    Tables: Database['private']['Tables'] & {
      office_items: Table<OfficeItemRow>;
      office_item_members: Table<OfficeMemberRow, keyof OfficeMemberRow>;
      office_item_revisions: Table<OfficeItemRevision>;
    };
    Functions: Database['private']['Functions'] & {
      office_create_item: {
        Args: {
          p_ws_id: string;
          p_kind: OfficeItemRow['kind'];
          p_parent_id: string | null;
          p_title: string;
          p_content: OfficeContent;
          p_content_schema_version: number;
          p_visibility: OfficeItemRow['visibility'];
          p_actor: string;
        };
        Returns: OfficeItemRow[];
      };
      office_save_item: {
        Args: {
          p_ws_id: string;
          p_item_id: string;
          p_base_revision: number;
          p_actor: string;
          p_content?: OfficeContent;
          p_content_schema_version?: number;
          p_message?: string | null;
          p_checkpoint?: boolean;
          p_restore_revision?: number;
        };
        Returns: {
          status: 'saved' | 'conflict' | 'not_found' | 'invalid_kind';
          revision: number | null;
        }[];
      };
      office_list_items: {
        Args: {
          p_ws_id: string;
          p_actor: string;
          p_workspace_member: boolean;
          p_can_manage: boolean;
          p_kinds: OfficeItemRow['kind'][];
          p_filter_parent: boolean;
          p_parent_id: string | null;
          p_query: string | null;
          p_cursor: string | null;
        };
        Returns: OfficeItemSummary[];
      };
    };
  };
};

export async function officeDb() {
  const admin = await createAdminClient({ noCookie: true });
  return (admin as unknown as SupabaseClient<OfficeDatabase>).schema('private');
}
