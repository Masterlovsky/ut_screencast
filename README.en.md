# Android Screen Mirror (uTools Plugin)

[简体中文](README.md) | English

A [uTools](https://www.u.tools/) plugin for mirroring and controlling Android devices. It bundles the [scrcpy](https://github.com/Genymobile/scrcpy) 4.1 server and implements video decoding and control in the plugin, so a separate desktop scrcpy installation is unnecessary.

The interface supports Simplified Chinese and English. It uses the first preferred language reported by the runtime: Chinese selects Chinese, while other languages use English. Reopen the plugin after changing the system preference; open windows also update when the runtime emits a language change event.

## Features

- Open a resizable, full-screen-capable mirror window for each device. Collapse the sidebar to fit the window to the video and show Back, Home, and Recent apps along the bottom.
- Control the device with clicks, drags, scrolling, multi-touch gestures, and keyboard input while the mirror canvas is focused.
- Use sidebar shortcuts for Back, Home, recent apps, volume, and power; send text, including Chinese, to the device and paste it.
- Turn off the device display while mirroring and controlling it. Stopping the session attempts to turn the display back on.
- Record silent MP4 video and choose where to save it when recording stops.
- Browse shared phone storage in the mirror sidebar, filter files, preview images and text, and download individual or selected files. Optional image thumbnails are available.
- In-plugin mirroring supports Quality (default, 75%, 30 fps, 3 Mbps), Original, Smooth and custom presets. The last frame stays visible during quality changes. The sidebar shows received and drawn frame rates. Wireless buffering drops from up to 16 ms to 8 ms during mouse input.
- Native mirroring on Windows x64 requires H.265 encoding on the phone and D3D11 hardware decoding on the PC. It supports up to 1920 pixels on the long edge at 60 fps. Wireless defaults to 6 Mbps and 16 ms, USB to 8 Mbps and 0 ms. Use in-plugin mirroring for recording and file browsing.
- Discover Android 11+ wireless debugging devices on the same LAN through mDNS, pair with a QR code or six-digit PIN, connect manually with `IP:port`, and automatically reconnect saved devices.

## Requirements

- The package bundles adb for **Windows x64** and falls back to `adb` on the system `PATH` if it cannot copy the bundled files. On **macOS and Linux**, install Android Platform Tools and make sure uTools can find `adb` on its `PATH`.
- uTools with a WebCodecs-capable runtime. Upgrade uTools if the plugin reports that WebCodecs is unavailable.
- An Android device with **USB debugging** enabled and the computer authorized on the device. An existing wireless adb connection can also be used.

## Usage

1. In uTools, search for `投屏`, `安卓投屏`, `安卓镜像`, `screen mirror`, or `scrcpy`.
2. Wired devices appear first and are selected by default. **Wireless connection** starts collapsed when a wired device is available; expand it manually if needed. It expands automatically when no wired device is found. Refreshing preserves your expanded or collapsed choice while wired-device availability stays the same. The first time you use LAN mirroring, scan the QR code from the phone's wireless debugging page, or switch to PIN pairing and enter the pairing address and 6-digit code.
3. After the first successful pairing, the wireless panel enables automatic discovery and manual `IP:port` connections. Opening the panel attempts to reconnect saved addresses. Wireless discovery, QR pairing, and automatic reconnection do not start while the panel is collapsed.
   Click **Add wireless device** to pair more phones by QR code or PIN while connected devices keep mirroring. You can also add wireless devices while a wired device is connected.
4. Select a device and click **In-plugin mirror** or **Start mirroring**. The mirror opens in a separate window; return to the plugin window to open another device.
5. Use the mirror and its sidebar controls. Click **开始录制** (Start recording), then click the recording button again or stop mirroring to open the MP4 save dialog.
6. Switch the sidebar to **Files** to browse phone files. Switch back to **Controls** for quality settings, shortcuts, and recording.

### Phone files

- Use the **Internal storage**, **Camera**, **Pictures**, **Download**, and **Documents** shortcuts. Click a folder to enter it or **Parent folder** to go back. The filter applies only to the current folder.
- Click an image or text filename to preview it. Image previews support previous/next navigation, original size, and fit to window. Enable **Show image thumbnails** to load list thumbnails on demand.
- Click **Download** to choose a destination for one file, or select files and click **Download selected** to choose a local folder. **Select all listed files** selects only files in the filtered list, excluding folders.
- Downloads are blocked for system folders and executable or script extensions.
- Batch downloads add a numeric suffix when a destination filename already exists. They continue after individual failures and display a failure list. Cancelling keeps completed downloads; failed or cancelled transfers do not overwrite destination files.
- After downloading, click **Show in folder** to locate the saved files.

Browsing is limited to accessible shared storage under `/sdcard`; symbolic links are omitted from listings. Image previews are limited to 20 MB. Text previews decode UTF-8 and show up to the first 256 KB. Download larger files or unsupported formats to open them with a local application.

## Troubleshooting

- **No device found:** Enable USB debugging, accept the device's authorization prompt, and click **刷新设备** (Refresh devices). For Android 11+ wireless debugging, keep the computer and phone on the same LAN. If a firewall or network configuration blocks mDNS, enter the pairing and connection addresses from the wireless debugging screen manually.
- **“adb 不可用” (adb unavailable):** The selected adb executable did not run successfully. If bundled files are missing or cannot be copied, install adb from the [official Android Platform Tools download](https://developer.android.com/tools/releases/platform-tools), add it to `PATH`, restart uTools, and click **重新检测** (Check again). If bundled adb is present but fails at runtime, the plugin does not automatically switch to `PATH` adb; inspect the error details shown in the UI.
- **WebCodecs unsupported:** Upgrade uTools and retry.
- **Unexpected disconnect:** Check the USB cable or wireless adb connection, then click **重新连接** (Reconnect). If recording was active, the UI shows the retained temporary raw-stream path. That file contains protocol frame headers and is not directly playable as an MP4.
- **Where is the recording?** Choose an `.mp4` destination in the system save dialog when recording stops. Cancelling the dialog discards the export. Recordings contain video only.

## Development

```bash
npm install
npm run dev            # Bundle preload and start the Vite development server
npm run build:preload  # Bundle src/preload/services.js to public/preload/services.js
npm run build          # Bundle preload and generate dist/
npm test               # Run Node.js protocol and related regression tests
```

`npm run dev` starts a development server; device access and separate windows require running the plugin inside uTools. After changing preload source, run `npm run build:preload` to refresh the distributed bundle.

## License

This project is open-sourced under the [Apache License 2.0](LICENSE).

## Third-party components and licenses

The bundled scrcpy 4.1 server is covered by [`public/scrcpy/LICENSE-scrcpy`](public/scrcpy/LICENSE-scrcpy) (Apache License 2.0). Licensing information for the bundled Windows adb binaries is in [`public/adb/LICENSE-adb.txt`](public/adb/LICENSE-adb.txt).

Windows x64 development and production builds download and verify scrcpy 5.0.1. For offline builds, place the official archive at `release/scrcpy-win64-v5.0.1.zip`.
