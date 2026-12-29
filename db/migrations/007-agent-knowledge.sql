CREATE TABLE knowledge_index_versions (
  id text PRIMARY KEY,
  manifest jsonb NOT NULL,
  provider text NOT NULL CHECK (provider IN ('fixture','ollama')),
  dimension int NOT NULL CHECK (dimension BETWEEN 1 AND 4096),
  published_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE knowledge_chunks (
  index_id text NOT NULL REFERENCES knowledge_index_versions(id),
  id text NOT NULL,
  metadata jsonb NOT NULL,
  content text NOT NULL,
  search tsvector GENERATED ALWAYS AS (to_tsvector('simple', content || ' ' || (metadata->>'title') || ' ' || (metadata->>'aliases'))) STORED,
  embedding vector NOT NULL,
  PRIMARY KEY (index_id,id)
);
CREATE INDEX knowledge_chunks_fts ON knowledge_chunks USING gin(search);
CREATE TABLE knowledge_index_pointers (
  provider text PRIMARY KEY,
  index_id text NOT NULL REFERENCES knowledge_index_versions(id)
);
CREATE TRIGGER knowledge_indexes_immutable BEFORE UPDATE ON knowledge_index_versions FOR EACH ROW EXECUTE FUNCTION prevent_snapshot_edit();
CREATE TRIGGER knowledge_chunks_immutable BEFORE UPDATE ON knowledge_chunks FOR EACH ROW EXECUTE FUNCTION prevent_snapshot_edit();

CREATE TABLE agent_conversations (
  project_id uuid NOT NULL REFERENCES projects(id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id,id)
);
CREATE TABLE agent_runs (
  project_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL,
  snapshot_id uuid NOT NULL,
  revision int NOT NULL,
  request_key text NOT NULL,
  request_hash text NOT NULL,
  input jsonb NOT NULL,
  context jsonb NOT NULL,
  status text NOT NULL CHECK (status IN ('queued','running','completed','failed','cancelled')),
  deadline timestamptz NOT NULL,
  lease_token uuid,
  lease_until timestamptz,
  attempts int NOT NULL DEFAULT 0,
  result jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id,id),
  UNIQUE (project_id,request_key),
  FOREIGN KEY (project_id,conversation_id) REFERENCES agent_conversations(project_id,id),
  FOREIGN KEY (project_id,snapshot_id) REFERENCES snapshots(project_id,id)
);
CREATE INDEX agent_runs_queue ON agent_runs(status,created_at);
CREATE INDEX agent_runs_history ON agent_runs(project_id,conversation_id,created_at);
CREATE TABLE agent_run_events (
  project_id uuid NOT NULL,
  run_id uuid NOT NULL,
  sequence bigint GENERATED ALWAYS AS IDENTITY,
  type text NOT NULL,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id,run_id,sequence),
  FOREIGN KEY (project_id,run_id) REFERENCES agent_runs(project_id,id)
);
CREATE TABLE agent_artifacts (
  project_id uuid NOT NULL,
  run_id uuid NOT NULL,
  id text NOT NULL,
  kind text NOT NULL,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id,run_id,id),
  FOREIGN KEY (project_id,run_id) REFERENCES agent_runs(project_id,id)
);
CREATE TRIGGER agent_artifacts_immutable BEFORE UPDATE ON agent_artifacts FOR EACH ROW EXECUTE FUNCTION prevent_snapshot_edit();
