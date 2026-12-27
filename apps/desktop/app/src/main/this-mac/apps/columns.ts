/** What the store itself keeps about each entry, for every table of entries. */
export const COLUMNS = `
  created_at INTEGER NOT NULL,
  changed_at INTEGER NOT NULL,
  deleted_at INTEGER,
  -- How many days the app had been used at the deletion.
  deleted_on INTEGER,
  -- What was deleted in one step comes back in one step.
  deletion TEXT,
  state TEXT NOT NULL DEFAULT 'here' CHECK (state IN ('here', 'moved')),
  CHECK ((deleted_at IS NULL) = (deleted_on IS NULL)),
  CHECK ((deleted_at IS NULL) = (deletion IS NULL))`;
