import assert from "node:assert/strict";
import {EventEmitter} from "node:events";
import fs from "node:fs";
import {PassThrough} from "node:stream";
import test from "node:test";
import nativeMirror from "../src/preload/nativeMirror.cjs";

test("原生投屏优先走 H.265、D3D11 硬解和无播放缓冲", () => {
    const args = nativeMirror.nativeMirrorArgs("192.0.2.10:5555");
    assert.ok(args.includes("--serial=192.0.2.10:5555"));
    assert.ok(args.includes("--video-codec=h265"));
    assert.ok(args.includes("--video-codec-options=priority=0,latency=1,max-bframes=0,i-frame-interval=10"));
    assert.ok(args.includes("--hwdec=d3d11va"));
    assert.ok(args.includes("--video-buffer=0"));
    assert.ok(nativeMirror.nativeMirrorArgs("phone", 16).includes("--video-buffer=16"));
    assert.ok(nativeMirror.nativeMirrorArgs("phone", 32).includes("--video-buffer=32"));
    assert.ok(nativeMirror.nativeMirrorArgs("phone", -1).includes("--video-buffer=0"));
    assert.ok(args.includes("--max-size=1920"));
    assert.ok(args.includes("--max-fps=60"));
    assert.ok(args.includes("--video-bit-rate=8000000"));
});

test("原生投屏复用 ADB，防止同一设备重复启动，并在退出后释放会话", async (t) => {
    t.mock.method(fs, "existsSync", () => true);
    const proc = Object.assign(new EventEmitter(), { stdout : new PassThrough(), stderr : new PassThrough() });
    const activeProcesses = new Set();
    const ended = [];
    const launch = t.mock.fn((exe, args, options) => {
        assert.match(exe.replaceAll("\\", "/"), /app\.asar\.unpacked\/dist\/bin\/scrcpy-native\/.*\/scrcpy\.exe$/);
        assert.equal(options.env.ADB, "bundled/adb.exe");
        assert.ok(args.includes("--video-bit-rate=6000000"));
        assert.ok(args.includes("--video-buffer=16"));
        assert.match(options.env.SCRCPY_SERVER_PATH, /scrcpy-server$/);
        queueMicrotask(() => proc.emit("spawn"));
        return proc;
    });
    const services = nativeMirror.createNativeMirrorServices({
        preloadDir : "app.asar/dist/preload",
        platform : "win32",
        getAdbCommand : () => "bundled/adb.exe",
        spawn : launch,
        activeProcesses,
        ensureAdbServerReady : async () => ({ code : 0 }),
    });

    assert.equal(services.nativeMirrorAvailable(), true);
    assert.deepEqual(await services.startNativeMirror("phone1", null, (result) => ended.push(result), 16, 6), { code : 0 });
    assert.equal(services.nativeMirrorRunning("phone1"), true);
    assert.equal((await services.startNativeMirror("phone1")).code, 1);
    assert.equal(launch.mock.callCount(), 1);
    assert.equal(activeProcesses.has(proc), true);
    proc.emit("close", 2);
    assert.equal(services.nativeMirrorRunning("phone1"), false);
    assert.equal(activeProcesses.size, 0);
    assert.deepEqual(ended, [{ code : 2, error : "设备已断开" }]);
});
