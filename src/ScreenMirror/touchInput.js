import { createPointerMoves } from "./pointerMoves.js";
import { ACTION_DOWN, ACTION_UP, ACTION_MOVE, BUTTON_PRIMARY } from "../utils/scrcpy/controlMessages.js";

// Positions are in CSS pixels; scrcpy expects coordinates relative to the displayed video size.
export function mapVideoPoint(surface, event, clamp = false) {
    if (!surface)
        return null;
    const { rect, width, height } = surface;
    const scale = Math.min(rect.width / width, rect.height / height);
    if (!(width > 0 && height > 0 && scale > 0 && Number.isFinite(scale)))
        return null;
    const x = (event.clientX - rect.left - (rect.width - width * scale) / 2) / scale;
    const y = (event.clientY - rect.top - (rect.height - height * scale) / 2) / scale;
    if (!Number.isFinite(x) || !Number.isFinite(y))
        return null;
    if (!clamp && (x < 0 || y < 0 || x >= width || y >= height))
        return null;
    return {
        x: Math.min(width - 1, Math.max(0, Math.round(x))),
        y: Math.min(height - 1, Math.max(0, Math.round(y))),
    };
}

export function createMirrorTouchInput({ getSurface, getSize = getSurface, sendTouch }) {
    const active = new Map();
    const emit = (action, id, point, touch, cleanup = false) => sendTouch({
        action, pointerId: id, ...point,
        screenWidth: touch.width, screenHeight: touch.height,
        pressure: action === ACTION_UP ? 0 : 1,
        actionButton: action === ACTION_DOWN ? BUTTON_PRIMARY : 0,
        buttons: action === ACTION_UP ? 0 : BUTTON_PRIMARY,
    }, cleanup);
    const moves = createPointerMoves((id, point) => {
        const touch = active.get(id);
        if (touch) {
            const size = getSize();
            if (size?.width === touch.width && size.height === touch.height) {
                touch.last = point;
                emit(ACTION_MOVE, id, point, touch);
            }
        }
    });
    const currentPoint = (event, touch) => {
        const surface = getSurface();
        // A gesture must not switch to new coordinate dimensions in the middle of a drag.
        if (surface?.width !== touch.width || surface?.height !== touch.height)
            return null;
        return mapVideoPoint(surface, event, true);
    };
    const releaseCapture = (id, touch) => {
        try {
            if (touch.target.hasPointerCapture?.(id))
                touch.target.releasePointerCapture(id);
        } catch { /* already lost */ }
    };
    const cancel = (id) => {
        const touch = active.get(id);
        if (!touch)
            return;
        moves.cancel(id);
        active.delete(id);
        // Stock scrcpy 4.1 retires finger IDs on ACTION_UP, not ACTION_CANCEL.
        // Best-effort release at the last sent position; don't flush a queued MOVE or use the cancel event's coordinates.
        emit(ACTION_UP, id, touch.last, touch, true);
        releaseCapture(id, touch);
    };

    return {
        down(event) {
            const id = event.pointerId;
            if (event.button !== 0 || active.has(id))
                return;
            const surface = getSurface();
            const point = mapVideoPoint(surface, event);
            if (!point)
                return;
            const target = event.currentTarget;
            try { target.setPointerCapture(id); }
            catch { return; }
            event.preventDefault();
            const touch = { width: surface.width, height: surface.height, target, last: point };
            active.set(id, touch);
            moves.begin(id, point);
            emit(ACTION_DOWN, id, point, touch);
        },
        move(event) {
            const id = event.pointerId;
            const touch = active.get(id);
            if (!touch || !moves.accepts(id, event.type === "pointerrawupdate"))
                return;
            const point = currentPoint(event, touch);
            if (point)
                moves.move(id, point);
            else
                cancel(id);
        },
        up(event) {
            const id = event.pointerId;
            const touch = active.get(id);
            if (!touch)
                return;
            event.preventDefault();
            const point = currentPoint(event, touch);
            if (!point) {
                cancel(id);
                return;
            }
            // Normal releases retain the final coalesced MOVE.
            moves.end(id);
            active.delete(id);
            emit(ACTION_UP, id, point, touch);
            releaseCapture(id, touch);
        },
        cancel(event) {
            cancel(event.pointerId);
        },
        cancelAll() {
            for (const id of active.keys())
                cancel(id);
        },
        clear() {
            // Disconnected: never send cleanup packets into a later session.
            moves.clear();
            const captured = [...active];
            active.clear();
            for (const [id, touch] of captured)
                releaseCapture(id, touch);
        },
    };
}
