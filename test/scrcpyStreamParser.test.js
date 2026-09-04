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
