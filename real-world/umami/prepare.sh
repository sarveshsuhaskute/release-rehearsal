#!/bin/sh
# Downloads two real releases of Umami (MIT licence), builds both and writes their database files.
# Everything goes to real-world/umami/build, which is not part of this repository.
# Needs about 3 GB of disk space and 5 to 10 minutes.
set -eu
cd "$(dirname "$0")"
mkdir -p build && cd build
touch .metadata_never_index # keeps macOS from indexing the packages

# Umami reports its version to its makers after a build and looks for updates. Both are switched off.
export DISABLE_TELEMETRY=1 NEXT_TELEMETRY_DISABLED=1 COREPACK_ENABLE_DOWNLOAD_PROMPT=0
export HUSKY=0 DATABASE_TYPE=postgresql DATABASE_URL=postgresql://not:used@127.0.0.1:1/during_build

fetch() { # tag, commit
  [ -d "$1" ] || git -c advice.detachedHead=false clone -q --depth 1 --branch "$1" https://github.com/umami-software/umami.git "$1"
  test "$(git -C "$1" rev-parse HEAD)" = "$2" || { echo "$1 is not the expected commit $2"; exit 1; }
}

build() { # folder, package manager. Install scripts are skipped; the geo database is not downloaded.
  [ -f "$1/.next/BUILD_ID" ] && { echo "$1 is already built"; return; }
  echo "Building $1 ..."
  ( cd "$1"
    corepack "$2" install --frozen-lockfile --ignore-scripts
    export PATH="$PWD/node_modules/.bin:$PATH"
    node scripts/copy-db-files.js
    prisma generate
    rollup -c rollup.tracker.config.mjs
    next build
  ) > "$1.log" 2>&1 || { tail -40 "$1.log"; exit 1; }
}

fetch v2.17.0 38ab6851435322495a67068d7c798a92be1fef66
fetch v2.18.0 1552a3f2f15eccb75b7e31d1fe240ee802b35146
build v2.17.0 yarn@1.22.22
build v2.18.0 pnpm@10.11.0

# The database before the release is the result of the migrations that v2.17.0 already has.
mkdir -p db
for m in v2.17.0/db/postgresql/migrations/*/migration.sql; do cat "$m"; printf '\n;\n'; done > db/schema.sql
# The migrations of the release itself, unchanged.
for m in 08_add_utm_clid 09_update_hostname_region 10_add_distinct_id; do
  cp "v2.18.0/db/postgresql/migrations/$m/migration.sql" "db/$m.sql"
done
echo "Ready: rehearse run real-world/umami/rehearsal.yaml"
