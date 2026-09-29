import assert from "node:assert/strict";
import test from "node:test";
import { createThumbnailQueue } from "../src/utils/thumbnailQueue.js";

test("thumbnail queue bounds simultaneous work and drops cancelled pending requests", async () => {
    const enqueue = createThumbnailQueue(2);
    const releases = [];
    let active = 0;
    let peak = 0;
    let cancelledRan = false;
    const work = () => new Promise(resolve => {
        active++;
        peak = Math.max(peak, active);
        releases.push(() => { active--; resolve("ok"); });
    });
    const first = enqueue(work, new AbortController().signal);
    const second = enqueue(work, new AbortController().signal);
    const controller = new AbortController();
    const cancelled = enqueue(() => { cancelledRan = true; }, controller.signal);
    const rejected = assert.rejects(cancelled, /Cancelled/);
    const fourth = enqueue(work, new AbortController().signal);
    controller.abort();
    await Promise.resolve();
    assert.equal(active, 2);
    releases.shift()();
    await first;
    // Flush the queue's finally callback and the next work microtask.
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(active, 2);
    while (releases.length) releases.shift()();
    await Promise.all([second, fourth, rejected]);
    assert.equal(peak, 2);
    assert.equal(cancelledRan, false);
});

test("failed thumbnail does not block the queue", async () => {
    const enqueue = createThumbnailQueue(1);
    const failed = enqueue(() => { throw new Error("bad image"); }, new AbortController().signal);
    const next = enqueue(() => "next image", new AbortController().signal);
    await assert.rejects(failed, /bad image/);
    assert.equal(await next, "next image");
});
