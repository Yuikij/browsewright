#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DEFAULT_VERSION="$(node -p "require('${ROOT_DIR}/package.json').version" 2>/dev/null || echo "0.12.1")"
VERSION="${1:-$DEFAULT_VERSION}"
URL="https://github.com/Yuikij/browsewright/releases/download/v${VERSION}/browsewright-runner-${VERSION}.tar.gz"

echo "Checking $URL"
curl -fsSI "$URL"
