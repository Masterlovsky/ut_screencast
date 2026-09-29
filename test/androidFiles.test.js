import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { normalizeRemotePath, buildListCommand, parseFileList, createAndroidFileServices } = require("../src/preload/androidFiles.cjs");

test("shared storage paths and shell metacharacters remain bounded and quoted", () => {
    assert.equal(normalizeRemotePath("/sdcard/DCIM/../Download/"), "/sdcard/Download");
    for (const input of ["/data", "/sdcard/../../data", "/sdcard-other", "relative", "/sdcard/a\0b"])
        assert.throws(() => normalizeRemotePath(input));
    assert.ok(buildListCommand("/sdcard/a'b;$(id)").startsWith("cd '/sdcard/a'\\''b;$(id)' &&"));
});

test("listing preserves unusual names and sorts directories first", () => {
    const entries = parseFileList("f\0照片 1.jpg\0d\0Documents\0f\0a\nb\t'$.txt\0", "/sdcard");
    assert.equal(entries[0].isDirectory, true);
    assert.ok(entries.some(entry => entry.path === "/sdcard/a\nb\t'$.txt"));
    assert.deepEqual(parseFileList("", "/sdcard"), []);
    assert.throws(() => parseFileList("f\0../bad\0", "/sdcard"));
});

test("list targets the selected device and propagates access errors", async () => {
    const services = createAndroidFileServices(async (args) => {
        assert.deepEqual(args.slice(0, 3), ["-s", "phone-two", "shell"]);
        return { code: 1, stderr: "Permission denied", stdout: "" };
    });
    await assert.rejects(services.listAndroidFiles("phone-two", "/sdcard/Android/data"), /Permission denied/);
});

test("file listing marks supported previews, excluding directories and active document formats", () => {
    const entries = parseFileList("f\0照片.JPG\0f\0notes.log\0d\0folder.png\0f\0page.html\0f\0vector.svg\0", "/sdcard");
    const kinds = Object.fromEntries(entries.map(entry => [entry.name, entry.previewKind]));
    assert.deepEqual(kinds, { "照片.JPG": "image", "notes.log": "text", "folder.png": "", "page.html": "", "vector.svg": "" });
});

test("image preview preserves binary bytes and quotes file names", async () => {
    const bytes = Buffer.from([137, 80, 78, 71, 0, 255, 13, 10]);
    const api = createAndroidFileServices(async (args) => {
        assert.deepEqual(args.slice(0, 3), ["-s", "phone-two", "shell"]);
        assert.ok(args[3].includes("head -c 20971521 '/sdcard/a'\\''b.png'"));
        return { code: 0, stdout: bytes.toString("base64") + "\n", stderr: "" };
    });
    const result = await api.previewAndroidFile("phone-two", "/sdcard/a'b.png");
    assert.equal(result.dataUrl, "data:image/png;base64," + bytes.toString("base64"));
    assert.equal(result.size, bytes.length);
});

test("text previews truncate without splitting a UTF-8 character", async () => {
    const bytes = Buffer.concat([Buffer.alloc(256 * 1024 - 1, 65), Buffer.from("中文")]);
    const api = createAndroidFileServices(async () => ({ code: 0, stdout: bytes.subarray(0, 256 * 1024 + 1).toString("base64"), stderr: "" }));
    const result = await api.previewAndroidFile("phone", "/sdcard/log.txt");
    assert.equal(result.truncated, true);
    assert.equal(result.text.length, 256 * 1024 - 1);
    assert.ok(!result.text.includes("�"));
});

test("preview rejects unsupported, unreadable, cancelled and oversized images", async () => {
    const unsupported = createAndroidFileServices(() => { throw new Error("must not run"); });
    await assert.rejects(unsupported.previewAndroidFile("phone", "/sdcard/a.docx"), /不支持/);
    const unreadable = createAndroidFileServices(async () => ({ code: 0, stderr: "Permission denied", stdout: "" }));
    await assert.rejects(unreadable.previewAndroidFile("phone", "/sdcard/a.png"), /Permission denied/);
    const controller = new AbortController();
    const cancelled = createAndroidFileServices(async (_, signal) => {
        controller.abort();
        assert.equal(signal.aborted, true);
        return { code: 0, stderr: "", stdout: "" };
    });
    await assert.rejects(cancelled.previewAndroidFile("phone", "/sdcard/a.png", controller.signal), /取消/);
    const oversized = createAndroidFileServices(async () => ({ code: 0, stderr: "", stdout: Buffer.alloc(20 * 1024 * 1024 + 1).toString("base64") }));
    await assert.rejects(oversized.previewAndroidFile("phone", "/sdcard/a.png"), /20 MB/);
});

for (const scenario of ["success", "failure", "cancel"]) {
    test(`download ${scenario} preserves destination until complete and cleans staging`, async () => {
        const root = await fs.mkdtemp(path.join(os.tmpdir(), "softbus-files-test-"));
        const destination = path.join(root, "saved.txt");
        const controller = new AbortController();
        try {
            await fs.writeFile(destination, "original");
            const services = createAndroidFileServices(async (args) => {
                assert.equal(args[1], "phone-two");
                if (args[2] === "shell") return { code: 0, stderr: "", stdout: "" };
                assert.equal(args[2], "pull");
                assert.equal(args[3], "/sdcard/a '$.txt");
                assert.equal(await fs.readFile(destination, "utf8"), "original");
                await fs.writeFile(args[4], "downloaded");
                if (scenario === "cancel") controller.abort();
                return { code: scenario === "failure" ? 1 : 0, stderr: "device offline", stdout: "" };
            });
            const task = services.downloadAndroidFile("phone-two", "/sdcard/a '$.txt", destination, controller.signal);
            if (scenario === "success") await task;
            else await assert.rejects(task, scenario === "failure" ? /device offline/ : /取消/);
            assert.equal(await fs.readFile(destination, "utf8"), scenario === "success" ? "downloaded" : "original");
            assert.deepEqual(await fs.readdir(root), ["saved.txt"]);
        } finally {
            await fs.rm(root, { recursive: true, force: true });
        }
    });
}

test("batch downloads preserve existing files, normalize names and continue after failures", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "softbus-batch-test-"));
    try {
        await fs.writeFile(path.join(root, "a_.txt"), "original");
        const api = createAndroidFileServices(async args => {
            if (args[2] === "shell") return { code: 0, stderr: "", stdout: "" };
            if (args[3].includes("bad")) return { code: 1, stderr: "Permission denied", stdout: "" };
            await fs.writeFile(args[4], args[3]);
            return { code: 0, stderr: "", stdout: "" };
        });
        const progress = [];
        const result = await api.downloadAndroidFiles("phone", ["/sdcard/a?.txt", "/sdcard/bad.txt", "/sdcard/a*.txt", "/sdcard/CON.txt", "/sdcard/a?.txt"], root, value => progress.push(value));
        assert.equal(result.total, 4);
        assert.equal(result.successes.length, 3);
        assert.equal(result.failures[0].error, "Permission denied");
        assert.equal(result.cancelled, false);
        assert.deepEqual((await fs.readdir(root)).sort(), ["_CON.txt", "a_ (1).txt", "a_ (2).txt", "a_.txt"].sort());
        assert.equal(await fs.readFile(path.join(root, "a_.txt"), "utf8"), "original");
        assert.equal(await fs.readFile(path.join(root, "a_ (2).txt"), "utf8"), "/sdcard/a*.txt");
        assert.equal(progress.at(-1).completed, 4);
    } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test("batch cancellation keeps completed files and skips remaining work", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "softbus-batch-test-"));
    const controller = new AbortController();
    const pulls = [];
    try {
        const api = createAndroidFileServices(async args => {
            if (args[2] === "shell") return { code: 0, stderr: "", stdout: "" };
            pulls.push(args[3]);
            await fs.writeFile(args[4], "data");
            if (pulls.length === 2) controller.abort();
            return { code: 0, stderr: "", stdout: "" };
        });
        const result = await api.downloadAndroidFiles("phone", ["/sdcard/one.txt", "/sdcard/two.txt", "/sdcard/three.txt"], root, null, controller.signal);
        assert.equal(result.cancelled, true);
        assert.equal(result.successes.length, 1);
        assert.equal(result.failures.length, 0);
        assert.deepEqual(pulls, ["/sdcard/one.txt", "/sdcard/two.txt"]);
        assert.deepEqual(await fs.readdir(root), ["one.txt"]);
    } finally { await fs.rm(root, { recursive: true, force: true }); }
});
