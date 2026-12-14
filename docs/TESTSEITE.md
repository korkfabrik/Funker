# Testseite

`https://<ha>/local/funker/test.html`

Prüft vor dem Bau der App, was nur auf dem echten iPhone geht.

## Ablauf

1. In Safari öffnen und mit dem HA-Konto anmelden. Bei "Verbindung" muss "verbunden" stehen.
2. Bei "Spracherkennung" ist Home Assistant Cloud und de-DE gewählt.
3. "Mikrofon öffnen" tippen und erlauben.
4. Den großen Knopf gedrückt halten, sprechen, loslassen. Danach "Alle drei Wege testen".
5. Das bitte mit drei Längen machen:
   - kurz, etwa 15 Sekunden
   - etwa 90 Sekunden, mit normalen Sprechpausen
   - etwa 4 Minuten
6. Dasselbe einmal als App vom Home-Bildschirm (Teilen → "Zum Home-Bildschirm", dann von dort öffnen). Dabei auf die Mikrofon-Abfrage achten: kommt sie jedes Mal oder nur einmal?
7. Einmal während der Aufnahme kurz die App wechseln. Der Bericht sagt, ob iOS das Mikrofon beendet hat.
8. "Bericht kopieren" und an Claude schicken.

## Die drei Wege

- **A am Stück**: die ganze Aufnahme in einem Aufruf.
- **B feste Stücke**: alle 50 Sekunden geschnitten, auch mitten im Wort.
- **C an Sprechpausen**: an der längsten Pause zwischen 15 und 45 Sekunden geschnitten.

Daraus wird entschieden, wie die App lange Notizen schickt. Erwartung: A scheitert oder schneidet ab über etwa 60 Sekunden, C liefert den vollständigen Text.
