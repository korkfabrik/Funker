# Funker

<img src="docs/icon.svg" width="96" align="right" alt="">

Sprachnotizen für Home Assistant. Gedrückt halten, sprechen, loslassen: Home Assistant macht Text daraus. Am Ende einer Sitzung schickt ein Druck auf "Senden" alle Notizen als eine Mail ins Postfach.

Läuft als Web-App (PWA) direkt aus Home Assistant, ohne App Store und ohne eigene Integration.

**Stand:** Version 0.11.1. Aufnehmen, Text prüfen, gesammelt senden, Archiv. Läuft auf Android und iPhone. Die Testseite liegt weiter unter `test.html`.

- Konzept: [docs/KONZEPT.md](docs/KONZEPT.md)
- Einrichten in Home Assistant: [ha/EINRICHTEN.md](ha/EINRICHTEN.md)
- Testseite: [docs/TESTSEITE.md](docs/TESTSEITE.md)

## Voraussetzungen

- Home Assistant 2026.12 oder neuer, von außen per HTTPS erreichbar (zum Beispiel Nabu Casa)
- Eine Spracherkennung in HA, zum Beispiel Home Assistant Cloud
- Eine Benachrichtigung, die Mails schickt, zum Beispiel die SMTP-Integration mit einem Empfänger

## Entwicklung

```bash
npm install
npm test
```

Die Tests laufen gegen einen nachgebauten HA-Server (`tests/mock-ha.mjs`) mit simuliertem Mikrofon in Chromium.
