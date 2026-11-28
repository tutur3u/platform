import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { Database, Json } from '@tuturuuu/types/db';
import type {
  WikiSpaceRole,
  WikiSpaceVisibility,
} from '@tuturuuu/wiki-core/source';

/**
 * Hand-declared types for the deny-all private.wiki_* tables (see migration
 * 20261129033000). Only service_role reaches them, so every caller must run
 * the access checks in ./access.ts first.
 */
export type WikiSpaceRow = {
  id: string;
  ws_id: string;
  slug: string;
  title: string;
  description: string;
  icon: string | null;
  visibility: WikiSpaceVisibility;
  share_token: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
};

export type WikiSpaceMemberRow = {
  space_id: string;
  user_id: string;
  role: WikiSpaceRole;
  added_by: string | null;
  created_at: string;
};

export type WikiPageRow = {
  id: string;
  space_id: string;
  path: string;
  title: string;
  icon: string | null;
  body_md: string;
  excerpt: string;
  position: number;
  revision: number;
  fts: string;
  search_title: string;
  search_body: string;
  created_by: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
};

export type WikiRevisionRow = {
  page_id: string;
  revision: number;
  path: string;
  title: string;
  body_md: string;
  message: string | null;
  agent_label: string | null;
  created_by: string | null;
  created_at: string;
};

export type WikiLinkRow = {
  page_id: string;
  target_space_slug: string;
  target_path: string;
};

export type WikiRedirectRow = {
  space_id: string;
  from_path: string;
  page_id: string;
  created_at: string;
};

export type WikiStarRow = {
  user_id: string;
  page_id: string;
  created_at: string;
};

export type WikiCommentRow = {
  id: string;
  page_id: string;
  author_id: string | null;
  body_md: string;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
};

type PageRelationship<ForeignKey extends string> = {
  foreignKeyName: ForeignKey;
  columns: ['page_id'];
  referencedRelation: 'wiki_pages';
  referencedColumns: ['id'];
  isOneToOne: false;
};

type Table<Row, Required extends keyof Row = never, Relationships = []> = {
  Row: Row;
  Insert: Partial<Row> & Pick<Row, Required>;
  Update: Partial<Row>;
  Relationships: Relationships;
};

type WikiDatabase = Omit<Database, 'private'> & {
  private: Omit<Database['private'], 'Tables' | 'Functions'> & {
    Tables: Database['private']['Tables'] & {
      wiki_spaces: Table<WikiSpaceRow, 'ws_id' | 'slug' | 'title'>;
      wiki_space_members: Table<
        WikiSpaceMemberRow,
        'space_id' | 'user_id' | 'role'
      >;
      wiki_pages: Table<
        WikiPageRow,
        'space_id' | 'path' | 'title',
        [
          {
            foreignKeyName: 'wiki_pages_space_id_fkey';
            columns: ['space_id'];
            referencedRelation: 'wiki_spaces';
            referencedColumns: ['id'];
            isOneToOne: false;
          },
        ]
      >;
      wiki_page_revisions: Table<
        WikiRevisionRow,
        'page_id' | 'revision',
        [PageRelationship<'wiki_page_revisions_page_id_fkey'>]
      >;
      wiki_page_links: Table<
        WikiLinkRow,
        keyof WikiLinkRow,
        [PageRelationship<'wiki_page_links_page_id_fkey'>]
      >;
      wiki_page_redirects: Table<
        WikiRedirectRow,
        'space_id' | 'from_path' | 'page_id'
      >;
      wiki_page_stars: Table<
        WikiStarRow,
        'user_id' | 'page_id',
        [PageRelationship<'wiki_page_stars_page_id_fkey'>]
      >;
      wiki_page_comments: Table<WikiCommentRow, 'page_id' | 'body_md'>;
    };
    Functions: Database['private']['Functions'] & {
      wiki_put_page: {
        Args: {
          p_space_id: string;
          p_path: string;
          p_title: string;
          p_body_md: string;
          p_excerpt: string;
          p_search_title: string;
          p_search_body: string;
          p_icon: string | null;
          p_position: number | null;
          p_base_revision: number | null;
          p_message: string | null;
          p_agent_label: string | null;
          p_actor: string;
          p_links: Json;
          p_create_only?: boolean;
        };
        Returns: {
          status: string;
          page_id: string | null;
          revision: number | null;
        }[];
      };
      wiki_move_page: {
        Args: {
          p_space_id: string;
          p_page_id: string;
          p_to_path: string;
          p_base_revision: number;
          p_actor: string;
        };
        Returns: { status: string; path: string | null }[];
      };
    };
  };
};

/** Service-role client scoped to the private schema. */
export async function wikiDb() {
  const admin = await createAdminClient({ noCookie: true });
  return (admin as unknown as SupabaseClient<WikiDatabase>).schema('private');
}

export type WikiClient = Awaited<ReturnType<typeof wikiDb>>;
