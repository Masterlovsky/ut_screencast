import assert from "node:assert/strict";
import test from "node:test";
import {createPointerMoves} from "../src/ScreenMirror/pointerMoves.js";

test("高频拖动发送首个位置、最新位置和松手前的位置，忽略重复事件", (t) => {
    t.mock.timers.enable({ apis : ["setTimeout"] });
    let now = 0;
    t.mock.method(performance, "now", () => now);
    const sent = [];
    const pointers = createPointerMoves((id, point) => sent.push(point.x));
    pointers.begin(1, { x : 0, y : 0 });
    assert.equal(pointers.accepts(1, true), true);
    assert.equal(pointers.accepts(1, false), false);
    for (let x = 0; x <= 6; x++)
        pointers.move(1, { x, y : 0 });
    assert.deepEqual(sent, [1]);
    now += 8;
    t.mock.timers.tick(8);
    assert.deepEqual(sent, [1, 6]);
    pointers.move(1, { x : 7, y : 0 });
    assert.equal(pointers.end(1), true);
    assert.equal(pointers.end(1), false);
    t.mock.timers.tick(20);
    assert.deepEqual(sent, [1, 6, 7]);
});

test("普通移动事件可独立工作，断开时取消未发送的位置", (t) => {
    t.mock.timers.enable({ apis : ["setTimeout"] });
    const sent = [];
    const pointers = createPointerMoves((id, point) => sent.push(point.x));
    pointers.begin(1, { x : 0, y : 0 });
    assert.equal(pointers.accepts(1, false), true);
    pointers.move(1, { x : 1, y : 0 });
    pointers.move(1, { x : 2, y : 0 });
    pointers.clear();
    t.mock.timers.tick(20);
    assert.deepEqual(sent, [1]);
});
