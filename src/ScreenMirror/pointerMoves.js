// Send the leading sample immediately and retain only the newest pending position.
const MOVE_INTERVAL_MS = 8;

export function createPointerMoves(sendMove)
{
    const pointers = new Map();

    function flush(pointer)
    {
        clearTimeout(pointer.timer);
        pointer.timer = null;
        const point = pointer.pending;
        pointer.pending = null;
        if (!point || (point.x === pointer.last.x && point.y === pointer.last.y))
            return;
        pointer.last = point;
        pointer.sentAt = performance.now();
        sendMove(pointer.id, point);
    }

    return {
        begin(id, point) {
            clearTimeout(pointers.get(id)?.timer);
            pointers.set(id, { id, last : point, sentAt : -Infinity, timer : null, pending : null, raw : false });
        },
        accepts(id, raw) {
            const pointer = pointers.get(id);
            if (!pointer)
                return false;
            // Chromium also dispatches a coalesced pointermove after raw updates.
            if (raw)
                pointer.raw = true;
            return raw || !pointer.raw;
        },
        move(id, point) {
            const pointer = pointers.get(id);
            if (!pointer)
                return;
            pointer.pending = point;
            const remaining = MOVE_INTERVAL_MS - (performance.now() - pointer.sentAt);
            if (remaining <= 0)
                flush(pointer);
            else
                pointer.timer ??= setTimeout(() => flush(pointer), Math.ceil(remaining));
        },
        end(id) {
            const pointer = pointers.get(id);
            if (!pointer)
                return false;
            flush(pointer);
            pointers.delete(id);
            return true;
        },
        cancel(id) {
            const pointer = pointers.get(id);
            if (!pointer)
                return;
            clearTimeout(pointer.timer);
            pointers.delete(id);
        },
        clear() {
            for (const pointer of pointers.values())
                clearTimeout(pointer.timer);
            pointers.clear();
        },
    };
}
