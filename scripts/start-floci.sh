#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .local
release=2.7.0
case "$(uname -s)-$(uname -m)" in
  Darwin-arm64)
    asset=floci-aws-darwin-arm64
    digest=92942cac5540860f73e75cf34fb519bb0a86303425ddd991544e9d24c2d3e418
    ;;
  Linux-x86_64)
    asset=floci-aws-linux-amd64
    digest=ce417f693d03c28efb4f12048c3e60d48c14816d413e36a245c6e44624d8ecc1
    ;;
  Linux-aarch64)
    asset=floci-aws-linux-arm64
    digest=379c7f9f40c31bb267af87478d85caff659ae1fa77fd1523e83763bbbe5a97fa
    ;;
  *) echo "Use the Floci ${release} release for your platform; this bootstrap supports macOS ARM64 and Linux x86_64/ARM64." >&2; exit 1 ;;
esac
verify_binary() {
  if command -v sha256sum >/dev/null; then
    printf '%s  %s\n' "$digest" "$1" | sha256sum -c -
  else
    printf '%s  %s\n' "$digest" "$1" | shasum -a 256 -c -
  fi
}
if [[ ! -f .local/floci ]]; then
  curl -fsSL --retry 2 "https://github.com/floci-io/floci/releases/download/${release}/${asset}" -o .local/floci.download
  verify_binary .local/floci.download
  mv .local/floci.download .local/floci
fi
verify_binary .local/floci
chmod +x .local/floci
export QUARKUS_HTTP_HOST=127.0.0.1
export FLOCI_PORT="${FLOCI_PORT:-4566}"
export FLOCI_BASE_URL="http://127.0.0.1:${FLOCI_PORT}"
export FLOCI_SERVICES_UI_ENABLED=false
export FLOCI_STORAGE_PERSISTENT_PATH="${FLOCI_STORAGE_PERSISTENT_PATH:-$PWD/.local/floci-data-$FLOCI_PORT}"
export FLOCI_STORAGE_MODE=persistent
export FLOCI_SERVICES_EC2_ENABLED=false
export FLOCI_SERVICES_BEDROCK_RUNTIME_BACKEND="${FLOCI_BEDROCK_MODE:-stub}"
case "$FLOCI_SERVICES_BEDROCK_RUNTIME_BACKEND" in
  stub) ;;
  proxy)
    export FLOCI_SERVICES_BEDROCK_RUNTIME_PROXY_URL=http://127.0.0.1:11434/v1
    : "${OLLAMA_CHAT_MODEL:?Specify an installed local Ollama model}"
    if [[ "$OLLAMA_CHAT_MODEL" =~ [Cc][Ll][Oo][Uu][Dd] ]]; then exit 1; fi
    export FLOCI_SERVICES_BEDROCK_RUNTIME_PROXY_DEFAULT_MODEL="$OLLAMA_CHAT_MODEL"
    unset FLOCI_SERVICES_BEDROCK_RUNTIME_PROXY_MODEL_MAPPING FLOCI_SERVICES_BEDROCK_RUNTIME_PROXY_API_KEY
    export FLOCI_SERVICES_BEDROCK_RUNTIME_PROXY_PASSTHROUGH=false
    ;;
  *) echo 'Use Floci stub or Ollama proxy.' >&2; exit 1 ;;
esac
cd .local
exec ./floci
