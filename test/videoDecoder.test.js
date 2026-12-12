import test from "node:test";
import assert from "node:assert/strict";
import {createMirrorDecoder} from "../src/ScreenMirror/videoDecoder.js";

const annexB = (...nalus) => Uint8Array.from(nalus.flatMap((nalu) => [ 0, 0, 0, 1, ...nalu ]));
const config = annexB([ 0x67, 0x64, 0x00, 0x33 ], [ 0x68, 0xee, 0x3c, 0x80 ]);
const idr = annexB([ 0x65, 0x01, 0x02 ]);
const delta = annexB([ 0x41, 0x03, 0x04 ]);

function mockGlobal(t, key, value)
{
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable : true, writable : true });
    t.after(() => {
        if (previous)
            Object.defineProperty(globalThis, key, previous);
        else
            delete globalThis[key];
    });
}

function createHarness(t)
{
    const decoders = [];
    const events = [];
    const drawCallbacks = new Map();
    let drawId = 0;
    mockGlobal(t, "VideoDecoder", class {
        decodeQueueSize = 0;
        chunks = [];

        constructor(callbacks)
        {
            this.callbacks = callbacks;
            decoders.push(this);
        }
        configure(options)
        {
            this.options = options;
            this.state = "configured";
        }
        decode(chunk)
        {
            this.chunks.push(chunk);
        }
        close()
        {
            this.state = "closed";
        }
        output(timestamp, displayWidth = 480, displayHeight = 1080)
        {
            const frame = { timestamp, displayWidth, displayHeight, closed : false, close() { this.closed = true; } };
            this.callbacks.output(frame);
            return frame;
        }
    });
    mockGlobal(t, "EncodedVideoChunk", class {
        constructor(options)
        {
            Object.assign(this, options);
        }
    });
    mockGlobal(t, "requestAnimationFrame", (callback) => {
        drawCallbacks.set(++drawId, callback);
        return drawId;
    });
    mockGlobal(t, "cancelAnimationFrame", (id) => drawCallbacks.delete(id));

    const canvas = {
        width : 0,
        height : 0,
        getContext : () => ({
            drawImage : (frame) => events.push(`draw ${frame.timestamp}`),
            clearRect : () => events.push("clear"),
        }),
    };
    const start = (bufferMs = 0) => {
        const decoder = createMirrorDecoder({
            canvas,
            bufferMs,
            onFirstFrame : () => events.push("ready"),
            onKeyFrameNeeded : () => events.push("keyframe request"),
        });
        decoder.push({ config : true, data : config });
        return decoder;
    };
    const key = (decoder, pts) => decoder.push({ keyFrame : true, pts, data : idr });
    const next = (decoder, pts) => decoder.push({ keyFrame : false, pts, data : delta });
    const paint = () => {
        const callbacks = [...drawCallbacks.values()];
        drawCallbacks.clear();
        for (const callback of callbacks)
            callback();
    };
    return { canvas, decoders, events, start, key, next, paint };
}

test("Annex-B 关键帧前补入独立的 SPS/PPS config 包", (t) => {
    const { start, key, next, decoders } = createHarness(t);
    const preview = start();
    key(preview, 1);
    next(preview, 2);

    const [decoder] = decoders;
    assert.equal(decoder.options.codec, "avc1.640033");
    assert.deepEqual(decoder.chunks[0].data, new Uint8Array([...config, ...idr ]));
    assert.deepEqual(decoder.chunks[1].data, delta);
});

test("切换画质时保留已绘制的画面，直到新预览绘制首帧", (t) => {
    const { start, key, decoders, events, canvas, paint } = createHarness(t);
    const oldPreview = start();
    key(oldPreview, 1);
    decoders[0].output(1, 1080, 2400);
    paint();
    const pending = decoders[0].output(2, 1080, 2400);
    oldPreview.reset({ preserveFrame : true });
    const preview = start();
    key(preview, 3);
    assert.equal(canvas.width, 1080);
    assert.equal(pending.closed, true);
    assert.equal(decoders[0].output(2).closed, true);

    decoders[1].output(3, 540, 1200);
    assert.deepEqual(events, ["draw 1", "ready"]);
    paint();
    assert.equal(canvas.width, 540);
    preview.reset();
    assert.deepEqual(events, ["draw 1", "ready", "draw 3", "ready", "clear"]);
});

test("多张解码画面等待同一次刷新时只绘制最新一张", (t) => {
    const { start, key, next, decoders, events, paint } = createHarness(t);
    const preview = start();
    key(preview, 1);
    next(preview, 2);
    const old = decoders[0].output(1);
    const latest = decoders[0].output(2);
    assert.equal(old.closed, true);
    assert.equal(latest.closed, false);
    assert.deepEqual(events, []);
    paint();
    assert.deepEqual(events, ["draw 2", "ready"]);
    assert.equal(latest.closed, true);
});

test("无线投屏按时间戳分开绘制同时到达的两帧，超时只绘制最新帧", (t) => {
    let now = 100;
    t.mock.method(performance, "now", () => now);
    const { start, key, decoders, events, paint } = createHarness(t);
    const preview = start(16);
    key(preview, 0);
    const [decoder] = decoders;
    decoder.output(0);
    decoder.output(16667);
    paint();
    assert.deepEqual(events, ["draw 0", "ready"]);
    now += 17;
    paint();
    assert.deepEqual(events, ["draw 0", "ready", "draw 16667"]);
    const stale = decoder.output(33334);
    decoder.output(50001);
    now += 60;
    paint();
    assert.equal(stale.closed, true);
    assert.deepEqual(events, ["draw 0", "ready", "draw 16667", "draw 50001"]);
    const pending = decoder.output(66668);
    preview.reset();
    paint();
    assert.equal(pending.closed, true);
    assert.equal(events.at(-1), "clear");
});

test("鼠标操作期间缩短无线等待，操作结束后恢复正常节奏", (t) => {
    let now = 100;
    t.mock.method(performance, "now", () => now);
    const { start, key, decoders, events, paint } = createHarness(t);
    const preview = start(16);
    key(preview, 0);
    decoders[0].output(0);
    now += 8;
    paint();
    assert.deepEqual(events, []);
    preview.notifyInput();
    paint();
    assert.deepEqual(events, ["draw 0", "ready"]);
    now = 300;
    decoders[0].output(200000);
    now += 8;
    paint();
    assert.equal(events.length, 2);
    now += 8;
    paint();
    assert.equal(events.at(-1), "draw 200000");
    preview.reset();
});

test("短时间涌入超过八帧时继续解码，刷新时只显示最新结果", (t) => {
    t.mock.method(performance, "now", () => 100);
    const { start, key, next, decoders, events, paint } = createHarness(t);
    const preview = start();
    key(preview, 1);
    for (let pts = 2; pts <= 12; pts++)
        next(preview, pts);
    assert.equal(decoders[0].chunks.length, 12);
    for (let pts = 1; pts <= 12; pts++)
        decoders[0].output(pts);
    paint();
    assert.deepEqual(events, ["draw 12", "ready"]);
});

test("持续解码积压时用自然关键帧恢复，期间不重启手机编码器", (t) => {
    t.mock.timers.enable({ apis : [ "setTimeout" ] });
    let now = 100;
    t.mock.method(performance, "now", () => now);
    const { start, key, next, decoders, events } = createHarness(t);
    const preview = start();
    key(preview, 1);
    for (let pts = 2; pts <= 8; pts++)
        next(preview, pts);
    const [old] = decoders;
    assert.equal(old.chunks.length, 8);
    assert.equal(old.decodeQueueSize, 0);

    now += 180;
    next(preview, 9);
    t.mock.timers.tick(1000);
    next(preview, 10);
    assert.equal(old.state, "closed");
    assert.equal(decoders.length, 1);
    assert.deepEqual(events, []);
    assert.equal(old.output(8).closed, true);

    key(preview, 11);
    next(preview, 12);
    t.mock.timers.tick(500);
    assert.deepEqual(decoders[1].chunks.map((chunk) => chunk.type), [ "key", "delta" ]);
    assert.deepEqual(events, []);
});

test("解码队列达到上限时，等待关键帧超时才请求手机恢复", (t) => {
    t.mock.timers.enable({ apis : [ "setTimeout" ] });
    t.mock.method(performance, "now", () => 100);
    const { start, key, next, decoders, events } = createHarness(t);
    const preview = start();
    key(preview, 1);
    for (let pts = 2; pts <= 25; pts++)
        next(preview, pts);
    assert.equal(decoders[0].chunks.length, 24);
    assert.equal(decoders[0].state, "closed");
    t.mock.timers.tick(1499);
    assert.deepEqual(events, []);
    t.mock.timers.tick(1);
    assert.deepEqual(events, ["keyframe request"]);
});

test("旋转后的新配置清理旧待绘制画面，继续当前投屏会话", (t) => {
    const { start, key, decoders, events, canvas, paint } = createHarness(t);
    const preview = start();
    key(preview, 1);
    decoders[0].output(1);
    paint();
    const old = decoders[0].output(2);
    preview.push({ config : true, data : annexB([ 0x67, 0x64, 0x00, 0x32 ], [ 0x68, 0xee, 0x3c, 0x80 ]) });
    assert.equal(old.closed, true);
    assert.equal(decoders[0].state, "closed");

    key(preview, 3);
    assert.equal(decoders[1].options.codec, "avc1.640032");
    decoders[1].output(3, 1080, 480);
    paint();
    assert.equal(canvas.width, 1080);
    assert.deepEqual(events, ["draw 1", "ready", "draw 3"]);
});

test("quality changes preserve the previous frame until the new decoder draws", (t) => {
    const { start, key, decoders, canvas, events, paint } = createHarness(t);
    const oldDecoder = start();
    key(oldDecoder, 0);
    decoders[0].output(0, 1080, 2400);
    paint();
    oldDecoder.reset({ preserveFrame: true });
    assert.equal(decoders[0].output(1, 720, 1600).closed, true);
    const newDecoder = start();
    key(newDecoder, 0);
    assert.equal(canvas.width, 1080);
    assert.deepEqual(events, ["draw 0", "ready"]);
    decoders[1].output(0, 540, 1200);
    paint();
    decoders[1].output(1, 540, 1200);
    paint();
    assert.equal(canvas.width, 540);
    newDecoder.reset();
    assert.deepEqual(events, ["draw 0", "ready", "draw 0", "ready", "draw 1", "clear"]);
});
