import assert from "node:assert/strict";
import test from "node:test";
import { createMirrorTouchInput, mapVideoPoint } from "../src/ScreenMirror/touchInput.js";
import { encodeInjectTouchEvent, ACTION_DOWN, ACTION_MOVE, ACTION_UP } from "../src/utils/scrcpy/controlMessages.js";

const fixture = () => {
    const original = { width: 1080, height: 1920, rect: { left: 0, top: 0, width: 1200, height: 800 } };
    let surface = original;
    const captured = new Set();
    const sent = [];
    const target = {
        setPointerCapture(id) { captured.add(id); },
        hasPointerCapture(id) { return captured.has(id); },
        releasePointerCapture(id) { captured.delete(id); },
    };
    const event = (x = 600, y = 400, extra = {}) => ({
        type: "pointermove", button: 0, pointerId: 1, currentTarget: target,
        clientX: x, clientY: y, preventDefault() {}, ...extra,
    });
    const input = createMirrorTouchInput({
        getSurface: () => surface,
        sendTouch: (touch, cleanup) => {
            const bytes = encodeInjectTouchEvent(touch);
            const view = new DataView(bytes.buffer);
            sent.push([bytes[1], Number(view.getBigInt64(2)), view.getInt32(10), view.getInt32(14), view.getUint16(18), view.getUint16(20), cleanup]);
        },
    });
    return { input, event, sent, captured, original, setSurface: (next) => { surface = next; } };
};

test("黑边、非主键及无效画面不发触摸，滚轮命中使用相同映射", () => {
    const { input, event, original, sent, captured, setSurface } = fixture();
    for (const x of [100, 374.99, 825, 1100]) {
        assert.equal(mapVideoPoint(original, event(x)), null);
        input.down(event(x));
        input.move(event(600));
        input.up(event(600));
    }
    for (const button of [1, 2, 5]) {
        input.down(event(600, 400, { button }));
        input.up(event(600, 400, { button }));
    }
    setSurface(null);
    input.down(event());
    assert.equal(mapVideoPoint({ ...original, rect: { ...original.rect, width: 0 } }, event()), null);
    assert.deepEqual(sent, []);
    assert.equal(captured.size, 0);
});

test("主键按下在画内，移出黑边仍正确夹边并正常释放", () => {
    const { input, event, sent, captured } = fixture();
    input.down(event());
    input.down(event()); // Duplicate DOWN must not replace an active gesture.
    input.move(event(100));
    input.up(event(1100));
    input.cancel(event(1100)); // lostpointercapture after UP must not send again.
    assert.deepEqual(sent, [
        [ACTION_DOWN, 1, 540, 960, 1080, 1920, false],
        [ACTION_MOVE, 1, 0, 960, 1080, 1920, false],
        [ACTION_UP, 1, 1079, 960, 1080, 1920, false],
    ]);
    assert.equal(captured.size, 0);
});

test("取消丢弃待发移动，只用最后发送位置做兼容释放", (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    t.mock.method(performance, "now", () => 0);
    const { input, event, sent, captured } = fixture();
    input.down(event());
    input.move(event(610));
    input.move(event(790));
    input.cancel(event(0, 0, { type: "pointercancel" }));
    input.cancel(event(0, 0, { type: "lostpointercapture" }));
    t.mock.timers.tick(10);
    assert.deepEqual(sent, [
        [ACTION_DOWN, 1, 540, 960, 1080, 1920, false],
        [ACTION_MOVE, 1, 564, 960, 1080, 1920, false],
        [ACTION_UP, 1, 564, 960, 1080, 1920, true],
    ]);
    assert.equal(captured.size, 0);
    input.down(event());
    input.up(event());
    assert.deepEqual(sent.slice(-2).map((p) => p[0]), [ACTION_DOWN, ACTION_UP]);
});

test("松手正常冲刷最新待发移动，取消/失焦清理所有触点", (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    t.mock.method(performance, "now", () => 0);
    const { input, event, sent, captured } = fixture();
    input.down(event());
    input.move(event(610));
    input.move(event(620));
    input.up(event(620));
    assert.deepEqual(sent.map((p) => [p[0], p[2], p[6]]), [[0, 540, false], [2, 564, false], [2, 588, false], [1, 588, false]]);
    input.down(event());
    input.down(event(600, 500, { pointerId: 2 }));
    input.cancelAll();
    input.cancelAll();
    assert.deepEqual(sent.slice(-2).map((p) => [p[0], p[1], p[6]]), [[1, 1, true], [1, 2, true]]);
    assert.equal(captured.size, 0);
});

test("切尺寸或断开时不重放旧 MOVE；断开清理不跨会话发送", (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    let now = 0;
    t.mock.method(performance, "now", () => now);
    const { input, event, sent, original, setSurface, captured } = fixture();
    input.down(event());
    input.move(event(610));
    input.move(event(700));
    setSurface({ ...original, width: 1920, height: 1080 });
    now = 10;
    t.mock.timers.tick(10);
    input.up(event());
    assert.deepEqual(sent.slice(-1)[0], [ACTION_UP, 1, 564, 960, 1080, 1920, true]);
    assert.equal(sent.length, 3);
    setSurface(original);
    input.down(event());
    input.move(event(620));
    input.move(event(640));
    const count = sent.length;
    input.clear();
    t.mock.timers.tick(20);
    input.up(event());
    assert.equal(sent.length, count);
    assert.equal(captured.size, 0);
});
