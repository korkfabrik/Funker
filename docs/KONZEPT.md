# Funker: Konzept

Stand 14.12.2026. Gilt als Grundlage für die App. Änderungen hier nachtragen.

## Idee

Unterwegs Gedanken einsprechen, ohne zu tippen. Funker wandelt jede Aufnahme über Home Assistant in Text um und sammelt die Notizen als Karten. Ein Druck auf "Senden" schickt alle Notizen einer Sitzung als eine einzige Mail mit reinem Text ins Postfach. Audio wird nicht verschickt und nicht aufbewahrt.

## Ablauf

1. Großen Knopf gedrückt halten und sprechen. Loslassen beendet die Aufnahme.
2. Die App schickt das Audio an die Spracherkennung von HA (Home Assistant Cloud, also Nabu Casa).
3. Der Text erscheint als Karte. Antippen öffnet ihn zum Korrigieren. Wischen löscht.
4. Beliebig viele weitere Aufnahmen.
5. "Senden (n)" schickt eine Mail mit allen offenen Notizen. Danach wandern sie ins Archiv.

## Entscheidungen

| Thema | Entscheidung |
|---|---|
| Name, Symbol | Funker, Funkgerät "Klassisch" in Lavendel (`#D9D2F5` Grund, `#2E2463` Gerät), Vorlage `design/icon.svg` |
| Ort | PWA unter `/config/www/funker/`, Adresse `https://<ha>/local/funker/` |
| Anmeldung | HA-Login (OAuth) wie bei Merker und Essensplaner, kein Long-Lived-Token |
| Update | Wie Merker: `ha/funker_update.sh` per `shell_command`. Die GitHub-Integration meldet neue Stände, installiert wird erst per Tipp |
| Aufnahme | Gedrückt halten. Unter 1 s wird verworfen. Wegziehen und loslassen bricht ab. Höchstens 3 min, Countdown ab 2:30 |
| Oberfläche | Oben eine Zeitleiste (Uhrzeit, Punkt, Text, älteste oben). Unten eine große runde Taste, darunter Archiv und "Alle n senden" (Entwurf A mit Leiste aus 7) |
| Mikrofon | Geht erst beim Drücken auf. Die Aufnahme beginnt, sobald es läuft (Taste wird rot, kurzes Vibrieren). 15 s nach der letzten Aufnahme und im Hintergrund wieder zu. Ohne Echounterdrückung: mit ihr schaltet Chrome auf Android in den Telefonie-Modus und Musik springt vom Bluetooth-Kopfhörer auf den Lautsprecher |
| Spracherkennung | `/api/stt/<entity>` in HA, Standard `stt.home_assistant_cloud`, WAV 16 kHz mono 16 bit. Die Cloud kürzt Aufnahmen über rund 60 s ohne Fehler (Test auf Android). Darum schneidet die App schon beim Sprechen an Pausen (15 bis 40 s, höchstens 45 s) und schickt fertige Stücke sofort, 2 gleichzeitig |
| Ohne Netz | Audio bleibt in IndexedDB auf dem Gerät, bis der Text da ist. Danach wird das Audio gelöscht |
| Ablage | Eigene Local-To-do-Liste, von der App angelegt und in der App gewählt. Offen = noch nicht gesendet, erledigt = Archiv |
| Eintrag | Titel: Uhrzeit und erste Worte. Beschreibung: ganzer Text. Fälligkeit: Aufnahmezeitpunkt |
| Senden | Direkt aus der App: `notify.send_message` an die gewählte Entität. Erst nach Erfolg werden die Einträge erledigt |
| Empfänger | Bis zu drei `notify`-Entitäten mit eigenem Namen, Reihenfolge per Pfeil. Bei mehr als einem Schnellwahl über "Senden" in dieser Reihenfolge. Der erste ist vorgewählt, die Wahl merkt sich jedes Gerät |
| Android-Leiste unten | Farbe aus `manifest.json`: `theme_color` hell, `user_preferences.color_scheme_dark` dunkel. Chrome übernimmt Änderungen am Manifest erst nach bis zu einem Tag |
| Gesendet an | Beim Senden kommt der Empfänger in die Fußzeile des Eintrags (`🎙 4s · ✉ 2026-12-16 09:15:00 · Arbeit`). Im Archiv steht er als Badge unten rechts, in der Detailansicht oben mit der Sendezeit. Farbe nach Empfänger 1, 2, 3. Ältere Notizen ohne Empfänger zeigen kein Badge |
| Archiv | Eigene Adresse `#/archiv`. Die Zurück-Taste von Android führt zu den Notizen und schließt die App nicht |
| Suche im Archiv | Lupe oben rechts oder ganz oben nach unten ziehen. Jedes Wort muss im Text vorkommen. Darunter Filter nach Empfänger (Alle und jeder Name, der im Archiv vorkommt), nur wenn sich die Notizen darin unterscheiden. Schließen oder Verlassen des Archivs setzt Suche und Filter zurück |
| Rot und Rückfrage | Abmelden und Aufnahme verwerfen sind rot und fragen nach. Liste wechseln fragt nach, wenn offene Notizen da sind. Löschen per Wischen hat Rückgängig |
| Update-Hinweis | Nennt die neue Version, wie bei Merker |
| Ohne Netz | Aufnehmen geht immer. Umgewandelt wird, sobald Verbindung besteht. "Senden" ohne Netz oder während noch umgewandelt wird plant das Senden: raus geht alles, was bis dahin aufgenommen war. Der Plan lässt sich aufheben |
| Sicherung | Die Einstellungen gehören dem HA-Benutzer. Sie liegen zusätzlich als erledigter Eintrag "Funker Einstellungen · <Name>" (JSON mit Benutzer-ID) in der Liste, je Benutzer einer. Eine ältere Sicherung ohne Namen übernimmt der erste Benutzer. Die Kopie auf dem Gerät wird nie für einen anderen Benutzer hochgeladen. Fehlen sie in HA, bietet die App beim Start die Sicherung an. Außerdem als Datei sichern und laden |
| Einstellungen | Eigene Seite wie bei Merker (`#/einstellungen`): oben Verbindung, Home Assistant, Benutzer, Version. Darunter Zeilen für Notizen (Liste), Empfänger, Spracherkennung, Darstellung, Sicherung, jede mit eigener Unterseite (`#/einstellungen/<seite>`). Unten Cache leeren und Abmelden. Änderungen gelten sofort. Die Ersteinrichtung bleibt ein Fenster |
| Mail | Betreff "Sprachnotizen (n)". Je Notiz Datum, Uhrzeit, Dauer, Text. Älteste zuerst. Fußzeile mit Anzahl und Gesamtdauer |
| Archiv | Gesendete Notizen 30 Tage in der App lesbar. Die App räumt beim Öffnen selbst auf, keine Automation nötig |
| Sprache | Deutsch, sonst nach Geräteeinstellung (de und en) |
| Einstellungen | Liste, Empfänger, Spracherkennung. Gespeichert per `frontend/set_user_data`, gelten also auf allen Geräten |
| In HA anzulegen | Nur das Update (Skript, `shell_command`, Automation). Alles andere macht die App |

## Nicht in Version 1

KI-Überarbeitung des Texts (Füllwörter, Aufgaben herausziehen), Abspielen der Aufnahme.

## Mail-Beispiel

```
Betreff: Sprachnotizen (3)

14.12.2026, 08:42 (0:38)
Angebot Kältetechnik für Halle 3 nochmal mit Herrn Krause abstimmen,
Liefertermin Februar prüfen.

14.12.2026, 12:15 (1:52)
Idee für das Dashboard: PV-Überschuss oben groß anzeigen ...

14.12.2026, 17:03 (0:11)
Milch und Batterien AA kaufen.

Gesendet von Funker · 3 Notizen · 2:41 Min.
```
