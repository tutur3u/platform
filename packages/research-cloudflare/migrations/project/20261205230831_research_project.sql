CREATE TABLE documents (
  project_id TEXT NOT NULL,
  id TEXT NOT NULL,
  body TEXT NOT NULL CHECK (json_valid(body)),
  sha256 TEXT GENERATED ALWAYS AS (json_extract(body, '$.sha256')) VIRTUAL NOT NULL,
  dataset_split TEXT GENERATED ALWAYS AS (json_extract(body, '$.split')) VIRTUAL,
  PRIMARY KEY (project_id, id)
) STRICT;

CREATE INDEX documents_hash ON documents (project_id, sha256);
CREATE INDEX documents_split ON documents (project_id, dataset_split, id);

CREATE TABLE facts (
  project_id TEXT NOT NULL,
  id TEXT NOT NULL,
  body TEXT NOT NULL CHECK (json_valid(body)),
  document_id TEXT GENERATED ALWAYS AS (json_extract(body, '$.documentId')) VIRTUAL NOT NULL,
  PRIMARY KEY (project_id, id),
  FOREIGN KEY (project_id, document_id) REFERENCES documents(project_id, id)
) STRICT;

CREATE INDEX facts_document ON facts (project_id, document_id, id);

CREATE TABLE entities (
  project_id TEXT NOT NULL,
  id TEXT NOT NULL,
  body TEXT NOT NULL CHECK (json_valid(body)),
  PRIMARY KEY (project_id, id)
) STRICT;

CREATE TABLE edges (
  project_id TEXT NOT NULL,
  id TEXT NOT NULL,
  body TEXT NOT NULL CHECK (json_valid(body)),
  from_id TEXT GENERATED ALWAYS AS (json_extract(body, '$.fromEntityId')) VIRTUAL NOT NULL,
  to_id TEXT GENERATED ALWAYS AS (json_extract(body, '$.toEntityId')) VIRTUAL NOT NULL,
  PRIMARY KEY (project_id, id),
  FOREIGN KEY (project_id, from_id) REFERENCES entities(project_id, id),
  FOREIGN KEY (project_id, to_id) REFERENCES entities(project_id, id)
) STRICT;

CREATE INDEX edges_origin ON edges (project_id, from_id, id);
CREATE INDEX edges_destination ON edges (project_id, to_id, id);

CREATE TABLE reviews (
  project_id TEXT NOT NULL,
  id TEXT NOT NULL,
  body TEXT NOT NULL CHECK (json_valid(body)),
  target_kind TEXT GENERATED ALWAYS AS (json_extract(body, '$.target.kind')) VIRTUAL NOT NULL,
  target_id TEXT GENERATED ALWAYS AS (json_extract(body, '$.target.id')) VIRTUAL NOT NULL,
  PRIMARY KEY (project_id, id)
) STRICT;

CREATE INDEX reviews_target ON reviews (project_id, target_kind, target_id, id);

CREATE TABLE gold (
  project_id TEXT NOT NULL,
  id TEXT NOT NULL,
  body TEXT NOT NULL CHECK (json_valid(body)),
  target_kind TEXT GENERATED ALWAYS AS (json_extract(body, '$.target.kind')) VIRTUAL NOT NULL,
  target_id TEXT GENERATED ALWAYS AS (json_extract(body, '$.target.id')) VIRTUAL NOT NULL,
  review_id TEXT GENERATED ALWAYS AS (json_extract(body, '$.reviewId')) VIRTUAL NOT NULL,
  PRIMARY KEY (project_id, id),
  FOREIGN KEY (project_id, review_id) REFERENCES reviews(project_id, id)
) STRICT;

CREATE INDEX gold_target ON gold (project_id, target_kind, target_id, id);

CREATE TABLE scores (
  project_id TEXT NOT NULL,
  id TEXT NOT NULL,
  body TEXT NOT NULL CHECK (json_valid(body)),
  PRIMARY KEY (project_id, id)
) STRICT;
