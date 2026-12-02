#!/usr/bin/env bash
# Shared runtime bootstrap for the Linux lifecycle entry points.
unfold_find_python() {
  local candidate
  for candidate in python3 python3.14 python3.13 python3.12 python3.11; do
    if command -v "$candidate" >/dev/null 2>&1 && "$candidate" -c 'import sys; sys.exit(sys.version_info < (3, 11))' 2>/dev/null; then
      UNFOLD_PYTHON="$(command -v "$candidate")"
      return 0
    fi
  done
  return 1
}

unfold_ensure_python() {
  if unfold_find_python; then return; fi
  local argument
  for argument in "$@"; do
    if [[ "$argument" == --no-install-deps || "$argument" == --dry-run ]]; then
      echo 'Python 3.11+ is required to run this command; automatic installation is disabled by the supplied flag.' >&2
      return 1
    fi
  done
  if [[ ${EUID} -ne 0 ]] || ! command -v apt-get >/dev/null 2>&1; then
    echo 'Python 3.11+ is required. Install it, or run as root on Debian/Ubuntu for automatic installation.' >&2
    return 1
  fi
  echo 'Installing Python for deployment and the build worker (standard library only)...'
  apt-get update
  apt-get install -y python3 ca-certificates
  if unfold_find_python; then return; fi
  # Older distributions may offer a versioned interpreter alongside python3.
  local version
  for version in 3.14 3.13 3.12 3.11; do
    if apt-cache show "python${version}" >/dev/null 2>&1; then
      apt-get install -y "python${version}"
      if unfold_find_python; then return; fi
    fi
  done
  echo 'The configured package repositories do not provide Python 3.11+. Install a supported interpreter and rerun this command.' >&2
  return 1
}

unfold_ensure_python "$@"
