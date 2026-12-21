#!/bin/sh
# Docker creates a missing ./data as root; the api runs as the unprivileged node user. Started as
# root, fix the folder's owner once and drop to node.
set -e
if [ "$(id -u)" = "0" ]; then
  mkdir -p "$DATA_DIR"
  [ "$(stat -c %u "$DATA_DIR")" = "1000" ] || chown -R node:node "$DATA_DIR"
  exec su-exec node "$@"
fi
exec "$@"
