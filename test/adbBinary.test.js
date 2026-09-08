// test/adbBinary.test.js
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import test from "node:test";
const require = createRequire(import.meta.url);
const {
    ADB_BUNDLE_FILES,
    resolveBundledAdbDir,
    adbSizes,
    materializeDir,
    materializeAdb,
} = require("../src/preload/adbBinary.cjs");

function makeFakeBundle(root, contents) {
    const dir = fs.mkdtempSync(path.join(root, "bundle-"));
    for (const [i, name] of ADB_BUNDLE_FILES.entries()) {
        fs.writeFileSync(path.join(dir, name), contents[i]);
    }
    return dir;
}

test("resolveBundledAdbDir 指向包根 adb 目录", () => {
    const p = resolveBundledAdbDir("D:/pkg/preload");
    assert.ok(p.replaceAll("\\", "/").endsWith("/adb"));
});

test("materializeDir 以尺寸签名区分版本目录", () => {
    assert.equal(materializeDir("T:", [10, 20, 30]), materializeDir("T:", [10, 20, 30]));
    assert.notEqual(materializeDir("T:", [10, 20, 30]), materializeDir("T:", [11, 20, 30]));
    assert.ok(materializeDir("T:", [10, 20, 30]).includes("ut-screencast-adb-10-20-30"));
});

test("materializeAdb 物化三件套并跳过未变更文件", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "adbbin-test-"));
    const bundled = makeFakeBundle(root, ["EXE-v1", "DLL1", "DLL2"]);
    const tmp = fs.mkdtempSync(path.join(root, "tmp-"));

    const exe = materializeAdb(bundled, tmp);
    assert.equal(path.basename(exe), "adb.exe");
    assert.equal(fs.readFileSync(exe, "utf8"), "EXE-v1");
    const dir = path.dirname(exe);
    assert.equal(fs.readFileSync(path.join(dir, "AdbWinUsbApi.dll"), "utf8"), "DLL2");

    // 尺寸未变：不重写（改 mtime 校验）
    const before = fs.statSync(exe).mtimeMs;
    fs.utimesSync(exe, new Date(0), new Date(0));
    materializeAdb(bundled, tmp);
    assert.equal(fs.statSync(exe).mtimeMs, 0);
    assert.notEqual(before, 0);
});

test("materializeAdb 升级后落入新目录，不触碰旧文件", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "adbbin-test-"));
    const tmp = fs.mkdtempSync(path.join(root, "tmp-"));

    const v1 = makeFakeBundle(root, ["EXE-v1", "DLL", "DLL"]);
    const exe1 = materializeAdb(v1, tmp);

    const v2 = makeFakeBundle(root, ["EXE-v2-longer", "DLL", "DLL"]);
    const exe2 = materializeAdb(v2, tmp);

    assert.notEqual(exe1, exe2);
    assert.equal(fs.readFileSync(exe1, "utf8"), "EXE-v1");
    assert.equal(fs.readFileSync(exe2, "utf8"), "EXE-v2-longer");
});

test("adbSizes 顺序与 ADB_BUNDLE_FILES 一致", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "adbbin-test-"));
    const bundled = makeFakeBundle(root, ["12345", "12", "123"]);
    assert.deepEqual(adbSizes(bundled), [5, 2, 3]);
});
