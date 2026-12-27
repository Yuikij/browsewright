#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_DIR="${BROWSEWRIGHT_APP_DIR:-$ROOT_DIR}"
NODE_BIN="${NODE_BIN:-node}"
OS="$(uname -s)"
if [ -n "${BROWSEWRIGHT_CONFIG_FILE:-}" ]; then
  CONFIG_FILE="$BROWSEWRIGHT_CONFIG_FILE"
elif [ -n "${BROWSEWRIGHT_CONFIG_DIR:-}" ]; then
  CONFIG_FILE="$BROWSEWRIGHT_CONFIG_DIR/runner.env"
elif [ "$OS" = "Linux" ] && [ -f "/etc/browsewright/runner.env" ]; then
  CONFIG_FILE="/etc/browsewright/runner.env"
else
  CONFIG_FILE="$HOME/.browsewright/runner.env"
fi

# Parse KEY=VALUE safely without executing the file or expanding $ in secrets.
if [ -f "$CONFIG_FILE" ]; then
  while IFS= read -r raw_line || [ -n "$raw_line" ]; do
    line="${raw_line%$'\r'}"
    case "$line" in
      ""|"#"*) continue ;;
    esac
    case "$line" in
      *=*)
        key="${line%%=*}"
        val="${line#*=}"
        key="$(printf '%s' "$key" | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')"
        case "$key" in
          [A-Za-z_][A-Za-z0-9_]*)
            # Strip optional matching single/double quotes
            if [ "${#val}" -ge 2 ]; then
              case "$val" in
                \"*\") val="${val#\"}"; val="${val%\"}" ;;
                \'*\') val="${val#\'}"; val="${val%\'}" ;;
              esac
            fi
            export "$key=$val"
            ;;
        esac
        ;;
    esac
  done < "$CONFIG_FILE"
fi

export NODE_ENV="${NODE_ENV:-production}"
export PORT="${PORT:-8787}"
export DATA_DIR="${DATA_DIR:-$ROOT_DIR/data}"
export APP_ORIGIN="${APP_ORIGIN:-http://localhost:${PORT}}"

if [ -z "${DISPLAY:-}" ] && command -v xvfb-run >/dev/null 2>&1; then
  exec xvfb-run -a --server-args="-screen 0 1920x1080x24" "$NODE_BIN" "$APP_DIR/apps/server/dist/index.js"
fi

exec "$NODE_BIN" "$APP_DIR/apps/server/dist/index.js"
