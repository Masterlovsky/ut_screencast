const fs = require("node:fs");
const { createAndroidFileDialogServices } = require("./androidFiles.cjs");
const { createRecordingFiles } = require("./recordingFiles.cjs");
const { parseMirrorWindowSize } = require("./mirrorWindowSize.cjs");
const path = require("node:path");
const os = require("node:os");
const net = require("node:net");
const { spawn } = require("node:child_process");
let ipcRenderer = null;
try {
    ({ ipcRenderer } = require("electron"));
} catch (_) {
    // 普通浏览器开发环境没有 Electron，窗口自适应功能在该环境下静默降级。
}
const {
    SCRCPY_VERSION,
    SCRCPY_SERVER_REMOTE_PATH,
    buildServerArgs,
    buildSocketName,
    resolveServerPath,
    parseWmSizeOutput,
} = require("./scrcpyServer.cjs");
const {
    resolveBundledAdbDir,
    materializeAdb,
} = require("./adbBinary.cjs");
const { createAdbServerGate } = require("./adbServer.cjs");
const {
    interpretAdbWirelessResult,
    normalizeAdbAddress,
    parseAdbMdnsServices,
    validatePairingCode,
    validateQrPairingCredentials,
} = require("./adbWireless.cjs");

const { createNativeMirrorServices } = require("./nativeMirror.cjs");
const activeProcesses = new Set();
const showSaveDialog = window.utools?.showSaveDialog?.bind(window.utools);
const showOpenDialog = window.utools?.showOpenDialog?.bind(window.utools);
const dialogs = {
    save(options) {
        if (!showSaveDialog) throw new Error("当前环境不支持本地文件选择");
        return showSaveDialog(options);
    },
    open(options) {
        if (!showOpenDialog) throw new Error("当前环境不支持本地文件选择");
        return showOpenDialog(options);
    },
};
const recordingFiles = createRecordingFiles(dialogs);

let adbCommand = null;

// 优先使用插件内置 adb（可能位于 asar 内，物化到 %TEMP% 后再执行）；
// 内置缺失或物化失败时回退 PATH 中的 adb。同步且幂等，进程内只解析一次。
function getAdbCommand() {
    if (adbCommand) return adbCommand;
    adbCommand = "adb";
    if (process.platform !== "win32") return adbCommand;
    try {
        const bundledDir = resolveBundledAdbDir(__dirname);
        if (fs.existsSync(path.join(bundledDir, "adb.exe"))) {
            adbCommand = materializeAdb(bundledDir, os.tmpdir());
        }
    } catch (e) {
        // 内置 adb 不可用（文件缺失/磁盘满等）：保持回退 PATH
    }
    return adbCommand;
}

function throwIfAborted(signal) {
    if (signal && signal.aborted) {
        throw new Error("Aborted");
    }
}

// ---------------- Android screen mirror (scrcpy v4.1) ----------------
let mirrorSession = null;
let mirrorStarting = false; // 并发启动互斥：上一个 start 尚在 await 期间全局还是 null，直接放行会孤儿化其进程/forward

function findFreePort() {
    return new Promise((resolve, reject) => {
        const srv = net.createServer();
        srv.listen(0, "127.0.0.1", () => {
            const port = srv.address().port;
            srv.close(() => resolve(port));
        });
        srv.on("error", reject);
    });
}

function stopMirrorSessionInternal() {
    const session = mirrorSession;
    if (!session) return;
    mirrorSession = null;
    // 摘掉挂在旧会话上的 abort 监听，避免其触发时误杀当前会话
    if (session.onAbort && session.signal) {
        try { session.signal.removeEventListener("abort", session.onAbort); } catch (e) { /* ignore */ }
    }
    try { session.videoSocket?.destroy(); } catch (e) { /* ignore */ }
    try { session.controlSocket?.destroy(); } catch (e) { /* ignore */ }
    try { session.serverProcess?.kill(); } catch (e) { /* ignore */ }
    activeProcesses.delete(session.serverProcess);
    if (session.port) {
        // 尽力而为，失败不影响退出
        spawnAsync(getAdbCommand(), ["forward", "--remove", "tcp:" + session.port], {}, null, null);
    }
    if (session.capture) recordingFiles.end(session.capture, false);
}

async function stopMirrorSessionAndWait() {
    const session = mirrorSession;
    if (!session) return;
    const proc = session.serverProcess;
    const processClosed = proc && proc.exitCode == null && proc.signalCode == null
        ? new Promise((resolve) => {
            let settled = false;
            const finish = () => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                resolve();
            };
            const timer = setTimeout(finish, 2000);
            proc.once("close", finish);
            proc.once("error", finish);
        })
        : Promise.resolve();
    stopMirrorSessionInternal();
    await processClosed;
    // adb shell 退出后给设备端 MediaCodec/abstract socket 一个短暂的释放窗口。
    await new Promise((resolve) => setTimeout(resolve, 120));
}

function teardownMirror(reason) {
    if (!mirrorSession) return;
    const cb = mirrorSession.onEnded;
    stopMirrorSessionInternal();
    if (typeof cb === "function") cb(reason);
}

function killAllProcesses() {
    stopMirrorSessionInternal();
    for (const proc of activeProcesses) {
        try {
            proc.kill();
        } catch (e) {
            /* Process may have already exited. */
        }
    }
    activeProcesses.clear();
}

function spawnAsync(cmd, args, opts, onLog, signal, stdinInput) {
    const { waitForCloseOnAbort = false, ...spawnOptions } = opts || {};
    return new Promise((resolve) => {
        // Return immediately if the task has already been cancelled.
        if (signal && signal.aborted) {
            return resolve({ code: -1, stdout: "", stderr: "Aborted" });
        }

        const hasStdinInput = typeof stdinInput === "string";
        const proc = spawn(cmd, args, {
            stdio: [hasStdinInput ? "pipe" : "ignore", "pipe", "pipe"],
            ...spawnOptions,
        });
        let stdout = "";
        let stderr = "";
        proc.stdout.setEncoding("utf-8");
        proc.stdout.on("data", (d) => {
            stdout += d;
        });
        proc.stderr.setEncoding("utf-8");
        proc.stderr.on("data", (d) => {
            stderr += d;
            if (onLog) onLog(d);
        });

        if (hasStdinInput && proc.stdin) {
            // Ignore pipe closure errors; the process result reports the actual failure.
            proc.stdin.on("error", () => {});
            proc.stdin.end(stdinInput, "utf-8");
        }

        // Register the process in the active process set.
        activeProcesses.add(proc);
        proc.on("close", () => {
            activeProcesses.delete(proc);
        });

        proc.on("close", (code) => resolve({ code, stdout, stderr }));
        proc.on("error", (err) => {
            activeProcesses.delete(proc);
            resolve({ code: -1, stdout: "", stderr: err.message });
        });

        // Listen for cancellation.
        if (signal) {
            const onAbort = () => {
                proc.kill();
                activeProcesses.delete(proc);
                if (!waitForCloseOnAbort)
                    resolve({ code: -1, stdout, stderr: "Aborted" });
            };
            if (signal.aborted) {
                onAbort();
            } else {
                signal.addEventListener("abort", onAbort, { once: true });
                proc.on("close", () => {
                    signal.removeEventListener("abort", onAbort);
                });
            }
        }
    });
}

// Prevent concurrent first-use commands from racing to launch the ADB daemon.
const ensureAdbServerReady = createAdbServerGate(() =>
    spawnAsync(getAdbCommand(), ["start-server"], { windowsHide: true }, null, null),
);

async function spawnAdbAsync(args, opts, onLog, signal, stdinInput) {
    const startup = await ensureAdbServerReady();
    if (startup.code !== 0) return startup;
    return spawnAsync(getAdbCommand(), args, opts, onLog, signal, stdinInput);
}

// Get the list of connected adb devices.
async function getAdbDevices(onLog, signal) {
    const listResult = await spawnAdbAsync(["devices"], {}, onLog, signal);
    if (listResult.code !== 0) {
        throw new Error(listResult.stderr || "adb devices failed");
    }
    const lines = listResult.stdout.trim().split("\n");
    const devices = [];
    for (let i = 1; i < lines.length; i++) {
        const parts = lines[i].trim().split(/\s+/);
        if (parts.length >= 2 && parts[1] === "device") {
            devices.push(parts[0]);
        }
    }
    return devices;
}

// Get device details such as model, name, and Android version.
async function getDeviceInfo(device, onLog, signal) {
    const info = {
        id: device,
        model: "",
        name: "",
        androidVersion: "",
    };

    try {
        // Get the device model.
        const modelResult = await spawnAdbAsync(
            ["-s", device, "shell", "getprop ro.product.model"],
            {},
            null,
            signal,
        );
        info.model = modelResult.stdout.trim();
    } catch (e) {
        /* ignore */
    }

    try {
        // Get the device name.
        const nameResult = await spawnAdbAsync(
            ["-s", device, "shell", "getprop ro.product.device"],
            {},
            null,
            signal,
        );
        info.name = nameResult.stdout.trim();
    } catch (e) {
        /* ignore */
    }

    try {
        // Get the Android version.
        const versionResult = await spawnAdbAsync(
            ["-s", device, "shell", "getprop ro.build.version.release"],
            {},
            null,
            signal,
        );
        info.androidVersion = versionResult.stdout.trim();
    } catch (e) {
        /* ignore */
    }

    // Display name priority: model, then name, then device id.
    info.displayName = info.model || info.name || device;

    return info;
}

async function runAdbWithTimeout(args, timeoutMs = 10000) {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
    }, timeoutMs);
    try {
        const result = await spawnAdbAsync(
            args, { windowsHide: true }, null, controller.signal,
        );
        return timedOut
            ? { code: -1, stdout: result.stdout, stderr: "操作超时，请检查设备地址和局域网连接" }
            : result;
    } finally {
        clearTimeout(timer);
    }
}

async function runWirelessAction(action, args, timeoutMs) {
    const result = await runAdbWithTimeout(args, timeoutMs);
    return interpretAdbWirelessResult(action, result);
}

// Expose Node.js capabilities to the renderer through the window object.
window.services = {
    ...createNativeMirrorServices({ preloadDir: __dirname, spawn, activeProcesses, ensureAdbServerReady, getAdbCommand }),
    ...createAndroidFileDialogServices((args, signal) => spawnAdbAsync(
        args, { windowsHide: true, waitForCloseOnAbort: true }, null, signal,
    ), dialogs),
    getPreloadPath() {
        return __filename;
    },
    onMirrorWindowSizeRequest(callback) {
        if (!ipcRenderer || typeof callback !== "function") return () => {};
        const listener = (_event, payload) => {
            const size = parseMirrorWindowSize(payload);
            if (size) callback(size);
        };
        ipcRenderer.on("mirror-window-size", listener);
        return () => ipcRenderer.removeListener("mirror-window-size", listener);
    },
    // 区分「adb 不可用」与「无设备连接」：跑一次 adb version，供 UI 显示引导。
    async checkAdbAvailable() {
        const cmd = getAdbCommand();
        const result = await spawnAsync(cmd, ["version"], {}, null, null);
        const available = result.code === 0 && /android/i.test(result.stdout);
        return {
            code: 0,
            available,
            source: cmd === "adb" ? "path" : "bundled",
            detail: available
                ? result.stdout.split("\n")[0].trim()
                : (result.stderr || "").trim() || "adb 不可用",
        };
    },
    async getConnectedDevices(onLog, signal) {
        try {
            const deviceIds = await getAdbDevices(onLog, signal);
            const devices = await Promise.all(
                deviceIds.map((id) => getDeviceInfo(id, onLog, signal)),
            );
            throwIfAborted(signal);
            return { code: 0, devices };
        } catch (e) {
            return { code: 1, devices: [], error: e.message };
        }
    },
    async discoverAdbMdnsServices() {
        const result = await runAdbWithTimeout(["mdns", "services"], 8000);
        if (result.code !== 0) {
            return {
                code: 1,
                services: [],
                warnings: [],
                error: (result.stderr || result.stdout || "mDNS 发现失败").trim(),
            };
        }
        const parsed = parseAdbMdnsServices(result.stdout);
        return { code: 0, ...parsed };
    },
    async pairAdbDevice(address, pairingCode) {
        const parsedAddress = normalizeAdbAddress(address);
        if (!parsedAddress.ok) return { code: 1, error: parsedAddress.error };
        const parsedCode = validatePairingCode(pairingCode);
        if (!parsedCode.ok) return { code: 1, error: parsedCode.error };
        const result = await runWirelessAction(
            "pair", ["pair", parsedAddress.address, parsedCode.pairingCode], 30000,
        );
        return { ...result, address: parsedAddress.address, host: parsedAddress.host };
    },
    async pairAdbQrService(serviceName, password) {
        const credentials = validateQrPairingCredentials(serviceName, password);
        if (!credentials.ok) return { code: 1, error: credentials.error };
        const result = await runWirelessAction(
            "pair", ["pair", credentials.serviceName, credentials.password], 30000,
        );
        return { ...result, serviceName: credentials.serviceName };
    },
    async connectAdbDevice(address) {
        const parsedAddress = normalizeAdbAddress(address);
        if (!parsedAddress.ok) return { code: 1, error: parsedAddress.error };
        const result = await runWirelessAction(
            "connect", ["connect", parsedAddress.address], 10000,
        );
        return { ...result, address: parsedAddress.address };
    },
    async disconnectAdbDevice(address) {
        const parsedAddress = normalizeAdbAddress(address);
        if (!parsedAddress.ok) return { code: 1, error: parsedAddress.error };
        const result = await runWirelessAction(
            "disconnect", ["disconnect", parsedAddress.address], 10000,
        );
        return { ...result, address: parsedAddress.address };
    },

    async getDeviceScreenSize(device) {
        if (!device) return { code: 1, error: "未指定设备" };
        const result = await spawnAdbAsync(
            ["-s", String(device), "shell", "wm", "size"], { windowsHide: true }, null, AbortSignal.timeout(5000),
        );
        if (result.code !== 0) return { code: 1, error: (result.stderr || "").trim() || "wm size 执行失败" };
        const size = parseWmSizeOutput(result.stdout);
        if (!size) return { code: 1, error: "无法解析设备分辨率: " + String(result.stdout || "").trim() };
        return { code: 0, ...size };
    },

    async startScreenMirror(device, options, onVideoData, onEnded, onLog, signal) {
        const log = typeof onLog === "function" ? onLog : () => {};
        const push = typeof onVideoData === "function" ? onVideoData : () => {};
        if (mirrorStarting) return { code: 1, error: "投屏正在启动中" };
        mirrorStarting = true;
        try {
            if (mirrorSession) await stopMirrorSessionAndWait();

            const serverPath = resolveServerPath(__dirname);
            if (!fs.existsSync(serverPath)) {
                return { code: 1, error: "未找到 scrcpy-server: " + serverPath };
            }

            // 1. push server（同一设备 + 同一 jar 大小只推一次）
            // serverPath 可能位于 asar 内：Electron 的 fs 读得到，但 adb 等原生进程读不到，
            // 先物化到 %TEMP% 再 push（按版本命名，升级自动失效重拷）
            const jarSize = fs.statSync(serverPath).size;
            const realServerPath = path.join(os.tmpdir(), "scrcpy-server-" + SCRCPY_VERSION);
            if (!fs.existsSync(realServerPath) || fs.statSync(realServerPath).size !== jarSize) {
                try {
                    fs.writeFileSync(realServerPath, fs.readFileSync(serverPath));
                } catch (e) {
                    return { code: 1, error: "释放 scrcpy-server 到临时目录失败: " + e.message };
                }
            }
            globalThis.__mirrorPushedKeys ||= new Set();
            const pushKey = device + ":" + jarSize;
            if (!globalThis.__mirrorPushedKeys.has(pushKey)) {
                log("[mirror] pushing scrcpy-server...\n");
                const pushResult = await spawnAdbAsync(
                    ["-s", device, "push", realServerPath, SCRCPY_SERVER_REMOTE_PATH],
                    {}, log, signal);
                if (pushResult.code !== 0) {
                    return { code: 1, error: "push scrcpy-server 失败: " + (pushResult.stderr || "").trim() };
                }
                globalThis.__mirrorPushedKeys.add(pushKey);
            }

            // 2. 每次会话使用独立 SCID/socket。画质切换会快速重启 server，若复用默认
            // localabstract:scrcpy，旧进程尚未释放 socket 时新进程会绑定失败。
            const scid = Math.floor(Math.random() * 0x80000000);
            const socketName = buildSocketName(scid);
            const port = await findFreePort();
            const fwd = await spawnAdbAsync(
                ["-s", device, "forward", "tcp:" + port, "localabstract:" + socketName],
                {}, log, signal);
            if (fwd.code !== 0) {
                return { code: 1, error: "adb forward 失败: " + (fwd.stderr || "").trim() };
            }

            // 3. 启动 server 进程
            const args = buildServerArgs({ ...(options || {}), scid });
            const serverProcess = spawn(
                getAdbCommand(),
                ["-s", device, "shell",
                 "CLASSPATH=" + SCRCPY_SERVER_REMOTE_PATH,
                 "app_process", "/", "com.genymobile.scrcpy.Server",
                 ...args],
                { stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
            );
            activeProcesses.add(serverProcess);
            let serverErr = "";
            serverProcess.stdout.setEncoding("utf8");
            serverProcess.stderr.setEncoding("utf8");
            serverProcess.stdout.on("data", (d) => { serverErr += d; log(d); });
            serverProcess.stderr.on("data", (d) => { serverErr += d; log(d); });
            // spawn 失败（如 adb 缺失）不一定触发 close：单独清理，防 activeProcesses 泄漏
            serverProcess.on("error", () => { activeProcesses.delete(serverProcess); });

            // 4. 两条 TCP 连接：视频 → 控制
            const connectSocket = () => new Promise((resolve, reject) => {
                const sock = net.connect(port, "127.0.0.1");
                const timer = setTimeout(() => { sock.destroy(); reject(new Error("connect timeout")); }, 10000);
                sock.once("connect", () => { clearTimeout(timer); resolve(sock); });
                sock.once("error", (e) => { clearTimeout(timer); reject(e); });
            });
            // adb tunnel 即使设备端 server 尚未监听也可能报告 TCP connect 成功。
            // scrcpy forward 协议会在首条（视频）通道就绪时发送 dummy byte；以它作为唯一就绪信号，
            // 再连接控制通道，避免用固定稳定窗口在快速重启时误判。
            const connectServerSockets = async () => {
                for (let i = 0; i < 40; i++) {
                    let video, control;
                    const pendingVideoChunks = [];
                    const collectVideo = (chunk) => pendingVideoChunks.push(chunk);
                    try {
                        video = await connectSocket();
                        video.on("data", collectVideo);
                    } catch (e) {
                        try { video?.destroy(); } catch (x) { /* ignore */ }
                        await new Promise((r) => setTimeout(r, 150));
                        continue;
                    }
                    const verdict = await new Promise((resolve) => {
                        let done = false;
                        const fin = (v) => {
                            if (done) return;
                            done = true;
                            clearTimeout(timer);
                            video.off("data", onReady);
                            video.off("close", onClosed);
                            video.off("error", onClosed);
                            resolve(v);
                        };
                        const timer = setTimeout(() => fin("timeout"), 1500);
                        const onReady = () => fin("ready");
                        const onClosed = () => fin("closed");
                        video.once("data", onReady);
                        video.once("close", onClosed);
                        video.once("error", onClosed);
                        if (pendingVideoChunks.length) fin("ready");
                    });
                    if (verdict !== "ready") {
                        try { video.destroy(); } catch (x) { /* ignore */ }
                        await new Promise((r) => setTimeout(r, 120));
                        continue;
                    }
                    try {
                        control = await connectSocket();
                        control.setNoDelay(true);
                        // 控制通道 server→client 的 device message 一律丢弃
                        control.on("data", () => {});
                    } catch (e) {
                        try { video.destroy(); } catch (x) { /* ignore */ }
                        try { control?.destroy(); } catch (x) { /* ignore */ }
                        await new Promise((r) => setTimeout(r, 120));
                        continue;
                    }
                    const forwardVideo = (chunk) => {
                        push(new Uint8Array(chunk));
                        const capture = mirrorSession?.videoSocket === video ? mirrorSession.capture : null;
                        if (capture && !capture.stream.destroyed) capture.stream.write(chunk);
                    };
                    video.off("data", collectVideo);
                    for (const chunk of pendingVideoChunks) forwardVideo(chunk);
                    video.on("data", forwardVideo);
                    return { videoSocket: video, controlSocket: control };
                }
                throw new Error("connect retries exhausted");
            };

            let videoSocket, controlSocket;
            try {
                ({ videoSocket, controlSocket } = await connectServerSockets());
            } catch (e) {
                try { videoSocket?.destroy(); } catch (x) { /* ignore */ }
                serverProcess.kill();
                activeProcesses.delete(serverProcess);
                spawnAsync(getAdbCommand(), ["forward", "--remove", "tcp:" + port], {}, null, null);
                const detail = serverErr.trim().split("\n").pop();
                return { code: 1, error: "连接 scrcpy 失败: " + e.message + (detail ? "；" + detail : "") };
            }

            mirrorSession = {
                device, port, serverProcess, videoSocket, controlSocket,
                onEnded, screenPoweredOff: false, capture: null,
                onAbort: null, signal: null,
            };
            const session = mirrorSession;
            // 异步回调一律做会话身份校验：旧会话的 close/exit/abort 不得误杀已替换的新会话
            serverProcess.on("close", () => {
                activeProcesses.delete(serverProcess);
                if (mirrorSession === session) {
                    teardownMirror("server-exited" + (serverErr ? ": " + serverErr.trim().split("\n").pop() : ""));
                }
            });
            // data 处理器已由 connectServerSockets 挂载，此处只挂带身份校验的 close
            videoSocket.once("close", () => { if (mirrorSession === session) teardownMirror("video-socket-closed"); });
            controlSocket.once("close", () => { if (mirrorSession === session) teardownMirror("control-socket-closed"); });

            if (signal) {
                const onAbort = () => { if (mirrorSession === session) stopMirrorSessionInternal(); };
                if (signal.aborted) {
                    onAbort();
                    return { code: 1, error: "已取消" };
                }
                signal.addEventListener("abort", onAbort, { once: true });
                session.onAbort = onAbort;
                session.signal = signal;
            }

            log("[mirror] session established on port " + port + "\n");
            return { code: 0, port };
        } finally {
            mirrorStarting = false;
        }
    },

    sendMirrorControl(u8) {
        const session = mirrorSession;
        if (!session) return false;
        // 跟踪关屏指令（TYPE_SET_DISPLAY_POWER=10 两字节报文），stopScreenMirror 据此自动点亮
        if (u8 && u8[0] === 10 && u8.length === 2) session.screenPoweredOff = u8[1] === 0;
        const sock = session.controlSocket;
        if (!sock || sock.destroyed) return false;
        return sock.write(Buffer.from(u8));
    },

    async stopScreenMirror() {
        const session = mirrorSession;
        if (session?.screenPoweredOff) {
            // preload 是 CJS bundle，不能 require 渲染层 ESM；直接写
            // TYPE_SET_DISPLAY_POWER(10) + on(1) 两字节（与控制消息常量一致）
            const powerOn = Uint8Array.of(10, 1);
            // 等写回调（字节已交系统缓冲）再断开，避免 destroy 吞掉未发送字节；500ms 兜底防卡死
            await new Promise((resolve) => {
                let settled = false;
                const fin = () => { if (!settled) { settled = true; resolve(); } };
                setTimeout(fin, 500);
                try { session.controlSocket?.write(Buffer.from(powerOn), fin); } catch (e) { fin(); }
            });
        }
        // 冲刷等待期间会话可能已被新的 start 替换：只清理自己创建的那个，不误杀新会话
        if (mirrorSession === session) await stopMirrorSessionAndWait();
        return { code: 0 };
    },

    startMirrorRecording() {
        const session = mirrorSession;
        if (!session) return { code: 1, error: "投屏未启动" };
        if (session.capture) return { code: 1, error: "已在录制中" };
        try {
            const capture = recordingFiles.begin();
            session.capture = capture;
            return { code: 0, id: capture.id, path: capture.file };
        } catch (err) {
            return { code: 1, error: err.message || String(err) };
        }
    },

    async stopMirrorRecording(id) {
        const session = mirrorSession;
        const capture = session?.capture;
        if (!capture || capture.id !== id) return { code: 1, error: "未在录制" };
        session.capture = null;
        await recordingFiles.end(capture);
        return { code: 0 };
    },

    saveMirrorRecording(bytes, locale) {
        return recordingFiles.save(bytes, locale);
    },

    discardMirrorRecording(id) {
        return recordingFiles.discard(id);
    },

    killAll() {
        killAllProcesses();
    },
};
