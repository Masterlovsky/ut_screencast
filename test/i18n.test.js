import test from "node:test";
import assert from "node:assert/strict";
import { language, localizeError, resolveLanguage, t } from "../src/i18n.js";

test("uses only the first preferred language, including Chinese regional variants", () => {
    assert.equal(resolveLanguage(["zh-Hans-CN", "en-US"]), "zh-CN");
    assert.equal(resolveLanguage(["zh-TW", "en-US"]), "zh-CN");
    assert.equal(resolveLanguage(["en-US", "zh-CN"]), "en");
    assert.equal(resolveLanguage(["fr-FR", "zh-CN"]), "en");
});

test("UI labels and known backend errors follow the selected language", () => {
    language.value = "zh-CN";
    assert.equal(t("开始投屏"), "开始投屏");
    language.value = "en";
    assert.equal(t("开始投屏"), "Start mirroring");
    assert.equal(localizeError("连接 scrcpy 失败: timeout"), "Could not connect to scrcpy: timeout");
    assert.equal(localizeError("已在录制中"), "Already recording");
});
