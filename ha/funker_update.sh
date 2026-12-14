#!/bin/sh
# Holt die neueste Version von Funker aus GitHub (Branch main) nach /config/www/funker.
# Aufgerufen über shell_command.funker_update. Liegt in Home Assistant unter /config/scripts/funker_update.sh.
# Öffentliches Repository: kein Token nötig. Privates Repository: GitHub-Token (nur Lesen, nur dieses Repository)
# allein in /config/.funker_github_token.
# Die vorige Version bleibt als /config/funker_backup liegen (zum Zurückholen von Hand).
set -eu
REPO="korkfabrik/funker"
BRANCH="main"
TOKEN_FILE="/config/.funker_github_token"
TARGET="/config/www/funker"
BACKUP="/config/funker_backup"
WORK="/tmp/funker_update"

TOKEN=""
[ -s "$TOKEN_FILE" ] && TOKEN=$(tr -d ' \r\n' < "$TOKEN_FILE")
URL="https://api.github.com/repos/$REPO/tarball/$BRANCH"

rm -rf "$WORK"
mkdir -p "$WORK/src"
if command -v curl >/dev/null 2>&1; then
  if [ -n "$TOKEN" ]; then
    curl -sSfL -H "Authorization: Bearer $TOKEN" -H "Accept: application/vnd.github+json" -o "$WORK/src.tar.gz" "$URL"
  else
    curl -sSfL -H "Accept: application/vnd.github+json" -o "$WORK/src.tar.gz" "$URL"
  fi
elif [ -n "$TOKEN" ]; then
  wget -q --header="Authorization: Bearer $TOKEN" --header="Accept: application/vnd.github+json" -O "$WORK/src.tar.gz" "$URL"
else
  wget -q --header="Accept: application/vnd.github+json" -O "$WORK/src.tar.gz" "$URL"
fi
tar -xzf "$WORK/src.tar.gz" -C "$WORK/src"
SRC=$(find "$WORK/src" -mindepth 1 -maxdepth 1 -type d | head -n 1)
[ -f "$SRC/app/version.js" ] && { [ -f "$SRC/app/index.html" ] || [ -f "$SRC/app/test.html" ]; } || { echo "Download unvollständig: app/version.js oder die Startseite fehlt"; exit 1; }
VERSION=$(sed -n "s/.*APP_VERSION = '\([^']*\)'.*/\1/p" "$SRC/app/version.js")

# Erst komplett daneben kopieren, dann austauschen: die App ist nie halb aktualisiert
mkdir -p "$(dirname "$TARGET")"
rm -rf "$TARGET.new"
cp -r "$SRC/app" "$TARGET.new"
rm -rf "$BACKUP"
[ -d "$TARGET" ] && mv "$TARGET" "$BACKUP"
mv "$TARGET.new" "$TARGET"
rm -rf "$WORK"
echo "Funker $VERSION installiert"
