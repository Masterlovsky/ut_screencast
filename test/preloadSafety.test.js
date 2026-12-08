import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import androidFiles from "../src/preload/androidFiles.cjs";
import recordingFiles from "../src/preload/recordingFiles.cjs";
import windowSize from "../src/preload/mirrorWindowSize.cjs";
import { createMp4Recorder } from "../src/utils/scrcpy/recordingMux.js";

async function tempDirectory(context) {
    const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "screencast-safety-test-")));
    context.after(() => fs.rm(directory, { recursive: true, force: true }));
    return directory;
}

const systemDirectory = process.platform === "win32" ? process.env.SystemRoot || "C:\\Windows" : "/etc";

test("downloads accept destinations only from the picker and reject unsafe selections before adb", async context => {
    const directory = await tempDirectory(context);
    const original = path.join(directory, "original.txt");
    const picked = path.join(directory, "picked.txt");
    await fs.writeFile(original, "original");
    let selection;
    const commands = [];
    const services = androidFiles.createAndroidFileDialogServices(async args => {
        commands.push(args[2]);
        if (args[2] === "pull") await fs.writeFile(args[4], "download");
        return { code: 0, stdout: "", stderr: "" };
    }, { save: () => selection, open: () => selection });

    for (const bad of [
        path.join(systemDirectory, "unsafe.txt"),
        directory + path.sep + ".." + path.sep + path.basename(directory) + path.sep + "unsafe.txt",
        path.join(directory, "unsafe.EXE"),
        path.join(directory, "unsafe.command"),
        path.join(directory, "unsafe.ps1"),
        path.join(directory, "unsafe.sh"),
        path.join(directory, "unsafe.bat"),
    ]) {
        selection = bad;
        assert.equal((await services.downloadAndroidFile("phone", "/sdcard/report.txt")).code, 1);
    }
    selection = [systemDirectory];
    assert.equal((await services.downloadAndroidFiles("phone", ["/sdcard/report.txt"])).code, 1);
    selection = undefined;
    assert.equal((await services.downloadAndroidFile("phone", "/sdcard/report.txt", original)).selectionCancelled, true);
    assert.deepEqual(commands, []);

    selection = picked;
    const single = await services.downloadAndroidFile("phone", "/sdcard/report.txt", original);
    assert.equal(single.path, picked);
    selection = [directory];
    const batch = await services.downloadAndroidFiles("phone", ["/sdcard/run.BAT", "/sdcard/report.txt"]);
    assert.equal(batch.successes.length, 1);
    assert.match(batch.failures[0].error, /可执行/);
    assert.deepEqual(commands, ["shell", "pull", "shell", "pull"]);
    assert.equal(await fs.readFile(original, "utf8"), "original");
    assert.deepEqual((await fs.readdir(directory)).sort(), ["original.txt", "picked.txt", "report.txt"]);
});

test("downloads reject aliases that resolve to protected directories", async context => {
    const directory = await tempDirectory(context);
    const startup = path.join(directory, ".config", "autostart");
    await fs.mkdir(startup, { recursive: true });
    const alias = path.join(directory, "alias");
    await fs.symlink(startup, alias, process.platform === "win32" ? "junction" : "dir");
    const services = androidFiles.createAndroidFileDialogServices(
        async () => assert.fail("adb must not be called for a protected directory"),
        { save: () => path.join(alias, "file.txt"), open: () => [alias] },
    );
    assert.match((await services.downloadAndroidFile("phone", "/sdcard/file.txt")).error, /系统或启动目录/);
    assert.match((await services.downloadAndroidFiles("phone", ["/sdcard/file.txt"])).error, /系统或启动目录/);
});

function mp4Recording() {
    const recorder = createMp4Recorder({ width: 320, height: 240, createChunk: chunk => chunk });
    recorder.addFrame({ config: true, data: Uint8Array.of(
        0, 0, 0, 1, 0x67, 0x64, 0x00, 0x28, 0xff, 0xff,
        0, 0, 0, 1, 0x68, 0xee, 0x3c, 0xb0,
    ) });
    recorder.addFrame({ keyFrame: true, pts: 0, data: Uint8Array.of(0, 0, 0, 1, 0x65, 1, 2, 3) });
    return recorder.finalize();
}

test("recording save accepts muxed MP4 bytes and uses only a valid picker result", async context => {
    const directory = await tempDirectory(context);
    const selected = path.join(directory, "selected.MP4");
    const invalid = path.join(directory, "selected.bat");
    const mp4 = mp4Recording();
    let opened = 0;
    let pick;
    const records = recordingFiles.createRecordingFiles({ save: () => { opened++; return pick; } });

    for (const payload of [selected, new Uint8Array(), mp4.subarray(0, mp4.length - 1)]) {
        assert.match((await records.save(payload)).error, /有效的 MP4/);
    }
    assert.equal(opened, 0);
    pick = invalid;
    assert.match((await records.save(mp4)).error, /只能保存为/);
    pick = undefined;
    assert.deepEqual(await records.save(mp4), { code: 0, cancelled: true });
    pick = selected;
    await fs.writeFile(selected, "previous");
    assert.deepEqual(await records.save(mp4), { code: 0 });
    assert.deepEqual(await fs.readFile(selected), Buffer.from(mp4));
    assert.deepEqual(await fs.readdir(directory), ["selected.MP4"]);
});

test("raw recording cleanup requires the completed recording handle", async context => {
    const records = recordingFiles.createRecordingFiles({});
    const capture = records.begin();
    context.after(async () => {
        if (!capture.closing) await records.end(capture);
        await records.discard(capture.id);
    });
    capture.stream.write(Buffer.from("video data"));
    assert.equal((await records.discard(capture.id)).code, 1);
    assert.equal((await records.discard(capture.file)).code, 1);
    await records.end(capture);
    assert.equal(await fs.readFile(capture.file, "utf8"), "video data");
    assert.equal((await records.discard(capture.id)).code, 0);
    await assert.rejects(fs.stat(capture.file), { code: "ENOENT" });
});

test("window size messages accept bounded device dimensions and known layout fields", () => {
    const payload = { device: "192.168.1.2:5555", width: 1080, height: 2400, sidebarTab: "files" };
    assert.deepEqual(windowSize.parseMirrorWindowSize({ ...payload, ignored: true }), { ...payload, sidebarCollapsed: false });
    for (const invalid of [
        null, [], { ...payload, device: "" }, { ...payload, device: 1 }, { ...payload, device: "x".repeat(257) },
        { ...payload, width: "1080" }, { ...payload, height: 0 }, { ...payload, height: 8193 },
        { ...payload, width: 1.5 }, { ...payload, height: Infinity }, { ...payload, sidebarCollapsed: 1 },
        { ...payload, sidebarTab: "unknown" },
    ]) {
        assert.equal(windowSize.parseMirrorWindowSize(invalid), null);
    }
});
