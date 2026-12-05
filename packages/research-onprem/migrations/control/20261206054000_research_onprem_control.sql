-- On-prem control schema. It mirrors the research-control D1 schema in
-- packages/research-cloudflare/migrations/control with Postgres types, and
-- admits only the on-prem data boundaries (our-machines, client-machines).
CREATE SCHEMA IF NOT EXISTS research_control;
SET LOCAL search_path TO research_control;

CREATE TABLE projects (
  project_id text PRIMARY KEY,
  id text NOT NULL CHECK (id = project_id),
  body jsonb NOT NULL CHECK (jsonb_typeof(body) = 'object')
);

CREATE TABLE policies (
  project_id text PRIMARY KEY REFERENCES projects(project_id),
  id text NOT NULL CHECK (id = project_id),
  body jsonb NOT NULL CHECK (
    jsonb_typeof(body) = 'object'
    AND body->>'projectId' IS NOT DISTINCT FROM project_id
    AND jsonb_typeof(body->'allowedModels') = 'array'
    AND jsonb_typeof(body->'embedAllowedApps') = 'array'
  )
);

-- Every allowlist entry names its serving host. The host kind must be the one
-- the policy's data boundary allows, so no entry can widen the boundary.
CREATE VIEW policy_model_allowlist AS
SELECT policy.project_id,
  entry->>'modelId' AS model_id,
  entry->'host'->>'id' AS host_id,
  entry->'host'->>'displayName' AS host_name,
  entry->'host'->>'kind' AS host_kind
FROM policies policy
CROSS JOIN LATERAL jsonb_array_elements(policy.body->'allowedModels') entry
WHERE jsonb_typeof(entry) = 'object'
  AND jsonb_typeof(entry->'modelId') = 'string' AND length(trim(entry->>'modelId')) > 0
  AND jsonb_typeof(entry->'host'->'id') = 'string' AND length(trim(entry->'host'->>'id')) > 0
  AND jsonb_typeof(entry->'host'->'displayName') = 'string'
  AND length(trim(entry->'host'->>'displayName')) > 0
  AND entry->'host'->>'kind' = CASE policy.body->>'dataBoundary'
    WHEN 'our-machines' THEN 'our-gpu-node'
    WHEN 'client-machines' THEN 'client-machines'
  END;

CREATE TABLE audit (
  project_id text NOT NULL REFERENCES projects(project_id),
  id text NOT NULL,
  body jsonb NOT NULL CHECK (jsonb_typeof(body) = 'object'),
  PRIMARY KEY (project_id, id)
);

CREATE TABLE project_shards (
  project_id text PRIMARY KEY REFERENCES projects(project_id),
  shard text NOT NULL UNIQUE CHECK (shard ~ '^research_shard_[a-z0-9_]{1,32}$'),
  writes_enabled boolean NOT NULL DEFAULT false
);

CREATE TABLE pipeline_fences (
  project_id text PRIMARY KEY REFERENCES projects(project_id),
  epoch integer NOT NULL DEFAULT 0 CHECK (epoch >= 0),
  enabled boolean NOT NULL DEFAULT false,
  remaining_runs integer NOT NULL DEFAULT 0 CHECK (remaining_runs BETWEEN 0 AND 100)
);

CREATE FUNCTION close_pipeline_fence(target text) RETURNS void
LANGUAGE sql AS $$
  UPDATE research_control.pipeline_fences SET enabled = false, remaining_runs = 0
  WHERE project_id = target;
$$;

CREATE FUNCTION project_create_fence() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO research_control.pipeline_fences (project_id) VALUES (NEW.project_id);
  RETURN NULL;
END $$;
CREATE TRIGGER project_create_fence AFTER INSERT ON projects
FOR EACH ROW EXECUTE FUNCTION project_create_fence();

CREATE FUNCTION fence_close_on_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM research_control.close_pipeline_fence(OLD.project_id);
  ELSE
    PERFORM research_control.close_pipeline_fence(NEW.project_id);
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER project_update_fence AFTER UPDATE OF body ON projects
FOR EACH ROW WHEN (OLD.body IS DISTINCT FROM NEW.body)
EXECUTE FUNCTION fence_close_on_change();

CREATE FUNCTION policy_validate() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF jsonb_array_length(NEW.body->'allowedModels') <> (
    SELECT count(*) FROM research_control.policy_model_allowlist
    WHERE project_id = NEW.project_id
  ) THEN
    RAISE EXCEPTION 'Policy model entry requires a serving host';
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER policy_validate AFTER INSERT OR UPDATE OF body ON policies
FOR EACH ROW EXECUTE FUNCTION policy_validate();

CREATE TRIGGER policy_update_fence AFTER UPDATE OF body ON policies
FOR EACH ROW WHEN (OLD.body IS DISTINCT FROM NEW.body)
EXECUTE FUNCTION fence_close_on_change();
CREATE TRIGGER policy_delete_fence AFTER DELETE ON policies
FOR EACH ROW EXECUTE FUNCTION fence_close_on_change();

CREATE TRIGGER shard_update_fence AFTER UPDATE OF shard, writes_enabled ON project_shards
FOR EACH ROW WHEN (OLD.shard IS DISTINCT FROM NEW.shard
  OR OLD.writes_enabled IS DISTINCT FROM NEW.writes_enabled)
EXECUTE FUNCTION fence_close_on_change();
CREATE TRIGGER shard_delete_fence AFTER DELETE ON project_shards
FOR EACH ROW EXECUTE FUNCTION fence_close_on_change();

CREATE VIEW active_pipeline_fences AS
SELECT f.project_id, f.epoch, f.remaining_runs,
  policy.body->>'dataBoundary' AS boundary
FROM pipeline_fences f
JOIN projects p ON p.project_id = f.project_id
JOIN policies policy ON policy.project_id = f.project_id
JOIN project_shards shard ON shard.project_id = f.project_id
WHERE f.enabled AND p.body->'enabled' = 'true'::jsonb
  AND policy.body->>'dataBoundary' IN ('our-machines', 'client-machines')
  AND shard.writes_enabled;

CREATE TABLE pipeline_runs (
  id text PRIMARY KEY CHECK (id ~ '^[a-f0-9]{64}$'),
  project_id text NOT NULL REFERENCES projects(project_id),
  document_id text NOT NULL,
  source_revision text NOT NULL,
  boundary text NOT NULL CHECK (boundary IN ('our-machines', 'client-machines')),
  extract_model_id text NOT NULL,
  extract_host_id text NOT NULL,
  embed_model_id text NOT NULL,
  embed_host_id text NOT NULL,
  prompt_version text NOT NULL,
  epoch integer NOT NULL,
  stage text NOT NULL DEFAULT 'read' CHECK (stage IN ('read', 'extract', 'link', 'score')),
  attempt integer NOT NULL DEFAULT 0 CHECK (attempt BETWEEN 0 AND 2),
  leased_until bigint NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'ready'
    CHECK (status IN ('ready', 'running', 'completed', 'skipped', 'stopped', 'failed')),
  artifact text,
  reason text,
  queue_count integer NOT NULL DEFAULT 0 CHECK (queue_count BETWEEN 0 AND 2),
  queue_confirmed boolean NOT NULL DEFAULT false,
  workflow_count integer NOT NULL DEFAULT 0 CHECK (workflow_count BETWEEN 0 AND 2),
  workflow_confirmed boolean NOT NULL DEFAULT false
);

CREATE INDEX pipeline_runs_project_epoch ON pipeline_runs (project_id, epoch, id);

CREATE FUNCTION pipeline_reserve_budget() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE research_control.pipeline_fences SET remaining_runs = remaining_runs - 1
  WHERE project_id = NEW.project_id AND epoch = NEW.epoch;
  RETURN NULL;
END $$;
CREATE TRIGGER pipeline_reserve_budget AFTER INSERT ON pipeline_runs
FOR EACH ROW EXECUTE FUNCTION pipeline_reserve_budget();

CREATE TABLE pipeline_permits (
  run_id text NOT NULL REFERENCES pipeline_runs(id),
  stage text NOT NULL,
  attempt integer NOT NULL,
  operation text NOT NULL,
  PRIMARY KEY (run_id, stage, attempt, operation)
);

-- Durable delivery queue for pipeline runs (the on-prem counterpart of the
-- Cloudflare queue). One row per run: a repeated send is a no-op, deliveries
-- are capped, and workers lease rows with FOR UPDATE SKIP LOCKED.
CREATE TABLE pipeline_queue (
  run_id text PRIMARY KEY REFERENCES pipeline_runs(id),
  deliveries integer NOT NULL DEFAULT 0 CHECK (deliveries BETWEEN 0 AND 2),
  visible_at bigint NOT NULL DEFAULT 0,
  state text NOT NULL DEFAULT 'ready' CHECK (state IN ('ready', 'leased', 'done', 'dead'))
);

CREATE INDEX pipeline_queue_ready ON pipeline_queue (visible_at, run_id)
WHERE state IN ('ready', 'leased');
