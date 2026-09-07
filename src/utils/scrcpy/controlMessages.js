// src/utils/scrcpy/controlMessages.js
// scrcpy v4.1 控制报文编码（client → server，大端序）。
export const TYPE_INJECT_KEYCODE = 0;
export const TYPE_INJECT_TEXT = 1;
export const TYPE_INJECT_TOUCH_EVENT = 2;
export const TYPE_INJECT_SCROLL_EVENT = 3;
export const TYPE_BACK_OR_SCREEN_ON = 4;
export const TYPE_EXPAND_NOTIFICATION_PANEL = 5;
export const TYPE_COLLAPSE_PANELS = 7;
export const TYPE_GET_CLIPBOARD = 8;
export const TYPE_SET_CLIPBOARD = 9;
export const TYPE_SET_DISPLAY_POWER = 10;
export const TYPE_RESET_VIDEO = 17;

export const ACTION_DOWN = 0;
export const ACTION_UP = 1;
export const ACTION_MOVE = 2;
export const BUTTON_PRIMARY = 1;

export function pressureToU16(p) {
    const v = Math.min(1, Math.max(0, p));
    return v >= 1 ? 0xffff : Math.round(v * 65536);
}

export function scrollToI16(scroll) {
    const clamped = Math.min(16, Math.max(-16, scroll));
    const fixed = Math.round(clamped * 2048);
    return Math.max(-32768, Math.min(32767, fixed));
}

// DOM wheel 的正方向与 Android 注入滚动相反。保留触控板的小数精度，不能把
// 每个高频小增量都强制放大成一个完整刻度，否则一次手势会连续翻动多个页面。
export function wheelDeltaToScrollTicks(delta, deltaMode = 0) {
    if (!Number.isFinite(delta) || delta === 0) return 0;
    // WheelEvent: 0=像素、1=行、2=页。Chromium 下鼠标一格通常约为 100px。
    const pixelDelta = deltaMode === 1
        ? delta * (100 / 3)
        : deltaMode === 2 ? delta * 100 : delta;
    return Math.max(-3, Math.min(3, -pixelDelta / 100));
}

export function encodeInjectKeycode({ action, keycode, repeat = 0, metaState = 0 }) {
    const buf = new Uint8Array(14);
    const dv = new DataView(buf.buffer);
    buf[0] = TYPE_INJECT_KEYCODE;
    buf[1] = action & 0xff;
    dv.setInt32(2, keycode);
    dv.setInt32(6, repeat);
    dv.setInt32(10, metaState);
    return buf;
}

export function encodeInjectTouchEvent({
    action, pointerId, x, y, screenWidth, screenHeight,
    pressure = 1, actionButton = 0, buttons = 0,
}) {
    const buf = new Uint8Array(32);
    const dv = new DataView(buf.buffer);
    buf[0] = TYPE_INJECT_TOUCH_EVENT;
    buf[1] = action & 0xff;
    dv.setBigInt64(2, BigInt(pointerId));
    dv.setInt32(10, Math.round(x));
    dv.setInt32(14, Math.round(y));
    dv.setUint16(18, screenWidth);
    dv.setUint16(20, screenHeight);
    dv.setUint16(22, pressureToU16(pressure));
    dv.setInt32(24, actionButton);
    dv.setInt32(28, buttons);
    return buf;
}

export function encodeScrollEvent({ x, y, screenWidth, screenHeight, hScroll = 0, vScroll = 0, buttons = 0 }) {
    const buf = new Uint8Array(21);
    const dv = new DataView(buf.buffer);
    buf[0] = TYPE_INJECT_SCROLL_EVENT;
    dv.setInt32(1, Math.round(x));
    dv.setInt32(5, Math.round(y));
    dv.setUint16(9, screenWidth);
    dv.setUint16(11, screenHeight);
    dv.setInt16(13, scrollToI16(hScroll));
    dv.setInt16(15, scrollToI16(vScroll));
    dv.setInt32(17, buttons);
    return buf;
}

export function encodeBackOrScreenOn(action) {
    return Uint8Array.of(TYPE_BACK_OR_SCREEN_ON, action & 0xff);
}

export function encodeSetClipboard({ text, paste = false, sequence = 0 }) {
    const payload = new TextEncoder().encode(String(text));
    const buf = new Uint8Array(14 + payload.length);
    const dv = new DataView(buf.buffer);
    buf[0] = TYPE_SET_CLIPBOARD;
    dv.setBigInt64(1, BigInt(sequence));
    buf[9] = paste ? 1 : 0;
    dv.setUint32(10, payload.length);
    buf.set(payload, 14);
    return buf;
}

export function encodeSetDisplayPower(on) {
    return Uint8Array.of(TYPE_SET_DISPLAY_POWER, on ? 1 : 0);
}

export function encodeResetVideo() {
    return Uint8Array.of(TYPE_RESET_VIDEO);
}

export function encodeSimple(type) {
    return Uint8Array.of(type);
}
