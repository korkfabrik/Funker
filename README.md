<img src="docs/banner-en.png" alt="Funker: voice notes for Home Assistant">

# Funker

**Hold to talk voice notes for Home Assistant, sent as one email.**

Funker is a small web app (PWA) that runs directly on your Home Assistant server. Hold the button, speak, let go: Home Assistant turns it into text. At the end of the day one tap on "Send" puts all notes into one email. No app store, no extra integration, no cloud account of its own.

[Deutsche Version](README.de.md)

**Current version:** 0.12.4. Runs on Android and iPhone.

<p>
  <img src="docs/screenshots/en/main.png" width="200" alt="Open notes with recipient selection">
  <img src="docs/screenshots/en/recording.png" width="200" alt="Recording while the button is held">
  <img src="docs/screenshots/en/archive.png" width="200" alt="Archive with a badge for the recipient">
  <img src="docs/screenshots/en/search.png" width="200" alt="Archive search with recipient filter">
</p>
<p>
  <img src="docs/screenshots/en/note.png" width="200" alt="Note details with send time and recipient">
  <img src="docs/screenshots/en/settings.png" width="200" alt="Settings page">
  <img src="docs/screenshots/en/recipients.png" width="200" alt="Up to three named recipients">
  <img src="docs/screenshots/en/archive-dark.png" width="200" alt="Archive in dark mode">
</p>

## Features

- **Hold to talk:** hold the big button and speak, let go to finish. Speech recognition runs in Home Assistant (for example Home Assistant Cloud or Whisper). Long recordings are split at pauses.
- **Collect, check, send:** notes collect as a timeline. Tap one to correct the text. "Send all" puts them into one email through `notify.send_message`.
- **Up to three recipients:** give each one a name like Work or Home, pick it on the main screen with one tap and sort them in the settings. Sent notes show a small badge with the recipient, in the list and in the details.
- **Offline:** recording works without a connection. The text follows as soon as Home Assistant is reachable, and "Send later" sends by itself once it is back.
- **Archive:** sent notes stay 30 days, sorted by day. Search with the magnifier or by pulling down, filter by recipient.
- **Stored in Home Assistant:** notes live in a Local To-do list of your choice. Open items are unsent, completed items are the archive. Nothing is stored on a foreign server.
- **Settings per user:** saved with your Home Assistant user, with a backup in the notes list and as a file to download. A new device picks them up after login.
- **More:** light and dark mode, update notice with version number, test page for microphone and speech recognition (`test.html`).
- **Languages:** English and German.

## Requirements

- Home Assistant 2026.12 or newer, reachable over HTTPS (for example Home Assistant Cloud). The microphone only works over HTTPS.
- A speech to text entity in Home Assistant, for example Home Assistant Cloud.
- A notify entity that sends email, for example the SMTP integration.
- A Local To-do list for the notes. Funker can create one on first start (needs an administrator).

## Installation

### Manual

1. Download this repository ("Code", then "Download ZIP") and unpack it.
2. Copy the contents of the `app` folder to `/config/www/funker` on your Home Assistant server. If `/config/www` did not exist before, restart Home Assistant once.
3. Open `https://<your-home-assistant>/local/funker/index.html` on your phone, log in with your Home Assistant account and add it to the home screen.
4. On first start Funker asks for the notes list, a recipient and the speech recognition.

To update, replace the files. Funker shows "Version … available" and reloads on tap.

### Updates from GitHub

`ha/funker_update.sh` downloads the latest version from this repository into `/config/www/funker`. Together with the GitHub integration in Home Assistant, you get a notification for every new commit on `main` and install it with a tap. Nothing is installed without you. Step by step guide (German): [ha/EINRICHTEN.md](ha/EINRICHTEN.md). The short version:

```yaml
# configuration.yaml
shell_command:
  funker_update: "sh /config/scripts/funker_update.sh"
```

Then call `shell_command.funker_update` from a script or a button.

## Privacy

- Funker talks only to your Home Assistant: WebSocket API, speech recognition (`/api/stt`) and notify. It makes no other network requests.
- Login uses the regular Home Assistant login. The token stays on the device.
- Recordings stay on the device until Home Assistant has turned them into text.
- Files under `/local/` are served without login. Anyone who can reach your Home Assistant can load the app files, but not your notes.

## Development

Plain ES modules, no framework, no build step. Everything in `app/` is copied as is.

```bash
npm install
npm test
npm run screenshots
npm run banner
```

- `app/`: the app
- `tests/`: mock Home Assistant server (`mock-ha.mjs`), browser tests (`e2e-*.cjs`) with a simulated microphone in Chromium, tests without a browser (`*.test.mjs`)
- `scripts/`: screenshots and banner for this README
- `design/`: icon and banner template
- `ha/`: update script for Home Assistant
- `docs/KONZEPT.md`: all decisions (German), `docs/TESTSEITE.md`: test page (German)
- `CLAUDE.md`: rules for working on Funker with Claude Code. Funker is developed with AI assistance.

## License

[MIT](LICENSE). Includes [home-assistant-js-websocket](https://github.com/home-assistant/home-assistant-js-websocket) under the Apache License 2.0 (`app/vendor/`).
