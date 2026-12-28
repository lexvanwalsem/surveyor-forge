#!/usr/bin/env sh
set -eu
DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
cd "$DIR"
if [ ! -f "packages/cli/dist/src/bin.js" ]; then
  echo "Building Surveyor Forge..."
  npm run build
fi
exec node packages/cli/dist/src/bin.js studio "$@"
