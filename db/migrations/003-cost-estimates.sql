CREATE TABLE cost_estimates (
  project_id uuid NOT NULL REFERENCES projects(id),
  id text NOT NULL,
  snapshot_id uuid NOT NULL,
  context jsonb NOT NULL,
  result jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id,id),
  FOREIGN KEY (project_id,snapshot_id) REFERENCES snapshots(project_id,id)
);
CREATE TRIGGER cost_estimates_immutable BEFORE UPDATE ON cost_estimates FOR EACH ROW EXECUTE FUNCTION prevent_snapshot_edit();
