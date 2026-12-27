CREATE TABLE data_releases (
  kind text NOT NULL CHECK (kind IN ('pricing', 'catalog')),
  id text NOT NULL,
  payload jsonb NOT NULL,
  published_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, id)
);
CREATE TRIGGER data_releases_immutable BEFORE UPDATE ON data_releases FOR EACH ROW EXECUTE FUNCTION prevent_snapshot_edit();
CREATE TABLE data_release_pointers (
  kind text PRIMARY KEY,
  release_id text NOT NULL,
  FOREIGN KEY (kind,release_id) REFERENCES data_releases(kind,id)
);
ALTER TABLE projects ADD COLUMN template_id text;
ALTER TABLE projects ADD COLUMN template_version text;
ALTER TABLE projects ADD CONSTRAINT projects_template_pair CHECK ((template_id IS NULL) = (template_version IS NULL));
