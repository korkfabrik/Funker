# Funker: Regeln für Claude Code

Funker ist eine PWA für Sprachnotizen mit Home Assistant (HA). Sie liegt auf dem HA-Server unter `/config/www/funker` und ist unter `https://<ha-adresse>/local/funker/` erreichbar. Genutzt auf dem iPhone als App vom Home-Bildschirm, HA über Nabu Casa. Der Besitzer testet jede Version selbst auf dem iPhone. Alle Entscheidungen stehen in `docs/KONZEPT.md`.

## Antworten und Texte

- Immer Deutsch, knapp und direkt.
- Keine Gedankenstriche, keine Semikolons, keine Floskeln, keine Buzzwords. Gilt auch für Texte in der App.
- Höchstens eine Rückfrage, und trotzdem einen Vorschlag machen.
- Am Ende kurz sagen, was sich geändert hat und was er auf dem iPhone prüfen sollte.
- Design-Vorschläge als kleine HTML-Seite mit Varianten nebeneinander, hell und dunkel.

## Aufbau

- `app/`: die App ohne Build-Schritt, Vanilla ES-Module. Alles hier kommt 1:1 nach HA.
- `app/vendor/haws.js`: home-assistant-js-websocket (nicht anfassen).
- `app/audio.js`: Audio ohne Browser-Abhängigkeit (16 kHz, WAV, Stücke an Sprechpausen).
- `app/boot.js`: läuft vor allem anderen (Erscheinungsbild, Zoom-Sperre, Startschutz wie bei Merker).
- `app/settings-view.js`: Einstellungsseite mit Unterseiten (`#/einstellungen`, `#/einstellungen/<seite>`). Router in `app.js`, dort auch `#/archiv`.
- `app/app.js` (Oberfläche), `pipeline.js` (Aufnahme zu Text, mit Wiederholung), `ha.js`, `notes.js`, `mail.js`, `db.js`, `i18n.js` mit `locales/`. Neue Texte immer in `de.json` und `en.json`.
- `app/test.html`, `app/test.js`: Testseite für Mikrofon und Spracherkennung.
- `design/`: Symbol als SVG und `banner.html` als Vorlage für das Banner. PNGs in `app/` mit `npm run icons` erzeugen, jede Größe einzeln (iPad 152 und 167, iPhone 180, dazu 1024), nie hochskaliert.
- `scripts/`: `screenshots.cjs` (`npm run screenshots`) und `banner.cjs` (`npm run banner`) für die READMEs. Nach sichtbaren Änderungen neu erzeugen.
- `README.md` (Englisch) und `README.de.md` (Deutsch): Version oben bei jeder Erhöhung mitziehen.
- `ha/`: Update-Skript und Anleitung, wie bei Merker.
- `tests/`: `mock-ha.mjs` (nachgebauter HA-Server auf Port 8123), Browser-Tests `e2e-*.cjs`, Tests ohne Browser `*.test.mjs`.

## Bei jeder Änderung an der App

1. Version in `app/version.js` erhöhen. Fehler beheben: letzte Stelle. Neue Funktion: mittlere Stelle.
2. Tests: `npm test`. Am Ende müssen alle grün sein. Neue Funktion bekommt einen Test.
3. Committen und direkt nach `main` pushen (Freigabe des Besitzers gilt dauerhaft). Nur mit grünen Tests, denn HA meldet jeden neuen Stand von `main` und installiert ihn auf Knopfdruck.

## Technik

- Spracherkennung: `POST /api/stt/<entity>` mit Header `X-Speech-Content: format=wav; codec=pcm; sample_rate=16000; bit_rate=16; channel=1; language=de-DE` und Bearer-Token aus der Anmeldung.
- Daten nur in HA: eigene Local-To-do-Liste, Einstellungen per `frontend/set_user_data`.
- Senden über `notify.send_message`, nie die alte Aktion `notify.<name>`.
