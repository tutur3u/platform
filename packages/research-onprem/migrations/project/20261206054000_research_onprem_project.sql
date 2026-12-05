-- On-prem per-project schema, applied once inside each shard schema
-- (research_shard_*) with search_path set to that shard. It mirrors the
-- per-project D1 schema in packages/research-cloudflare/migrations/project.
CREATE TABLE documents (
  project_id text NOT NULL,
  id text NOT NULL,
  body jsonb NOT NULL CHECK (jsonb_typeof(body) = 'object'),
  sha256 text GENERATED ALWAYS AS (body->>'sha256') STORED NOT NULL,
  dataset_split text GENERATED ALWAYS AS (body->>'split') STORED,
  PRIMARY KEY (project_id, id)
);

CREATE INDEX documents_hash ON documents (project_id, sha256);
CREATE INDEX documents_split ON documents (project_id, dataset_split, id);

CREATE TABLE facts (
  project_id text NOT NULL,
  id text NOT NULL,
  body jsonb NOT NULL CHECK (jsonb_typeof(body) = 'object'),
  document_id text GENERATED ALWAYS AS (body->>'documentId') STORED NOT NULL,
  PRIMARY KEY (project_id, id),
  FOREIGN KEY (project_id, document_id) REFERENCES documents (project_id, id)
);

CREATE INDEX facts_document ON facts (project_id, document_id, id);

CREATE TABLE entities (
  project_id text NOT NULL,
  id text NOT NULL,
  body jsonb NOT NULL CHECK (jsonb_typeof(body) = 'object'),
  PRIMARY KEY (project_id, id)
);

CREATE TABLE edges (
  project_id text NOT NULL,
  id text NOT NULL,
  body jsonb NOT NULL CHECK (jsonb_typeof(body) = 'object'),
  from_id text GENERATED ALWAYS AS (body->>'fromEntityId') STORED NOT NULL,
  to_id text GENERATED ALWAYS AS (body->>'toEntityId') STORED NOT NULL,
  PRIMARY KEY (project_id, id),
  FOREIGN KEY (project_id, from_id) REFERENCES entities (project_id, id),
  FOREIGN KEY (project_id, to_id) REFERENCES entities (project_id, id)
);

CREATE INDEX edges_origin ON edges (project_id, from_id, id);
CREATE INDEX edges_destination ON edges (project_id, to_id, id);

CREATE TABLE reviews (
  project_id text NOT NULL,
  id text NOT NULL,
  body jsonb NOT NULL CHECK (jsonb_typeof(body) = 'object'),
  target_kind text GENERATED ALWAYS AS (body->'target'->>'kind') STORED NOT NULL,
  target_id text GENERATED ALWAYS AS (body->'target'->>'id') STORED NOT NULL,
  PRIMARY KEY (project_id, id)
);

CREATE INDEX reviews_target ON reviews (project_id, target_kind, target_id, id);

CREATE TABLE gold (
  project_id text NOT NULL,
  id text NOT NULL,
  body jsonb NOT NULL CHECK (jsonb_typeof(body) = 'object'),
  target_kind text GENERATED ALWAYS AS (body->'target'->>'kind') STORED NOT NULL,
  target_id text GENERATED ALWAYS AS (body->'target'->>'id') STORED NOT NULL,
  review_id text GENERATED ALWAYS AS (body->>'reviewId') STORED NOT NULL,
  PRIMARY KEY (project_id, id),
  FOREIGN KEY (project_id, review_id) REFERENCES reviews (project_id, id)
);

CREATE INDEX gold_target ON gold (project_id, target_kind, target_id, id);

CREATE TABLE scores (
  project_id text NOT NULL,
  id text NOT NULL,
  body jsonb NOT NULL CHECK (jsonb_typeof(body) = 'object'),
  PRIMARY KEY (project_id, id)
);
