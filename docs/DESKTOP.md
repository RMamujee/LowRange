# Desktop build (developers)

LowRange is played in the browser at https://lowrange.vercel.app. The repo also has an Electron shell that
packages the same build as an offline Windows desktop app. These are the notes for building and testing it;
nothing here is published as a download.

## Build and run

You need Node.js 20+; the Windows packages must be built on Windows.

```bash
npm install
npm run desktop        # build, then run the desktop app from source (Electron)
npm run dist:win       # build the installer and the portable exe into release/
npm run smoke:desktop  # launch the desktop app, wait for the game, screenshot to test/shots/
node test/desktop-smoke.mjs --packaged   # same, against release/win-unpacked/LowRange.exe
npm run icon           # regenerate build/icon.ico and build/icon.png (scripts/make-icon.mjs)
```

The first `dist:win` downloads the Electron runtime and the NSIS installer tools into electron-builder's cache.

`dist:win` makes two files in `release/`:

| File | What it is |
|---|---|
| `LowRange-Setup-<version>.exe` | Installer. Installs for the current user only (no admin), lets you choose the folder, adds Desktop and Start Menu shortcuts, uninstalls from *Settings > Apps*. |
| `LowRange-<version>-portable.exe` | Portable. One file, nothing installed; starts a little slower because it unpacks itself on each launch. |

The builds are not code-signed, so Windows SmartScreen shows *Windows protected your PC* / *Unknown publisher* on
the first launch (*More info*, then *Run anyway*).

## How the shell works

The desktop shell is in `electron/`. `main.cjs` serves `dist/` over a private `app://lowrange` scheme with a strict
Content-Security-Policy, and `preload.cjs` exposes a small `window.lowrange` API (version, platform, fullscreen,
quit). The page is sandboxed and context-isolated with no Node access, and it can't navigate away or open windows.
Allow-listed links (GitHub, three.js, Rapier) open in the system browser.

Network: everything, the physics WASM included, ships inside the app, and there is no telemetry or auto-update.
The only connections are for multiplayer: while the player is in a room the shell lets out WebSockets to the relays
listed in `electron/relays.json` (nothing else), plus WebRTC to the other players; leaving the room shuts them off
again (`node test/electron-policy.mjs`, `node test/net_desktop.mjs`).

## Desktop keys

F11 or Alt+Enter toggles fullscreen. F10 opens Settings (graphics, look, volumes, mute, fullscreen, FPS counter). Esc opens
the menu, as in the browser, and never drops out of fullscreen. The menu has Settings and Quit buttons. The
window's size, position and fullscreen state are remembered between launches.

## Where saves live

Settings, best times and garage builds are in the app's local storage under `%APPDATA%\LowRange\` (the
`Local Storage` folder); the window position is in `%APPDATA%\LowRange\window-state.json`. The installer and the
portable exe share that folder. Uninstalling keeps it; delete the folder to reset everything. The browser version
keeps its own saves in the browser.
