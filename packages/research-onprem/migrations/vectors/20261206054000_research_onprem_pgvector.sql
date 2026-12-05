-- pgvector neighbours index, the on-prem counterpart of Vectorize. Apply it
-- only when the profile selects `vectors.kind = "pgvector"`; the Qdrant
-- option needs no Postgres schema. Rows are namespaced by sha256(projectId),
-- like the Vectorize namespace, and scored by cosine similarity.
CREATE EXTENSION IF NOT EXISTS vector;
CREATE SCHEMA IF NOT EXISTS research_vectors;

CREATE TABLE research_vectors.embeddings (
  namespace text NOT NULL CHECK (namespace ~ '^[a-f0-9]{64}$'),
  id text NOT NULL,
  document_id text NOT NULL,
  embedding vector(1024) NOT NULL,
  PRIMARY KEY (namespace, id)
);

CREATE INDEX embeddings_cosine ON research_vectors.embeddings
USING hnsw (embedding vector_cosine_ops);
