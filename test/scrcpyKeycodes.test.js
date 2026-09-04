// test/scrcpyKeycodes.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { mapKeyboardEvent, mapKeyToShortcut, KEYCODE_HOME, KEYCODE_BACK } from "../src/utils/scrcpy/keycodes.js";

test("小写字母映射到 29..54", () => {
    assert.deepEqual(mapKeyboardEvent({ key: "a" }), { keycode: 29, metaState: 0 });
    assert.deepEqual(mapKeyboardEvent({ key: "z" }), { keycode: 54, metaState: 0 });
});

test("大写字母附加 SHIFT meta", () => {
    assert.deepEqual(mapKeyboardEvent({ key: "A" }), { keycode: 29, metaState: 0x40 });
});

test("数字与常用键", () => {
    assert.deepEqual(mapKeyboardEvent({ key: "0" }), { keycode: 7, metaState: 0 });
    assert.deepEqual(mapKeyboardEvent({ key: " " }), { keycode: 62, metaState: 0 });
    assert.deepEqual(mapKeyboardEvent({ key: "Enter" }), { keycode: 66, metaState: 0 });
    assert.deepEqual(mapKeyboardEvent({ key: "Backspace" }), { keycode: 67, metaState: 0 });
    assert.deepEqual(mapKeyboardEvent({ key: "ArrowLeft" }), { keycode: 21, metaState: 0 });
});

test("Ctrl/Alt 组合附加 meta", () => {
    assert.deepEqual(mapKeyboardEvent({ key: "c", ctrlKey: true }), { keycode: 31, metaState: 0x1000 });
    assert.deepEqual(mapKeyboardEvent({ key: "x", altKey: true }), { keycode: 52, metaState: 0x2 });
});

test("不可映射键返回 null，绝不返回 undefined keycode", () => {
    for (const key of ["Shift", "Control", "Alt", "Dead", "Process", "F1", "Unidentified", "ß"]) {
        const mapped = mapKeyboardEvent({ key });
        assert.ok(mapped === null || typeof mapped.keycode === "number", `bad mapping for ${key}`);
        if (["Shift", "Control", "Alt", "Process", "Unidentified", "ß", "Dead", "F1"].includes(key)) {
            assert.equal(mapped, null, `${key} 应被忽略`);
        }
    }
});

test("快捷键名到 keycode", () => {
    assert.equal(mapKeyToShortcut("home"), KEYCODE_HOME);
    assert.equal(mapKeyToShortcut("back"), KEYCODE_BACK);
    assert.equal(mapKeyToShortcut("appSwitch"), 187);
    assert.throws(() => mapKeyToShortcut("nope"), /未知快捷键/);
});
