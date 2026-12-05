CREATE TABLE projects (
  project_id TEXT PRIMARY KEY,
  id TEXT NOT NULL CHECK (id = project_id),
  body TEXT NOT NULL CHECK (json_valid(body))
) STRICT;

CREATE TABLE policies (
  project_id TEXT PRIMARY KEY REFERENCES projects(project_id),
  id TEXT NOT NULL CHECK (id = project_id),
  body TEXT NOT NULL CHECK (
    json_valid(body) AND json_extract(body, '$.projectId') IS project_id
    AND json_type(body, '$.allowedModels') IS 'array'
    AND json_type(body, '$.embedAllowedApps') IS 'array'
  )
) STRICT;

CREATE VIEW policy_model_allowlist AS
SELECT project_id,
  json_extract(body, '$.modelId') AS model_id,
  json_extract(body, '$.host.id') AS host_id,
  json_extract(body, '$.host.displayName') AS host_name,
  json_extract(body, '$.host.kind') AS host_kind
FROM (
  SELECT policy.project_id, CASE WHEN entry.type = 'object' THEN entry.value ELSE '{}' END AS body
  FROM policies policy, json_each(policy.body, '$.allowedModels') entry
)
WHERE json_type(body, '$.modelId') = 'text' AND length(trim(json_extract(body, '$.modelId'))) > 0
  AND json_type(body, '$.host.id') = 'text' AND length(trim(json_extract(body, '$.host.id'))) > 0
  AND json_type(body, '$.host.displayName') = 'text' AND length(trim(json_extract(body, '$.host.displayName'))) > 0
  AND json_extract(body, '$.host.kind') IN ('gateway-routed-third-party', 'our-gpu-node', 'client-machines');

CREATE TABLE audit (
  project_id TEXT NOT NULL REFERENCES projects(project_id),
  id TEXT NOT NULL,
  body TEXT NOT NULL CHECK (json_valid(body)),
  PRIMARY KEY (project_id, id)
) STRICT;

CREATE TABLE project_shards (
  project_id TEXT PRIMARY KEY REFERENCES projects(project_id),
  binding TEXT NOT NULL UNIQUE,
  writes_enabled INTEGER NOT NULL DEFAULT 0 CHECK (writes_enabled IN (0, 1))
) STRICT;

CREATE TABLE pipeline_fences (
  project_id TEXT PRIMARY KEY REFERENCES projects(project_id),
  epoch INTEGER NOT NULL DEFAULT 0 CHECK (epoch >= 0),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  remaining_runs INTEGER NOT NULL DEFAULT 0 CHECK (remaining_runs BETWEEN 0 AND 100)
) STRICT;

CREATE TRIGGER project_create_fence
AFTER INSERT ON projects
BEGIN
  INSERT INTO pipeline_fences (project_id) VALUES (NEW.project_id);
END;

CREATE TRIGGER project_update_fence
AFTER UPDATE OF body ON projects
WHEN OLD.body <> NEW.body
BEGIN
  UPDATE pipeline_fences SET enabled = 0, remaining_runs = 0 WHERE project_id = NEW.project_id;
END;

CREATE TRIGGER policy_validate_insert
AFTER INSERT ON policies
BEGIN
  SELECT RAISE(ABORT, 'Policy model entry requires a serving host')
  WHERE json_array_length(NEW.body, '$.allowedModels') <> (
    SELECT count(*) FROM policy_model_allowlist WHERE project_id = NEW.project_id
  );
END;

CREATE TRIGGER policy_update_fence
AFTER UPDATE OF body ON policies
WHEN OLD.body <> NEW.body
BEGIN
  SELECT RAISE(ABORT, 'Policy model entry requires a serving host')
  WHERE json_array_length(NEW.body, '$.allowedModels') <> (
    SELECT count(*) FROM policy_model_allowlist WHERE project_id = NEW.project_id
  );
  UPDATE pipeline_fences SET enabled = 0, remaining_runs = 0 WHERE project_id = NEW.project_id;
END;

CREATE TRIGGER policy_delete_fence
AFTER DELETE ON policies
BEGIN
  UPDATE pipeline_fences SET enabled = 0, remaining_runs = 0 WHERE project_id = OLD.project_id;
END;

CREATE TRIGGER shard_update_fence
AFTER UPDATE OF binding, writes_enabled ON project_shards
WHEN OLD.binding <> NEW.binding OR OLD.writes_enabled <> NEW.writes_enabled
BEGIN
  UPDATE pipeline_fences SET enabled = 0, remaining_runs = 0 WHERE project_id = NEW.project_id;
END;

CREATE TRIGGER shard_delete_fence
AFTER DELETE ON project_shards
BEGIN
  UPDATE pipeline_fences SET enabled = 0, remaining_runs = 0 WHERE project_id = OLD.project_id;
END;

CREATE VIEW active_pipeline_fences AS
SELECT f.project_id, f.epoch, f.remaining_runs
FROM pipeline_fences f
JOIN projects p ON p.project_id = f.project_id
JOIN policies policy ON policy.project_id = f.project_id
JOIN project_shards shard ON shard.project_id = f.project_id
WHERE f.enabled = 1 AND json_extract(p.body, '$.enabled') = 1
  AND json_extract(policy.body, '$.dataBoundary') = 'cloudflare-test'
  AND shard.writes_enabled = 1;

CREATE TABLE pipeline_runs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(project_id),
  document_id TEXT NOT NULL,
  source_revision TEXT NOT NULL,
  boundary TEXT NOT NULL CHECK (boundary = 'cloudflare-test'),
  extract_model_id TEXT NOT NULL,
  extract_host_id TEXT NOT NULL,
  embed_model_id TEXT NOT NULL,
  embed_host_id TEXT NOT NULL,
  prompt_version TEXT NOT NULL,
  epoch INTEGER NOT NULL,
  stage TEXT NOT NULL DEFAULT 'read' CHECK (stage IN ('read','extract','link','score')),
  attempt INTEGER NOT NULL DEFAULT 0 CHECK (attempt BETWEEN 0 AND 2),
  leased_until INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ready'
    CHECK (status IN ('ready','running','completed','skipped','stopped','failed')),
  artifact TEXT,
  reason TEXT,
  queue_count INTEGER NOT NULL DEFAULT 0 CHECK (queue_count BETWEEN 0 AND 2),
  queue_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (queue_confirmed IN (0, 1)),
  workflow_count INTEGER NOT NULL DEFAULT 0 CHECK (workflow_count BETWEEN 0 AND 2),
  workflow_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (workflow_confirmed IN (0, 1))
) STRICT;

CREATE INDEX pipeline_runs_project_epoch ON pipeline_runs (project_id, epoch, id);

CREATE TRIGGER pipeline_reserve_budget
AFTER INSERT ON pipeline_runs
BEGIN
  UPDATE pipeline_fences SET remaining_runs = remaining_runs - 1
  WHERE project_id = NEW.project_id AND epoch = NEW.epoch;
END;

CREATE TABLE pipeline_permits (
  run_id TEXT NOT NULL REFERENCES pipeline_runs(id),
  stage TEXT NOT NULL,
  attempt INTEGER NOT NULL,
  operation TEXT NOT NULL,
  PRIMARY KEY (run_id, stage, attempt, operation)
) STRICT;
