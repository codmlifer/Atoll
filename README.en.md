<p align="center">
  <img src="assets/icon512.png" width="112" alt="Atoll">
</p>

<h1 align="center">Atoll</h1>

<p align="center">
  A Dynamic Island for Windows: music, weather, notifications, Telegram and your favorite apps — in one island at the top of the screen.
</p>

<p align="center">
  <a href="README.md">Українська</a> · <a href="README.ru.md">Русский</a> · <b>English</b>
</p>

<p align="center">
  <a href="https://github.com/codmlifer/Atoll/releases/latest"><b>⬇ Download the latest version</b></a>
</p>

---

## Features

| | |
|---|---|
| 🎵 **Music** | Control any Windows player (Spotify, browsers, Media Player…): play/pause, skip, cover art, progress, **volume control** for the app or the whole system |
| 🎨 **Music-reactive style** | The island's background and accent take colors from the cover; the glow pulses with the genre or mood |
| 🌤️ **Weather & time** | Weather for your city, clock and date |
| ⌨️ **Language & Caps Lock** | Current keyboard layout, ⇪ Caps Lock badge and a hint on every switch |
| 🔔 **Notifications** | Windows notifications appear in the island, with a history grouped by app and an unread counter |
| 📅 **Calendar** | Events from Google, Outlook or iCloud, reminders with a “Join” button (Meet, Zoom, Teams), your own reminders |
| 🎤 **Lyrics** | Time-synced lyrics from LRCLIB: a line in the collapsed island and the full text |
| 🧩 **Widgets** | Screenshots, microphone and camera, Bluetooth with battery, volume/brightness indicator, NBU exchange rates |
| ⬇️ **Downloads** | Browser download progress, plus “Open” / “Folder” buttons when done |
| ✈️ **Telegram direct** | Instant messages with avatars, replies, read receipts, incoming calls |
| 🚀 **Favorite apps** | App tiles in the island, launch with one click; add from the Start menu or by drag-and-drop |
| 🖥️ **Multiple displays** | Choose the screen, top offset, always on top |
| 🌐 **Three languages** | Ukrainian, Russian, English |
| 🔄 **Updates** | Checked on every launch, with a “What's new” window |

## Installation

1. Download `Atoll-Setup-x.y.z.exe` from the [Releases](https://github.com/codmlifer/Atoll/releases/latest) page.
2. Run the installer. If Windows SmartScreen shows a warning, click **“More info” → “Run anyway”** (the installer is not code-signed yet).
3. Atoll appears at the top of the screen and in the tray. Updates install automatically.

**Requirements:** Windows 10 or 11, 64-bit.

## Getting started

- **Hover** over the island to expand it.
- **Right-click** the island or click the tray icon to open settings.
- **Volume:** the speaker button next to the music controls, or the mouse wheel over the music block.
- **Favorite apps:** the tiles button in the expanded island. Add apps in Settings → “Startup”, or just drag a shortcut onto the island.

### Windows notifications
Turn on *Settings → Privacy & security → Notifications → access for desktop apps*. To stop Windows showing its own banners, enable **Do not disturb** (Win+N) — the island will still show everything.

### Telegram
Settings → **Telegram** has a step-by-step guide: create an API ID and API hash at [my.telegram.org](https://my.telegram.org), paste them and sign in with your phone number. The island appears in Telegram → Devices as **Atoll**; you can end the session at any time.

## Privacy

- Settings, notification history and the icon cache live in `%APPDATA%\MyLand`.
- The Telegram session and API keys are stored **encrypted** (Windows DPAPI) on this computer only.
- Network requests: [Open-Meteo](https://open-meteo.com) (weather), iTunes Search (cover art when the player doesn't provide it — can be turned off), GitHub (updates), Telegram servers (if connected).

## For developers

```bash
npm install
npm start            # run in development mode
npm run dist         # installer in dist/ (Windows)
npm run dist:nowine  # the same on Linux/macOS without Wine
```

| File | Purpose |
|---|---|
| `main.js` | main process: windows, tray, settings, notifications, updates |
| `tg.js` | direct Telegram connection (GramJS) |
| `updater.js` | updates from GitHub Releases |
| `calendar.js` | iCal parsing and recurring events |
| `downloads.js` | browser download watcher |
| `native/bridge.ps1` | bridge to Windows: media, volume, layout, Caps Lock, notifications |
| `native/icons.ps1` | real app icons |
| `src/` | island and settings UI, themes, translations |
| `build/` | build and release-notes scripts |

How to publish new versions: **[RELEASING.md](RELEASING.md)** (in Ukrainian). Change history: **[CHANGELOG.md](CHANGELOG.md)**.

## Credits

[Electron](https://www.electronjs.org) · [GramJS](https://gram.js.org) · [electron-builder / electron-updater](https://github.com/electron-userland/electron-builder) · Weather data by [Open-Meteo.com](https://open-meteo.com) (CC BY 4.0)

## License

MIT © 2026 Volodya
