#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
mkdir -p .local
archive=$(mktemp "$PWD/.local/recovery.XXXXXXXX")
restore_db="archpilot_rehearsal_$(date +%s)_$$"
created=false
cleanup() {
  if [[ "$created" == true ]]; then
    docker compose exec -T db dropdb -U archpilot --if-exists "$restore_db"
  fi
  rm -f "$archive"
}
trap cleanup EXIT

# Test a full logical backup without replacing the active development database.
docker compose exec -T db pg_dump -U archpilot -d archpilot --format=custom > "$archive"
docker compose exec -T db createdb -U archpilot "$restore_db"
created=true
docker compose exec -T db pg_restore -U archpilot --exit-on-error --dbname="$restore_db" < "$archive"
docker compose exec -T db psql -X -v ON_ERROR_STOP=1 -U archpilot -d "$restore_db" <<'SQL'
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM schema_migrations WHERE name='008-change-proposals.sql') THEN
    RAISE EXCEPTION 'Missing proposal schema';
  END IF;
  IF EXISTS (
    SELECT 1 FROM change_proposals p
    JOIN agent_runs r ON r.project_id=p.project_id AND r.id=p.run_id
    WHERE r.snapshot_id<>p.base_snapshot_id OR r.revision<>p.base_revision
  ) THEN
    RAISE EXCEPTION 'Proposal base reference mismatch';
  END IF;
  IF EXISTS (SELECT 1 FROM drafts WHERE revision<0) THEN
    RAISE EXCEPTION 'Invalid restored revision';
  END IF;
END $$;
SELECT (SELECT count(*) FROM projects) AS projects,
       (SELECT count(*) FROM snapshots) AS snapshots,
       (SELECT count(*) FROM change_proposals) AS proposals,
       (SELECT count(*) FROM knowledge_chunks) AS knowledge_chunks,
       '[1,2]'::vector <-> '[1,2]'::vector AS vector_distance;
SQL
printf 'Backup and isolated restore rehearsal passed (%s bytes).\n' "$(wc -c < "$archive" | tr -d ' ')"
