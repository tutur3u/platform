export const WORKSPACE_MIGRATION = `
  CREATE TABLE local_workspaces (
    id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    remote_id TEXT UNIQUE, created_at INTEGER NOT NULL
  );
  CREATE TABLE local_projects (
    id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE,
    workspace_id TEXT NOT NULL REFERENCES local_workspaces(id),
    remote_id TEXT, created_at INTEGER NOT NULL,
    UNIQUE(workspace_id, name), UNIQUE(workspace_id, remote_id)
  );
`;
