CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  issuer text NOT NULL,
  subject text NOT NULL,
  UNIQUE (issuer, subject)
);

CREATE TABLE projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users(id),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  region text NOT NULL CHECK (region IN ('us-east-1', 'ap-southeast-1')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);
CREATE INDEX projects_owner_active_idx ON projects (owner_id, updated_at DESC, id DESC) WHERE deleted_at IS NULL;

CREATE TABLE snapshots (
  project_id uuid NOT NULL REFERENCES projects(id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  content_hash text NOT NULL,
  semantic_hash text NOT NULL,
  workload_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, id),
  UNIQUE (project_id, content_hash)
);
CREATE INDEX snapshots_semantic_idx ON snapshots (project_id, semantic_hash);

CREATE FUNCTION prevent_snapshot_edit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Snapshots are immutable';
END;
$$;
CREATE TRIGGER snapshots_immutable BEFORE UPDATE ON snapshots FOR EACH ROW EXECUTE FUNCTION prevent_snapshot_edit();

CREATE TABLE drafts (
  project_id uuid PRIMARY KEY REFERENCES projects(id),
  snapshot_id uuid NOT NULL,
  revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
  FOREIGN KEY (project_id, snapshot_id) REFERENCES snapshots(project_id, id)
);

CREATE TABLE versions (
  project_id uuid NOT NULL REFERENCES projects(id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  snapshot_id uuid NOT NULL,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  revision integer NOT NULL CHECK (revision >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, id),
  FOREIGN KEY (project_id, snapshot_id) REFERENCES snapshots(project_id, id)
);
CREATE INDEX versions_project_created_idx ON versions (project_id, created_at DESC, id DESC);
CREATE TRIGGER versions_immutable BEFORE UPDATE ON versions FOR EACH ROW EXECUTE FUNCTION prevent_snapshot_edit();

CREATE TABLE mutation_receipts (
  project_id uuid NOT NULL REFERENCES projects(id),
  key text NOT NULL,
  request_hash text NOT NULL,
  response jsonb NOT NULL,
  PRIMARY KEY (project_id, key)
);
