-- Append-only audit of Meet Mira 18+ audience acceptance changes.
--
-- Additive and independent: one new private table, no change to existing
-- objects. The apps/web Mira audience settings route writes one row before
-- each record or withdrawal and refuses the change when the write fails. It
-- names the authenticated actor, the role that allowed the change, and whose
-- acceptance the change replaced or removed.
--
-- Service role only, insert and select: rows are never updated or deleted by
-- the application. Account erasure nulls the actor columns; the workspace's
-- deletion removes its rows with the workspace.

CREATE TABLE private.workspace_mira_audience_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ws_id uuid NOT NULL
    REFERENCES public.workspaces(id) ON DELETE CASCADE,
  actor_id uuid
    REFERENCES public.users(id) ON DELETE SET NULL,
  actor_role text NOT NULL
    CHECK (actor_role IN ('owner', 'admin', 'staff')),
  attested boolean NOT NULL,
  terms_version text
    CHECK (terms_version IS NULL OR char_length(terms_version) <= 64),
  previous_actor_id uuid
    REFERENCES public.users(id) ON DELETE SET NULL,
  previous_role text
    CHECK (previous_role IS NULL OR previous_role IN ('owner', 'admin', 'staff')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX workspace_mira_audience_audit_ws_created_idx
  ON private.workspace_mira_audience_audit (ws_id, created_at DESC);
CREATE INDEX workspace_mira_audience_audit_actor_idx
  ON private.workspace_mira_audience_audit (actor_id);
CREATE INDEX workspace_mira_audience_audit_previous_actor_idx
  ON private.workspace_mira_audience_audit (previous_actor_id);

COMMENT ON TABLE private.workspace_mira_audience_audit IS
  'Append-only audit of Meet Mira 18+ audience acceptance changes. Service-role insert and select only.';

ALTER TABLE private.workspace_mira_audience_audit ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE private.workspace_mira_audience_audit
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON TABLE private.workspace_mira_audience_audit
  TO service_role;
