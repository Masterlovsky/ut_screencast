// test/scrcpyStreamParser.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { createVideoStreamParser, splitAnnexBNalus } from "../src/utils/scrcpy/streamParser.js";

const collect = () => {
    const events = [];
    const parser = createVideoStreamParser({
        onDeviceName: (name) => events.push(["name", name]),
        onCodecId: (id) => events.push(["codec", id]),
        onSessionMeta: (m) => events.push(["meta", m]),
        onFrame: (f) => events.push(["frame", f]),
    });
    return { events, parser };
};

const deviceName = (name) => {
    const buf = new Uint8Array(64);
    buf.set(new TextEncoder().encode(name), 0);
    return buf;
};

const frameHeader = (pts, flags) => {
    // 真实线格式：帧头 12B = ptsAndFlags(8B) + size(4B)；此处只写前 8B，size 由 frame() 紧随的 4B 块补齐
    const buf = new Uint8Array(8);
    const dv = new DataView(buf.buffer);
    dv.setUint32(0, Math.floor(pts / 4294967296) | flags);
    dv.setUint32(4, pts % 4294967296);
    return buf;
};

const concat = (...chunks) => {
    const len = chunks.reduce((n, c) => n + c.length, 0);
    const out = new Uint8Array(len);
    let o = 0;
    for (const c of chunks) { out.set(c, o); o += c.length; }
    return out;
};

const sessionMeta = (w, h, clientResize = false) => {
    const buf = new Uint8Array(12);
    const dv = new DataView(buf.buffer);
    dv.setInt32(0, -2147483648 | (clientResize ? 1 : 0)); // 0x80000000
    dv.setInt32(4, w);
    dv.setInt32(8, h);
    return buf;
};

const frame = (pts, data, keyFrame = false, config = false) => {
    const flags = config ? 0x40000000 : keyFrame ? 0x20000000 : 0;
    const header = frameHeader(pts, flags);
    const size = new Uint8Array(4);
    new DataView(size.buffer).setInt32(0, data.length);
    return [header, size, data];
};

test("完整握手 + 两帧", () => {
    const { events, parser } = collect();
    parser.push(Uint8Array.of(0));                       // dummy byte
    parser.push(deviceName("Pixel 8"));
    const codec = new Uint8Array(4);
    new DataView(codec.buffer).setInt32(0, 0x68323634);  // "h264"
    parser.push(codec);
    parser.push(sessionMeta(1080, 2400));
    parser.push(concat(...frame(1000, Uint8Array.of(1, 2, 3), true)));
    parser.push(concat(...frame(33333, Uint8Array.of(4, 5))));
    assert.deepEqual(events[0], ["name", "Pixel 8"]);
    assert.deepEqual(events[1], ["codec", 0x68323634]);
    assert.deepEqual(events[2], ["meta", { width: 1080, height: 2400, clientResize: false }]);
    assert.deepEqual(events[3], ["frame", { pts: 1000, keyFrame: true, config: false, data: Uint8Array.of(1, 2, 3) }]);
    assert.deepEqual(events[4], ["frame", { pts: 33333, keyFrame: false, config: false, data: Uint8Array.of(4, 5) }]);
});

test("跨 push 任意切分（逐字节喂）也能完整解析", () => {
    const { events, parser } = collect();
    const stream = concat(
        Uint8Array.of(0),
        deviceName("X"),
        (() => { const c = new Uint8Array(4); new DataView(c.buffer).setInt32(0, 7); return c; })(),
        sessionMeta(720, 1280),
        ...frame(0, Uint8Array.of(9), true, true), // config 包
    );
    for (const b of stream) parser.push(Uint8Array.of(b));
    assert.deepEqual(events[0], ["name", "X"]);
    assert.deepEqual(events[1], ["codec", 7]);
    assert.deepEqual(events[2], ["meta", { width: 720, height: 1280, clientResize: false }]);
    assert.deepEqual(events[3], ["frame", { pts: 0, keyFrame: false, config: true, data: Uint8Array.of(9) }]);
});

test("流中再次出现 session meta（旋转）", () => {
    const { events, parser } = collect();
    parser.push(Uint8Array.of(0));
    parser.push(deviceName("d"));
    const codec = new Uint8Array(4);
    parser.push(codec);
    parser.push(sessionMeta(1080, 2400));
    parser.push(sessionMeta(2400, 1080, true));
    parser.push(concat(...frame(1, Uint8Array.of(1))));
    assert.equal(events.filter((e) => e[0] === "meta").length, 2);
    assert.deepEqual(events[3], ["meta", { width: 2400, height: 1080, clientResize: true }]);
    assert.deepEqual(events[4], ["frame", { pts: 1, keyFrame: false, config: false, data: Uint8Array.of(1) }]);
});

test("大 pts（超过 2^32）不被 flags 破坏", () => {
    const { events, parser } = collect();
    parser.push(Uint8Array.of(0));
    parser.push(deviceName("d"));
    parser.push(new Uint8Array(4));
    parser.push(sessionMeta(1, 1));
    const bigPts = 5000000000; // 5e9 µs
    parser.push(concat(...frame(bigPts, Uint8Array.of(1), true)));
    assert.equal(events.at(-1)[1].pts, bigPts);
});

test("splitAnnexBNalus 拆分两种起始码", () => {
    const nalus = splitAnnexBNalus(Uint8Array.of(
        0, 0, 0, 1, 0x67, 0x64, // SPS
        0, 0, 0, 1, 0x68, // PPS
        0, 0, 1, 0x65, 0x88, 0x99, // IDR (3 字节起始码)
    ));
    assert.equal(nalus.length, 3);
    assert.deepEqual([...nalus[0]], [0x67, 0x64]);
    assert.deepEqual([...nalus[1]], [0x68]);
    assert.deepEqual([...nalus[2]], [0x65, 0x88, 0x99]);
});

test("同一带偏移的块中解出握手、零长度帧、多帧和旋转", () => {
    const { events, parser } = collect();
    const bytes = concat(Uint8Array.of(99, 0), deviceName("test"), new Uint8Array(4),
        sessionMeta(1080, 1920), ...frame(0, new Uint8Array(0), false, true),
        ...frame(1234, Uint8Array.of(9, 8, 7), true), sessionMeta(1920, 1080, true),
        ...frame(2345, Uint8Array.of(6, 5)), Uint8Array.of(99));
    parser.push(bytes.subarray(1, -1));
    parser.push(new Uint8Array(0));
    assert.deepEqual(events[3], ["frame", { pts: 0, keyFrame: false, config: true, data: new Uint8Array(0) }]);
    assert.deepEqual(events[4], ["frame", { pts: 1234, keyFrame: true, config: false, data: Uint8Array.of(9, 8, 7) }]);
    assert.deepEqual(events[5], ["meta", { width: 1920, height: 1080, clientResize: true }]);
    assert.deepEqual(events[6], ["frame", { pts: 2345, keyFrame: false, config: false, data: Uint8Array.of(6, 5) }]);
    assert.equal(events.length, 7);
});

test("大帧分片只在凑齐后复制一次，后续帧不改变已经返回的数据", (t) => {
    const S = 1024 * 1024;
    const data = Uint8Array.from({ length: S }, (_, i) => i % 251);
    const { events, parser } = collect();
    parser.push(concat(Uint8Array.of(0), deviceName("d"), new Uint8Array(4), sessionMeta(1080, 1920)));
    parser.push(concat(...frame(1, data, true).slice(0, 2)));
    const set = t.mock.method(Uint8Array.prototype, "set");
    for (let offset = 0; offset < S; offset += 65536) {
        parser.push(data.subarray(offset, offset + 65536));
        if (offset + 65536 < S) assert.equal(events.length, 3);
    }
    const copied = set.mock.calls.reduce((n, call) => n + call.arguments[0].length, 0);
    assert.equal(copied, S);
    parser.push(concat(...frame(2, Uint8Array.of(8, 9))));
    assert.equal(events.length, 5);
    assert.equal(events[3][1].pts, 1);
    assert.deepEqual(events[3][1].data, data);
    assert.deepEqual(events[4][1].data, Uint8Array.of(8, 9));
});

test("任意切分与一次性输入的多帧输出一致", () => {
    const stream = concat(Uint8Array.of(0), deviceName("跨块"), new Uint8Array(4), sessionMeta(1080, 1920),
        ...frame(1, Uint8Array.of(1, 2, 3), false, true), ...frame(2, new Uint8Array(97).fill(7), true),
        sessionMeta(1920, 1080, true), ...frame(5000000001, new Uint8Array(250).fill(3)));
    const expected = collect();
    expected.parser.push(stream);
    for (let chunkSize = 1; chunkSize <= stream.length; chunkSize++) {
        const { events, parser } = collect();
        for (let start = 0; start < stream.length; start += chunkSize)
            parser.push(stream.subarray(start, start + chunkSize));
        assert.deepEqual(events, expected.events);
    }
});

test("无效的帧大小只报告一次错误，且不继续解释本会话后续字节", () => {
    const errors = [];
    const parser = createVideoStreamParser({ onError: (err) => errors.push(err), onFrame: () => assert.fail("Unexpected frame") });
    parser.push(concat(Uint8Array.of(0), deviceName("d"), new Uint8Array(4), sessionMeta(10, 20)));
    const invalid = new Uint8Array(12);
    new DataView(invalid.buffer).setInt32(8, -1);
    parser.push(invalid);
    parser.push(concat(...frame(1, Uint8Array.of(2))));
    assert.equal(errors.length, 1);
    assert.ok(errors[0] instanceof RangeError);
});
