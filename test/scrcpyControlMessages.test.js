// test/scrcpyControlMessages.test.js
import test from "node:test";
import assert from "node:assert/strict";
import {
    TYPE_INJECT_KEYCODE, TYPE_INJECT_TOUCH_EVENT, TYPE_SET_CLIPBOARD, TYPE_RESET_VIDEO,
    encodeInjectKeycode, encodeInjectTouchEvent, encodeScrollEvent,
    encodeBackOrScreenOn, encodeSetClipboard, encodeSetDisplayPower, encodeResetVideo,
    encodeSimple, scrollToI16, pressureToU16, wheelDeltaToScrollTicks,
} from "../src/utils/scrcpy/controlMessages.js";

const hex = (u8) => Buffer.from(u8).toString("hex");

test("encodeInjectKeycode 生成 14 字节大端报文", () => {
    const msg = encodeInjectKeycode({ action: 0, keycode: 3, repeat: 0, metaState: 0x40 });
    assert.equal(msg.length, 14);
    assert.equal(msg[0], TYPE_INJECT_KEYCODE);
    assert.equal(msg[1], 0);
    // keycode i32 BE
    assert.equal(hex(msg.subarray(2, 6)), "00000003");
    // metaState i32 BE
    assert.equal(hex(msg.subarray(10, 14)), "00000040");
});

test("encodeInjectTouchEvent 布局与定点压力", () => {
    const msg = encodeInjectTouchEvent({
        action: 0, pointerId: 5, x: 100, y: 200,
        screenWidth: 1080, screenHeight: 2400, pressure: 1, buttons: 1,
    });
    assert.equal(msg.length, 32);
    assert.equal(msg[0], TYPE_INJECT_TOUCH_EVENT);
    const dv = new DataView(msg.buffer, msg.byteOffset, msg.byteLength);
    assert.equal(dv.getBigInt64(2), 5n);
    assert.equal(dv.getInt32(10), 100);
    assert.equal(dv.getInt32(14), 200);
    assert.equal(dv.getUint16(18), 1080);
    assert.equal(dv.getUint16(20), 2400);
    assert.equal(dv.getUint16(22), 0xffff); // pressure 1.0
    assert.equal(dv.getInt32(28), 1); // buttons
});

test("encodeScrollEvent 一个滚轮刻度编码为 2048", () => {
    const msg = encodeScrollEvent({ x: 540, y: 1200, screenWidth: 1080, screenHeight: 2400, vScroll: -1 });
    assert.equal(msg.length, 21);
    const dv = new DataView(msg.buffer, msg.byteOffset, msg.byteLength);
    assert.equal(dv.getInt32(1), 540);
    assert.equal(dv.getInt16(13), 0);      // hScroll
    assert.equal(dv.getInt16(15), -2048);  // vScroll = -1
});

test("scrollToI16 边界", () => {
    assert.equal(scrollToI16(1), 2048);
    assert.equal(scrollToI16(-1), -2048);
    assert.equal(scrollToI16(16), 32767);
    assert.equal(scrollToI16(-16), -32768);
    assert.equal(scrollToI16(100), 32767);
});

test("触控板纵向滚动映射到相反的 Android 滚动方向", () => {
    assert.equal(wheelDeltaToScrollTicks(100), -1);
    assert.equal(wheelDeltaToScrollTicks(-100), 1);
    assert.equal(wheelDeltaToScrollTicks(12), -0.12);
    assert.equal(wheelDeltaToScrollTicks(1000), -3);
    assert.equal(wheelDeltaToScrollTicks(0), 0);
});

test("触控板横向滚动保留小数精度并使用与纵轴相反的方向", () => {
    const hScroll = -wheelDeltaToScrollTicks(25);
    const msg = encodeScrollEvent({
        x: 540, y: 1200, screenWidth: 1080, screenHeight: 2400,
        hScroll, vScroll: 0,
    });
    const dv = new DataView(msg.buffer, msg.byteOffset, msg.byteLength);
    assert.equal(hScroll, 0.25);
    assert.equal(dv.getInt16(13), 512);
    assert.equal(dv.getInt16(15), 0);
});

test("行和页面模式滚轮增量会归一化", () => {
    assert.equal(wheelDeltaToScrollTicks(3, 1), -1);
    assert.equal(wheelDeltaToScrollTicks(-1, 2), 1);
});

test("pressureToU16 边界", () => {
    assert.equal(pressureToU16(1), 0xffff);
    assert.equal(pressureToU16(0.5), 0x8000);
});

test("encodeSetClipboard UTF-8 长度前缀", () => {
    const msg = encodeSetClipboard({ text: "你好", paste: true });
    const dv = new DataView(msg.buffer, msg.byteOffset, msg.byteLength);
    assert.equal(msg[0], TYPE_SET_CLIPBOARD);
    assert.equal(dv.getBigInt64(1), 0n);
    assert.equal(msg[9], 1);
    assert.equal(dv.getUint32(10), 6);
    assert.equal(Buffer.from(msg.subarray(14)).toString("utf8"), "你好");
});

test("encodeSetDisplayPower / encodeBackOrScreenOn / encodeSimple", () => {
    assert.deepEqual([...encodeSetDisplayPower(false)], [10, 0]);
    assert.deepEqual([...encodeSetDisplayPower(true)], [10, 1]);
    assert.deepEqual([...encodeBackOrScreenOn(0)], [4, 0]);
    assert.deepEqual([...encodeSimple(5)], [5]);
});

test("encodeResetVideo 请求编码器立即输出新的关键帧", () => {
    assert.equal(TYPE_RESET_VIDEO, 17);
    assert.deepEqual([...encodeResetVideo()], [17]);
});
