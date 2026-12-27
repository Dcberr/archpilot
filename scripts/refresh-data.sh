#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
python3 -c 'import ijson' || { printf 'Python dependency ijson is required for public offer extraction.\n' >&2; exit 1; }
mkdir -p .local
# Each capture is isolated so a failed download cannot overwrite the active data release.
source_dir=$(mktemp -d "$PWD/.local/aws-refresh.XXXXXXXX")
printf 'Capturing public AWS offers in %s\n' "$source_dir"
python3 scripts/fetch-aws-data.py "$source_dir"
python3 scripts/extract-aws-data.py "$source_dir" "$source_dir/candidate.json"
pnpm data:publish "$source_dir/candidate.json"
