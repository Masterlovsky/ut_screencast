# CLAUDE.md

This file provides guidance to Claude Code when working with this repository.

## Project Overview

This is a Vue 3 + Vite uTools plugin ("安卓投屏") for Android screen mirroring and
control. It is a self-contained scrcpy client: the preload pushes scrcpy-server
(v4.1) to the device over adb, forwards the video/control sockets, and the
renderer decodes H.264 via WebCodecs and sends control messages.

## Commands

```bash
npm install
npm run dev            # Bundle preload, then start Vite at localhost:5173
npm run build:preload  # Bundle src/preload/services.js to public/preload/services.js
npm run build          # Bundle preload and build production files to dist/
npm test               # Run Node-based scrcpy protocol regression tests
```

Run `npm run build:preload` after editing `src/preload/services.js` so the
bundled `public/preload/services.js` stays in sync.

## Runtime Dependencies

- adb is bundled in `public/adb/` (Windows x64 platform-tools); on Windows the preload
  materializes it to `%TEMP%\ut-screencast-adb-<sizes>\` (asar-safe) and falls
  back to PATH adb only if the bundled copy is missing/broken (UI shows a
  setup guide then). To upgrade adb, replace the three files in `public/adb/`
  — the size-signature temp dir auto-invalidates. macOS and Linux use adb from PATH.
- Devices must have USB debugging enabled.

## Architecture

### Renderer

- `src/main.js` mounts the Vue application; `src/main.css` holds design tokens.
- `src/App.vue` routes between the plugin view and the standalone mirror window
  (`?view=screenMirror&device=...`).
- `src/ScreenMirror/index.vue` is the feature UI; `videoDecoder.js` wraps WebCodecs.
- `src/utils/scrcpy/` contains pure protocol modules: streamParser (device →
  host video stream), controlMessages (host → device input), keycodes
  (keyboard mapping), recordingMux (mp4-muxer wrapper for recording).
- `src/composables/useTaskRunner.js` provides shared status/log state.
- `src/components/` holds Statusbar and LogPanel; `src/styles/common.css` the
  shared layout styles.

### Preload

- Source: `src/preload/services.js` (bundled to `public/preload/services.js`)
- `src/preload/scrcpyServer.cjs`: pure helpers for scrcpy-server args/paths.
- `src/preload/adbBinary.cjs`: resolves/materializes the bundled adb (see below).

Main `window.services` APIs:

- `checkAdbAvailable()` — distinguish "adb missing" from "no device"
- `getConnectedDevices(onLog, signal)`
- `startScreenMirror(device, options, onVideoData, onEnded, onLog, signal)`
- `sendMirrorControl(u8)` / `stopScreenMirror()`
- `startMirrorRecording()` / `stopMirrorRecording(id)` for the raw recovery stream
- `saveMirrorRecording(bytes, locale)` opens the native save dialog and validates the MP4
- `discardMirrorRecording(id)` deletes a completed raw recovery stream
- Android file download methods open native dialogs and validate the selected destinations
- `killAll()`

`public/scrcpy/scrcpy-server` is the Apache-2.0 scrcpy server jar; keep
`LICENSE-scrcpy` next to it for distribution compliance. Likewise keep
`public/adb/LICENSE-adb.txt` next to the bundled platform-tools binaries.

## uTools Features

Single feature `screenMirror` in `public/plugin.json`; keywords: 投屏 / 安卓投屏 /
安卓镜像 / screen mirror / scrcpy (keep cmds at 5 or fewer — uTools review rule).

## Maintenance Notes

- Mirror session logic contains hard-won race handling (session identity
  checks, socket ready retries via dummy byte, record stream teardown order).
  Refactor with care and keep regression tests green.
- Recording cleanup accepts an ID for a known capture created inside the system temp directory.
- This plugin was extracted from an internal toolbox project; keep an eye on
  syncing mirror-related fixes between the two repos.
