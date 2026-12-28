CREATE TABLE ruleset_versions (
  id text PRIMARY KEY,
  manifest jsonb NOT NULL,
  checksum text NOT NULL,
  published_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE rule_definitions (
  ruleset_id text NOT NULL REFERENCES ruleset_versions(id),
  rule_id text NOT NULL,
  definition jsonb NOT NULL,
  PRIMARY KEY (ruleset_id, rule_id)
);
CREATE TRIGGER ruleset_versions_immutable BEFORE UPDATE ON ruleset_versions FOR EACH ROW EXECUTE FUNCTION prevent_snapshot_edit();
CREATE TRIGGER rule_definitions_immutable BEFORE UPDATE ON rule_definitions FOR EACH ROW EXECUTE FUNCTION prevent_snapshot_edit();
