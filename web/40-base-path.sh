#!/bin/sh
# Serves the app at BASE_PATH ("/health") or at the root: the files appear under that path, and
# index.html's <base href> tells the app (and its router) where it lives.
set -e
rm -rf /srv/www
if [ -n "$BASE_PATH" ]; then
  mkdir -p "/srv/www$(dirname "$BASE_PATH")"
  ln -s /srv/app "/srv/www$BASE_PATH"
else
  ln -s /srv/app /srv/www
fi
sed "s#<base href=\"[^\"]*\" />#<base href=\"$BASE_PATH/\" />#" /srv/app/index.html.orig > /srv/app/index.html
