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
| 🚨 **Air raid alerts** | Red island glow, start and all-clear notifications, alert duration for the chosen region (data from alerts.in.ua) |
| 📋 **Clipboard** | History of copied text, pinning, copy again with one click (off by default) |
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

### Air raid alerts
Settings → **Alert**: choose your region — nothing else to set up. You can also narrow it to your district, add up to five more places (your parents' region, say) and choose how to handle the yellow level, a preliminary threat. Atoll is not a replacement for official warnings: data may be delayed.

The map button in the expanded island shows every region, district and community under alert; the older the alert, the darker the colour. You can pick your region there too. Borders: Kartographia via [OCHA](https://data.humdata.org/dataset/cod-ab-ukr), CC BY-IGO, simplified.

### Telegram
Settings → **Telegram** has a step-by-step guide: create an API ID and API hash at [my.telegram.org](https://my.telegram.org), paste them and sign in with your phone number. The island appears in Telegram → Devices as **Atoll**; you can end the session at any time.

## Privacy

**What stays on your computer.** Everything lives in `%APPDATA%\MyLand`: settings, notification history, and caches of icons, calendars, lyrics and exchange rates. The Telegram session, API keys and the clipboard history (if you turned it on) are stored **encrypted** (Windows DPAPI) and tied to your Windows account.

**Where Atoll connects.** Nowhere else:

| Service | What it receives | When | How to turn off |
|---|---|---|---|
| [Open-Meteo](https://open-meteo.com) | coordinates of the chosen city; the text you type into city search | every 15 min (configurable) | Weather → “Show weather” |
| iTunes Search (Apple) | track title and artist | when the player doesn't provide cover art | Appearance → “Look up cover art online” |
| [LRCLIB](https://lrclib.net) | track title, artist, album and duration | when the track changes | Widgets → “Find song lyrics” |
| [NBU](https://bank.gov.ua) | only a request for official rates | hourly | Widgets → “Exchange rates” |
| Atoll alert server (Cloudflare), data from [alerts.in.ua](https://alerts.in.ua) | only the request; like any website, it sees your IP address; the region is not sent — Atoll filters it itself | a constant connection while watching is on | off by default; Alert → “Watch for alerts” |
| your calendars (Google, Outlook, iCloud) | a request to your iCal link | every 15 min | Calendar → remove the subscription |
| GitHub | a request for the list of versions | at startup | — |
| Telegram servers | like any Telegram client | if you connected Telegram directly | Telegram → “Sign out of Telegram” |

**What Atoll reads locally and never sends anywhere:**
- Windows notifications, to show them in the island;
- the Windows microphone and camera access log (app names only);
- the download history of Chromium-based browsers (the `History` file, downloads table only), to show percentage and time left;
- the clipboard: images for the screenshot widget, text only if clipboard history is on (off by default). Content that password managers mark as private is never saved.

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
| `services/calendar-service.js` | iCal subscriptions, reminders, event alerts |
| `services/widgets.js` | lyrics, screenshots, mic/camera, Bluetooth, volume OSD, NBU exchange rates |
| `services/native-bridge.js` | PowerShell process that talks to Windows |
| `services/air-alert.js` | air raid alerts (alerts.in.ua) |
| `server/alerts/` | proxy server for alerts (Cloudflare Worker), not part of the app |
| `services/clipboard-history.js` | clipboard history |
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

MIT © 2026 Codmlifer
