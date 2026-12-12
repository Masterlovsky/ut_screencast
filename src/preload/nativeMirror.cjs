const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const NATIVE_MIRROR_RELEASE = "scrcpy-win64-v5.0.1";
const NATIVE_MIRROR_FILES = [
    "scrcpy.exe", "scrcpy-server", "scrcpy.png", "disconnected.png", "LICENSE.txt",
    "avcodec-63.dll", "avformat-63.dll", "avutil-61.dll", "swresample-7.dll", "SDL3.dll", "libusb-1.0.dll",
];

function nativeMirrorArgs(device, bufferMs = 0, bitrateMbps = 8)
{
    return [
        `--serial=${device}`,
        "--video-codec=h265",
        "--video-codec-options=priority=0,latency=1,max-bframes=0,i-frame-interval=10",
        "--hwdec=d3d11va",
        "--max-size=1920",
        "--max-fps=60",
        `--video-bit-rate=${bitrateMbps === 6 ? 6000000 : 8000000}`,
        `--video-buffer=${[16, 32].includes(bufferMs) ? bufferMs : 0}`,
        "--no-audio",
        "--no-clipboard-autosync",
        "--window-title=安卓原生投屏",
    ];
}

function hasComponents(directory)
{
    return NATIVE_MIRROR_FILES.every((file) => fs.existsSync(path.join(directory, file)));
}

// A packaged uTools plugin may store the executable and its DLLs inside the archive.
function extractComponents(source)
{
    const target = path.join(os.tmpdir(), "ut-screencast-" + NATIVE_MIRROR_RELEASE);
    if (hasComponents(target))
        return target;
    const staging = fs.mkdtempSync(target + "-");
    try {
        for (const file of NATIVE_MIRROR_FILES)
            fs.copyFileSync(path.join(source, file), path.join(staging, file));
        fs.renameSync(staging, target);
    } catch (error) {
        fs.rmSync(staging, { recursive : true, force : true });
        // Another window may have published the same release first.
        if (!hasComponents(target))
            throw error;
    }
    return target;
}

function createNativeMirrorServices({
    preloadDir, spawn, activeProcesses, ensureAdbServerReady,
    getAdbCommand = () => "adb.exe", platform = process.platform,
})
{
    const source = path.join(preloadDir, "..", "bin", "scrcpy-native", NATIVE_MIRROR_RELEASE);
    const unpacked = source.replace(/\.asar(?=[\\/])/i, ".asar.unpacked");
    const sessions = new Map();
    const available = () => platform === "win32" &&
        (hasComponents(unpacked) || (source !== unpacked && hasComponents(source)));

    return {
        nativeMirrorAvailable : available,
        nativeMirrorRunning : (device) => sessions.has(device),

        async startNativeMirror(device, onLog, onEnded, bufferMs = 0, bitrateMbps = 8) {
            const serial = typeof device === "string" ? device.trim() : "";
            if (!serial || /\s/.test(serial))
                return { code : 1, error : "请选择已连接的 Android 设备" };
            if (!available())
                return { code : 1, error : "当前版本缺少 Windows 原生投屏组件" };
            const adb = await ensureAdbServerReady();
            if (adb.code !== 0)
                return { code : 1, error : adb.stderr?.trim() || "ADB 启动失败" };
            if (sessions.has(serial))
                return { code : 1, error : "此设备的原生投屏已打开" };

            const directory = hasComponents(unpacked) ? unpacked : extractComponents(source);
            return new Promise((resolve) => {
                const proc = spawn(path.join(directory, "scrcpy.exe"), nativeMirrorArgs(serial, bufferMs, bitrateMbps), {
                    cwd : directory,
                    // Reuse the device selector's bundled adb.
                    env : { ...process.env, ADB : getAdbCommand(), SCRCPY_SERVER_PATH : path.join(directory, "scrcpy-server") },
                    stdio : [ "ignore", "pipe", "pipe" ],
                    windowsHide : true,
                });
                sessions.set(serial, proc);
                activeProcesses.add(proc);
                const unregister = () => {
                    if (sessions.get(serial) === proc)
                        sessions.delete(serial);
                    activeProcesses.delete(proc);
                };

                let running = false;
                let stderr = "";
                proc.stdout.setEncoding("utf8").on("data", (chunk) => onLog?.(chunk));
                proc.stderr.setEncoding("utf8").on("data", (chunk) => {
                    stderr = (stderr + chunk).slice(-3000);
                    onLog?.(chunk);
                });
                proc.once("spawn", () => {
                    running = true;
                    resolve({ code : 0 });
                });
                proc.once("error", (error) => {
                    unregister();
                    resolve({ code : 1, error : `启动原生投屏失败：${error.message}` });
                });
                proc.once("close", (code) => {
                    unregister();
                    if (running) {
                        const error = code === 2 ? "设备已断开" : stderr.trim().split(/\r?\n/).at(-1);
                        onEnded?.({ code, error });
                    }
                });
            });
        },
    };
}

module.exports = { NATIVE_MIRROR_RELEASE, NATIVE_MIRROR_FILES, createNativeMirrorServices, nativeMirrorArgs };
