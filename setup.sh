#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd -- "$(dirname -- "$(readlink -f -- "${BASH_SOURCE[0]}")")" && pwd)"
if ! command -v python3 >/dev/null 2>&1; then
  if [[ ${EUID} -ne 0 ]] || ! command -v apt-get >/dev/null 2>&1; then
    echo 'Install Python 3, then run setup.sh again.' >&2; exit 1
  fi
  apt-get update
  apt-get install -y python3
fi
exec python3 "$ROOT/deploy/manage.py" setup "$@"
