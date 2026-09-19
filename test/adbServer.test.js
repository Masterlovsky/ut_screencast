import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { createAdbServerGate } = require("../src/preload/adbServer.cjs");

test("concurrent callers share one ADB server startup", async () => {
    let calls = 0;
    let release;
    const started = new Promise((resolve) => { release = resolve; });
    const ensureReady = createAdbServerGate(async () => {
        calls += 1;
        await started;
        return { code: 0, stdout: "", stderr: "" };
    });

    const first = ensureReady();
    const second = ensureReady();
    assert.equal(calls, 0);
    release();
    await Promise.all([first, second]);
    await ensureReady();

    assert.equal(calls, 1);
});

test("failed ADB server startup can be retried", async () => {
    let calls = 0;
    const ensureReady = createAdbServerGate(async () => {
        calls += 1;
        return calls === 1
            ? { code: 1, stdout: "", stderr: "startup failed" }
            : { code: 0, stdout: "", stderr: "" };
    });

    assert.equal((await ensureReady()).code, 1);
    assert.equal((await ensureReady()).code, 0);
    await ensureReady();

    assert.equal(calls, 2);
});
