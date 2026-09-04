// src/utils/scrcpy/keycodes.js
// DOM key → Android keycode（android.view.KeyEvent 值）。
export const KEYCODE_HOME = 3;
export const KEYCODE_BACK = 4;
export const KEYCODE_VOLUME_UP = 24;
export const KEYCODE_VOLUME_DOWN = 25;
export const KEYCODE_POWER = 26;
export const KEYCODE_SPACE = 62;
export const KEYCODE_TAB = 61;
export const KEYCODE_ENTER = 66;
export const KEYCODE_DEL = 67;
export const KEYCODE_MENU = 82;
export const KEYCODE_ESCAPE = 111;
export const KEYCODE_APP_SWITCH = 187;
export const KEYCODE_DPAD_UP = 19;
export const KEYCODE_DPAD_DOWN = 20;
export const KEYCODE_DPAD_LEFT = 21;
export const KEYCODE_DPAD_RIGHT = 22;
export const KEYCODE_DPAD_CENTER = 23;

export const META_ALT_ON = 0x2;
export const META_SHIFT_LEFT_ON = 0x40;
export const META_CTRL_ON = 0x1000;

const NAMED = {
    " ": KEYCODE_SPACE,
    Spacebar: KEYCODE_SPACE,
    Enter: KEYCODE_ENTER,
    Tab: KEYCODE_TAB,
    Backspace: KEYCODE_DEL,
    Delete: KEYCODE_DEL,
    Escape: KEYCODE_ESCAPE,
    Esc: KEYCODE_ESCAPE,
    ArrowUp: KEYCODE_DPAD_UP,
    ArrowDown: KEYCODE_DPAD_DOWN,
    ArrowLeft: KEYCODE_DPAD_LEFT,
    ArrowRight: KEYCODE_DPAD_RIGHT,
};

const SHORTCUTS = {
    home: KEYCODE_HOME,
    back: KEYCODE_BACK,
    appSwitch: KEYCODE_APP_SWITCH,
    volumeUp: KEYCODE_VOLUME_UP,
    volumeDown: KEYCODE_VOLUME_DOWN,
    power: KEYCODE_POWER,
    menu: KEYCODE_MENU,
    enter: KEYCODE_ENTER,
};

const IGNORED_KEYS = new Set([
    "Shift", "Control", "Alt", "Meta", "CapsLock", "NumLock", "ScrollLock",
    "Dead", "Process", "Unidentified", "F1", "F2", "F3", "F4", "F5", "F6",
    "F7", "F8", "F9", "F10", "F11", "F12",
]);

export function mapKeyboardEvent(e) {
    const key = typeof e?.key === "string" ? e.key : "";
    if (!key || IGNORED_KEYS.has(key)) return null;

    let keycode;
    let metaState = 0;
    if (Object.prototype.hasOwnProperty.call(NAMED, key)) {
        // NAMED 优先：单字符键里 " " 也在这里，避免被字母/数字分支漏掉
        keycode = NAMED[key];
    } else if (key.length === 1) {
        const lower = key.toLowerCase();
        if (lower >= "a" && lower <= "z") {
            keycode = 29 + (lower.charCodeAt(0) - 97);
            if (key !== lower) metaState |= META_SHIFT_LEFT_ON;
        } else if (key >= "0" && key <= "9") {
            keycode = 7 + (key.charCodeAt(0) - 48);
        } else {
            return null;
        }
    } else {
        return null;
    }

    if (e.ctrlKey) metaState |= META_CTRL_ON;
    if (e.altKey) metaState |= META_ALT_ON;
    return { keycode, metaState };
}

export function mapKeyToShortcut(name) {
    if (Object.prototype.hasOwnProperty.call(SHORTCUTS, name)) return SHORTCUTS[name];
    throw new Error("未知快捷键: " + name);
}
