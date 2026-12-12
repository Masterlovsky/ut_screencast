// test/scrcpyServer.test.js
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
const require = createRequire(import.meta.url);
const {
    SCRCPY_VERSION, SCRCPY_SERVER_REMOTE_PATH,
    buildServerArgs, buildSocketName, formatScid, resolveServerPath, parseWmSizeOutput,
} = require("../src/preload/scrcpyServer.cjs");

test("buildServerArgs 默认参数", () => {
    const args = buildServerArgs({});
    assert.equal(args[0], SCRCPY_VERSION);
    assert.equal(SCRCPY_VERSION, "4.1");
    assert.ok(args.includes("video_codec=h264"));
    assert.ok(args.includes("video_codec_options=priority=0,latency=1,max-bframes=0,i-frame-interval=1"));
    assert.ok(args.includes("audio=false"));
    assert.ok(args.includes("tunnel_forward=true"));
    assert.ok(args.includes("stay_awake=true"));
    assert.ok(args.includes("clipboard_autosync=false"));
    assert.ok(args.includes("cleanup=false"));
    assert.ok(args.includes("scid=-1"));
    assert.ok(args.includes("send_device_meta=true"));
    assert.ok(args.includes("send_frame_meta=true"));
    assert.ok(args.includes("send_stream_meta=true"));
    assert.ok(args.includes("send_dummy_byte=true"));
    assert.ok(args.includes("video_bit_rate=8000000"));
    assert.ok(!args.some((a) => a.startsWith("max_fps=")));
    assert.ok(!args.some((a) => a.startsWith("max_size=")));
});

test("buildServerArgs 自定义画质", () => {
    const args = buildServerArgs({ maxSize: 1080, maxFps: 30, videoBitRate: 16000000 });
    assert.ok(args.includes("max_size=1080"));
    assert.ok(args.includes("max_fps=30"));
    assert.ok(args.includes("video_bit_rate=16000000"));
});

test("resolveServerPath 指向包根 scrcpy 目录", () => {
    const p = resolveServerPath("D:/pkg/preload");
    assert.ok(p.replaceAll("\\", "/").endsWith("/scrcpy/scrcpy-server"));
});

test("remote path", () => {
    assert.equal(SCRCPY_SERVER_REMOTE_PATH, "/data/local/tmp/scrcpy-server");
});

test("SCID 使用 8 位十六进制参数与独立 abstract socket", () => {
    assert.equal(formatScid(0x1a2b), "00001a2b");
    assert.equal(buildSocketName(0x1a2b), "scrcpy_00001a2b");
    assert.ok(buildServerArgs({ scid: 0x1a2b }).includes("scid=00001a2b"));
});

test("默认 SCID 保持 standalone scrcpy socket 兼容", () => {
    assert.equal(formatScid(-1), "-1");
    assert.equal(buildSocketName(), "scrcpy");
    assert.throws(() => formatScid(0x80000000), RangeError);
});

test("parseWmSizeOutput reads the physical size and prefers an override", () => {
    assert.deepEqual(parseWmSizeOutput("Physical size: 1080x2400\n"), { width: 1080, height: 2400 });
    assert.deepEqual(
        parseWmSizeOutput("Physical size: 1440x3200\r\nOverride size: 1080x2400\r\n"),
        { width: 1080, height: 2400 },
    );
    assert.equal(parseWmSizeOutput(""), null);
    assert.equal(parseWmSizeOutput("error: no devices found"), null);
    assert.equal(parseWmSizeOutput("Physical size: 0x0\n"), null);
});
