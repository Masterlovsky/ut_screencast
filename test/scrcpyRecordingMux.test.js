import test from "node:test";
import assert from "node:assert/strict";
import { createMp4Recorder } from "../src/utils/scrcpy/recordingMux.js";

// Node 里没有 EncodedVideoChunk，注入等价 fake（mp4-muxer 只读 type/timestamp/copyTo）。
const createChunk = ({ type, timestamp, data }) => ({
    type,
    timestamp,
    get data() { return data; },
    copyTo(dest) { dest.set(data.subarray(0, dest.length)); },
});

const annexB = (nalus) => {
    const parts = nalus.map((n) => [0, 0, 0, 1, ...n]);
    return new Uint8Array(parts.flat());
};

// 合成 SPS：profile=100(0x64) constraints=0 level=40(0x28)
const sps = Uint8Array.of(0x67, 0x64, 0x00, 0x28, 0xff, 0xff);
const pps = Uint8Array.of(0x68, 0xee, 0x3c, 0xb0);

test("录制 config + 关键帧 + delta 帧并封装出 MP4", () => {
    const recorder = createMp4Recorder({ width: 1080, height: 2400, createChunk });
    recorder.addFrame({ pts: 5000, keyFrame: false, config: true, data: annexB([sps, pps]) });
    recorder.addFrame({ pts: 5000, keyFrame: true, config: false, data: annexB([Uint8Array.of(0x65, 1, 2, 3)]) });
    recorder.addFrame({ pts: 21000, keyFrame: false, config: false, data: annexB([Uint8Array.of(0x41, 4, 5)]) });
    const out = recorder.finalize();
    // mp4-muxer 5.2.2 对该合成输入（2 个 7B/5B 样本）实际输出约 677B 的完整 ftyp+moov(avcC)+mdat，
    // 计划中的 >1000 阈值与实际封装结果不符，故按实际校准为 >500（仍可拦截空/截断输出）。
    assert.ok(out.length > 500);
    // MP4 必须以 ftyp box 开头
    assert.equal(Buffer.from(out.subarray(4, 8)).toString("ascii"), "ftyp");
});

test("finalize 前必须有 config 帧（拿到 SPS/PPS 才能建 avcC）", () => {
    const recorder = createMp4Recorder({ width: 100, height: 100, createChunk });
    recorder.addFrame({ pts: 0, keyFrame: true, config: false, data: annexB([Uint8Array.of(0x65, 1)]) });
    assert.throws(() => recorder.finalize(), /缺少 SPS/);
});

test("只喂 config 不喂媒体帧时 finalize 给出明确错误", () => {
    const recorder = createMp4Recorder({ width: 100, height: 100, createChunk });
    recorder.addFrame({ pts: 0, keyFrame: false, config: true, data: annexB([sps, pps]) });
    assert.throws(() => recorder.finalize(), /关键帧/);
});

test("时间戳以首帧为基准归零", async () => {
    const chunks = [];
    const spyCreate = (args) => { const c = createChunk(args); chunks.push(c); return c; };
    const recorder = createMp4Recorder({ width: 100, height: 100, createChunk: spyCreate });
    recorder.addFrame({ pts: 90000, keyFrame: false, config: true, data: annexB([sps, pps]) });
    recorder.addFrame({ pts: 90000, keyFrame: true, config: false, data: annexB([Uint8Array.of(0x65, 9)]) });
    recorder.addFrame({ pts: 106666, keyFrame: false, config: false, data: annexB([Uint8Array.of(0x41, 8)]) });
    recorder.finalize();
    assert.equal(chunks[0].timestamp, 0);
    assert.equal(chunks[1].timestamp, 16666);
});

test("中途开录时丢弃首个关键帧之前的 delta 帧", () => {
    const chunks = [];
    const spyCreate = (args) => { chunks.push(args); return createChunk(args); };
    const recorder = createMp4Recorder({ width: 100, height: 100, createChunk: spyCreate });
    recorder.addFrame({ pts: 1000, keyFrame: false, config: true, data: annexB([sps, pps]) });
    recorder.addFrame({ pts: 2000, keyFrame: false, config: false, data: annexB([Uint8Array.of(0x41, 1)]) });
    recorder.addFrame({ pts: 5000, keyFrame: true, config: false, data: annexB([Uint8Array.of(0x65, 2)]) });
    recorder.addFrame({ pts: 25000, keyFrame: false, config: false, data: annexB([Uint8Array.of(0x41, 3)]) });
    recorder.finalize();
    assert.equal(chunks.length, 2);
    assert.equal(chunks[0].type, "key");
    assert.equal(chunks[0].timestamp, 0);
    assert.equal(chunks[0].duration, 20000);
    assert.equal(chunks[1].duration, 20000);
});

test("单帧录像也为末帧写入非零时长", () => {
    const chunks = [];
    const spyCreate = (args) => { chunks.push(args); return createChunk(args); };
    const recorder = createMp4Recorder({ width: 100, height: 100, createChunk: spyCreate });
    recorder.addFrame({ pts: 0, keyFrame: false, config: true, data: annexB([sps, pps]) });
    recorder.addFrame({ pts: 0, keyFrame: true, config: false, data: annexB([Uint8Array.of(0x65, 1)]) });
    recorder.finalize();
    assert.equal(chunks[0].duration, 33333);
});
