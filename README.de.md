<img src="docs/banner-de.png" alt="Funker: Sprachnotizen für Home Assistant">

# Funker

**Sprachnotizen für Home Assistant, gesammelt als eine Mail.**

Funker ist eine kleine Web-App (PWA), die direkt auf deinem Home-Assistant-Server läuft. Knopf gedrückt halten, sprechen, loslassen: Home Assistant macht Text daraus. Am Ende des Tages schickt ein Druck auf "Senden" alle Notizen als eine Mail. Kein App Store, keine eigene Integration, kein eigenes Cloud-Konto.

[English version](README.md)

**Stand:** Version 0.12.4. Läuft auf Android und iPhone.

<p>
  <img src="docs/screenshots/de/main.png" width="200" alt="Offene Notizen mit Auswahl des Empfängers">
  <img src="docs/screenshots/de/recording.png" width="200" alt="Aufnahme, solange der Knopf gehalten wird">
  <img src="docs/screenshots/de/archive.png" width="200" alt="Archiv mit Badge für den Empfänger">
  <img src="docs/screenshots/de/search.png" width="200" alt="Suche im Archiv mit Filter nach Empfänger">
</p>
<p>
  <img src="docs/screenshots/de/note.png" width="200" alt="Notiz mit Sendezeit und Empfänger">
  <img src="docs/screenshots/de/settings.png" width="200" alt="Einstellungen">
  <img src="docs/screenshots/de/recipients.png" width="200" alt="Bis zu drei Empfänger mit Namen">
  <img src="docs/screenshots/de/archive-dark.png" width="200" alt="Archiv im Dunkelmodus">
</p>

## Funktionen

- **Gedrückt halten und sprechen:** Loslassen beendet die Aufnahme. Die Spracherkennung läuft in Home Assistant (zum Beispiel Home Assistant Cloud oder Whisper). Lange Aufnahmen werden an Sprechpausen geteilt.
- **Sammeln, prüfen, senden:** Die Notizen stehen als Zeitleiste untereinander. Antippen öffnet den Text zum Korrigieren. "Alle senden" schickt sie als eine Mail über `notify.send_message`.
- **Bis zu drei Empfänger:** jeder mit eigenem Namen wie Arbeit oder Privat, auf der Startseite mit einem Tipp gewählt und in den Einstellungen sortierbar. Gesendete Notizen tragen ein kleines Badge mit dem Empfänger, in der Liste und in der Detailansicht.
- **Ohne Netz:** Aufnehmen geht auch offline. Der Text folgt, sobald Home Assistant erreichbar ist. "Später senden" schickt von selbst, wenn die Verbindung wieder da ist.
- **Archiv:** Gesendete Notizen bleiben 30 Tage, sortiert nach Tag. Suche über die Lupe oder durch Ziehen nach unten, Filter nach Empfänger.
- **Gespeichert in Home Assistant:** Die Notizen liegen in einer Local-To-do-Liste deiner Wahl. Offen heißt ungesendet, erledigt heißt Archiv. Nichts liegt auf fremden Servern.
- **Einstellungen pro Benutzer:** gespeichert beim Home-Assistant-Benutzer, mit Sicherung in der Notizliste und als Datei zum Herunterladen. Ein neues Gerät übernimmt sie nach der Anmeldung.
- **Außerdem:** hell und dunkel, Update-Hinweis mit Versionsnummer, Testseite für Mikrofon und Spracherkennung (`test.html`).
- **Sprachen:** Deutsch und Englisch.

## Voraussetzungen

- Home Assistant 2026.12 oder neuer, per HTTPS erreichbar (zum Beispiel Nabu Casa). Das Mikrofon geht nur über HTTPS.
- Eine Spracherkennung in Home Assistant, zum Beispiel Home Assistant Cloud.
- Eine Benachrichtigung, die Mails schickt, zum Beispiel die SMTP-Integration.
- Eine Local-To-do-Liste für die Notizen. Funker kann sie beim ersten Start anlegen (braucht einen Administrator).

## Installation

### Von Hand

1. Dieses Repository herunterladen ("Code", dann "Download ZIP") und entpacken.
2. Den Inhalt des Ordners `app` nach `/config/www/funker` auf den Home-Assistant-Server kopieren. Gab es `/config/www` vorher nicht, Home Assistant einmal neu starten.
3. Auf dem Handy `https://<deine-ha-adresse>/local/funker/index.html` öffnen, mit dem Home-Assistant-Konto anmelden und zum Home-Bildschirm hinzufügen.
4. Beim ersten Start fragt Funker nach der Notizliste, einem Empfänger und der Spracherkennung.

Zum Aktualisieren die Dateien ersetzen. Funker zeigt "Version … verfügbar" und lädt per Tipp neu.

### Updates von GitHub

`ha/funker_update.sh` holt die neueste Version aus diesem Repository nach `/config/www/funker`. Zusammen mit der GitHub-Integration in Home Assistant bekommst du bei jedem neuen Commit auf `main` eine Nachricht und installierst ihn per Tipp. Ohne dich ändert sich nichts. Schritt für Schritt: [ha/EINRICHTEN.md](ha/EINRICHTEN.md). Kurz:

```yaml
# configuration.yaml
shell_command:
  funker_update: "sh /config/scripts/funker_update.sh"
```

Dann `shell_command.funker_update` aus einem Skript oder per Knopf aufrufen.

## Datenschutz

- Funker spricht nur mit deinem Home Assistant: WebSocket-API, Spracherkennung (`/api/stt`) und Benachrichtigung. Sonst keine Anfragen ins Netz.
- Anmeldung über die normale Home-Assistant-Anmeldung. Der Token bleibt auf dem Gerät.
- Aufnahmen bleiben auf dem Gerät, bis Home Assistant Text daraus gemacht hat.
- Dateien unter `/local/` liefert Home Assistant ohne Anmeldung aus. Wer deinen Home Assistant erreicht, kann die App-Dateien laden, aber nicht deine Notizen.

## Entwicklung

Reine ES-Module, kein Framework, kein Build-Schritt. Alles in `app/` wird 1:1 kopiert.

```bash
npm install
npm test
npm run screenshots
npm run banner
```

- `app/`: die App
- `tests/`: nachgebauter Home-Assistant-Server (`mock-ha.mjs`), Browser-Tests (`e2e-*.cjs`) mit simuliertem Mikrofon in Chromium, Tests ohne Browser (`*.test.mjs`)
- `scripts/`: Screenshots und Banner für diese README
- `design/`: Symbol und Banner-Vorlage
- `ha/`: Update-Skript für Home Assistant
- Konzept: [docs/KONZEPT.md](docs/KONZEPT.md), Testseite: [docs/TESTSEITE.md](docs/TESTSEITE.md)
- `CLAUDE.md`: Regeln für die Arbeit an Funker mit Claude Code. Funker entsteht mit KI-Unterstützung.

## Lizenz

[MIT](LICENSE). Enthält [home-assistant-js-websocket](https://github.com/home-assistant/home-assistant-js-websocket) unter der Apache License 2.0 (`app/vendor/`).
