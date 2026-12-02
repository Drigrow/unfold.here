#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd -- "$(dirname -- "$(readlink -f -- "${BASH_SOURCE[0]}")")" && pwd)"
source "$ROOT/deploy/python.sh"
exec "$UNFOLD_PYTHON" "$ROOT/deploy/manage.py" uninstall "$@"
