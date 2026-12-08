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
    assert.equal(t("无线连接"), "Wireless connection");
    assert.equal(t("添加无线设备"), "Add wireless device");
    assert.equal(t("取消添加"), "Cancel adding");
    assert.equal(t("可继续添加"), "Add more devices");
    assert.equal(t("重新配对"), "Pair again");
    assert.equal(t("自定义"), "Custom");
    assert.equal(t("安卓导航"), "Android navigation");
    assert.equal(localizeError("切换画质失败: timeout"), "Could not switch video quality: timeout");
    assert.equal(localizeError("连接 scrcpy 失败: timeout"), "Could not connect to scrcpy: timeout");
    assert.equal(localizeError("配对码必须是 6 位数字"), "The pairing code must contain 6 digits");
    assert.equal(localizeError("已在录制中"), "Already recording");
});
