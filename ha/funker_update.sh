#!/bin/sh
# Holt die neueste Version von Funker aus GitHub (Branch main) nach /config/www/funker.
# Aufgerufen über shell_command.funker_update. Liegt in Home Assistant unter /config/scripts/funker_update.sh.
# Öffentliches Repository: kein Token nötig. Privates Repository: GitHub-Token (nur Lesen, nur dieses Repository)
# allein in /config/.funker_github_token.
# Die vorige Version bleibt als /config/funker_backup liegen (zum Zurückholen von Hand).
# Die Variablen mit UPD_ davor sind nur für die Tests gedacht.
set -eu
REPO="korkfabrik/funker"
BRANCH="main"
TOKEN_FILE="${UPD_TOKEN_FILE:-/config/.funker_github_token}"
TARGET="${UPD_TARGET:-/config/www/funker}"
BACKUP="${UPD_BACKUP:-/config/funker_backup}"
WORK="${UPD_WORK:-/tmp/funker_update}"

TOKEN=""
[ -s "$TOKEN_FILE" ] && TOKEN=$(tr -d ' \r\n' < "$TOKEN_FILE")
URL="${UPD_URL:-https://api.github.com/repos/$REPO/tarball/$BRANCH}"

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
APP="$SRC/app"
[ -f "$APP/sw.js" ] && [ -f "$APP/index.html" ] && [ -f "$APP/version.js" ] || { rm -rf "$WORK"; echo "Download unvollständig: sw.js, index.html oder version.js fehlt" >&2; exit 1; }
VERSION=$(sed -n "s/^const CACHE_VERSION = '\([^']*\)'.*/\1/p" "$APP/sw.js")
APPV=$(sed -n "s/.*APP_VERSION = '\([^']*\)'.*/\1/p" "$APP/version.js")
# Beide Nummern müssen gleich sein, sonst bleibt das Handy auf dem alten Cache
[ -n "$VERSION" ] && [ "$VERSION" = "$APPV" ] || { rm -rf "$WORK"; echo "Version passt nicht: version.js=$APPV sw.js=$VERSION. Nichts geändert." >&2; exit 1; }

# Nichts Neues (z. B. Commit nur an der Anleitung oder Knopf zweimal gedrückt): App und Sicherung bleiben, wie sie sind
if [ -d "$TARGET" ] && diff -r "$APP" "$TARGET" >/dev/null 2>&1; then
  rm -rf "$WORK"
  echo "Funker $VERSION ist schon installiert"
  exit 0
fi
INSTALLED=$(sed -n "s/^const CACHE_VERSION = '\([^']*\)'.*/\1/p" "$TARGET/sw.js" 2>/dev/null || true)

# Erst komplett daneben kopieren, dann austauschen: die App ist nie halb aktualisiert
mkdir -p "$(dirname "$TARGET")"
rm -rf "$TARGET.new"
cp -r "$APP" "$TARGET.new"
# Die Sicherung hält immer eine andere Version als die installierte. Gleiche Nummer: vorhandene Sicherung behalten.
if [ "$INSTALLED" = "$VERSION" ] && [ -d "$BACKUP" ]; then
  rm -rf "$TARGET"
else
  rm -rf "$BACKUP"
  [ ! -d "$TARGET" ] || mv "$TARGET" "$BACKUP"
fi
mv "$TARGET.new" "$TARGET"
rm -rf "$WORK"
echo "Funker $VERSION installiert"
