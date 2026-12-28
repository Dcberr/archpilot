CREATE TABLE architecture_reviews (
  project_id uuid NOT NULL REFERENCES projects(id),
  id text NOT NULL,
  snapshot_id uuid NOT NULL,
  context jsonb NOT NULL,
  result jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id,id),
  FOREIGN KEY (project_id,snapshot_id) REFERENCES snapshots(project_id,id)
);
CREATE TRIGGER architecture_reviews_immutable BEFORE UPDATE ON architecture_reviews FOR EACH ROW EXECUTE FUNCTION prevent_snapshot_edit();
