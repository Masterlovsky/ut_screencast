<script lang="ts" setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { useTaskRunner } from "../composables/useTaskRunner.js";
import { isWirelessDevice, useMirrorDevices } from "../composables/useMirrorDevices.js";
import Statusbar from "../components/Statusbar.vue";
import LogPanel from "../components/LogPanel.vue";
import AppSelect from "../components/AppSelect.vue";
import WirelessConnection from "../components/WirelessConnection.vue";
import AndroidFileBrowser from "../components/AndroidFileBrowser.vue";
import "../styles/common.css";
import { createVideoStreamParser } from "../utils/scrcpy/streamParser.js";
import { createMirrorDecoder } from "./videoDecoder.js";
import {
    encodeInjectTouchEvent, encodeScrollEvent,
    encodeInjectKeycode, encodeSetClipboard, encodeSetDisplayPower, encodeResetVideo,
    wheelDeltaToScrollTicks,
    ACTION_DOWN, ACTION_UP, ACTION_MOVE, BUTTON_PRIMARY,
} from "../utils/scrcpy/controlMessages.js";
import { mapKeyboardEvent, mapKeyToShortcut } from "../utils/scrcpy/keycodes.js";
import { createMp4Recorder } from "../utils/scrcpy/recordingMux.js";
import { t, localizeError } from "../i18n.js";

const props = withDefaults(defineProps<{ standalone?: boolean; initialDevice?: string }>(), {
    standalone: false,
    initialDevice: "",
});
const compactNavHeight = 44;

// Mirroring owns its session. The task runner only provides status and logs.
const { status, statusText, output, onLog, reset, clearOutput } = useTaskRunner({
    statusTextMap: { idle: "未连接", running: "投屏中", success: "已停止", error: "异常" },
});
const mirroring = ref(false);
const applyingQuality = ref(false);
const hasVideoFrame = ref(false);
const awaitingQualityFrame = ref(false);
const switchingQuality = computed(() => applyingQuality.value || awaitingQualityFrame.value);
const mirrorViewActive = computed(() => mirroring.value || applyingQuality.value);
const sidebarCollapsed = ref(false);
const sidebarTab = ref("controls");
// 首次启动需推送 scrcpy-server（数秒窗口），期间禁止重复点击开始
const starting = ref(false);
let disposed = false;
// 最近一次意外断开的原因（onEnded 写入，重连成功后清空）；空串 = 无断开
const lastEndReason = ref("");
const badgeStatus = computed(() => mirrorViewActive.value ? "running" : status.value);
const badgeStatusText = computed(() => t(switchingQuality.value ? "切换画质中" : mirroring.value ? "投屏中" : statusText.value));

const { devices, selectedDevice, wiredDevices, wirelessDevices, orderedDevices, wirelessExpanded, updateDevices } =
    useMirrorDevices(props);
const deviceOptions = computed(() => [
    { label: t("请选择设备"), value: "" },
    ...orderedDevices.value.map((device) => ({
        label: `${t(isWirelessDevice(device) ? "无线" : "有线")} · ${device.displayName}（${device.id}）`,
        value: device.id,
    })),
]);
const isSearching = ref(false);
const searchError = ref("");
// adb 缺失时显示安装引导卡片（区别于「无设备连接」的普通提示）
const adbMissing = ref(false);
const adbDetail = ref("");
const canvasRef = ref<HTMLCanvasElement | null>(null);
const sessionMeta = ref<{ width: number; height: number } | null>(null);
// 当前按下的指针（pointerId → 最近一次设备坐标），会话结束时清空
const activePointers = new Map();
const webCodecsSupported = typeof VideoDecoder !== "undefined";
let parser: { push: (b: Uint8Array) => void } | null = null;
let decoder: ReturnType<typeof createMirrorDecoder> | null = null;
const viewerWindows = new Map<string, any>();
const viewerLayouts = new Map<string, { sidebar: string; expandedHeight: number }>();
let removeWindowSizeListener: null | (() => void) = null;
let lastReportedVideoSize = "";

const fitMirrorWindowToVideo = (size: {
    device?: string;
    width?: number;
    height?: number;
    sidebarCollapsed?: boolean;
    sidebarTab?: string;
}) => {
    const device = String(size?.device || "");
    const viewerWindow = device
        ? viewerWindows.get(device)
        : viewerWindows.size === 1 ? viewerWindows.values().next().value : null;
    if (!viewerWindow || viewerWindow.isDestroyed?.()) return;
    const sidebarState = size.sidebarCollapsed ? "collapsed" : size.sidebarTab === "files" ? "files" : "controls";
    const videoWidth = Number(size?.width);
    const videoHeight = Number(size?.height);
    if (!Number.isFinite(videoWidth) || !Number.isFinite(videoHeight) || videoWidth <= 0 || videoHeight <= 0) return;
    if (viewerWindow.isFullScreen?.() || viewerWindow.isMaximized?.()) return;

    const bounds = viewerWindow.getBounds();
    const area = window.utools.getDisplayMatching(bounds).workArea;
    const [outerWidth, outerHeight] = viewerWindow.getSize();
    const [contentWidth, contentHeight] = viewerWindow.getContentSize();
    const frameWidth = Math.max(0, outerWidth - contentWidth);
    const frameHeight = Math.max(0, outerHeight - contentHeight);
    const aspectRatio = videoWidth / videoHeight;
    const previousLayout = viewerLayouts.get(device);
    const expandedHeight = previousLayout?.sidebar === "collapsed" ? previousLayout.expandedHeight : outerHeight;
    const keepPosition = size.sidebarCollapsed || (previousLayout && previousLayout.sidebar !== sidebarState);
    viewerLayouts.set(device, { sidebar: sidebarState, expandedHeight });

    let targetWidth: number;
    let targetHeight: number;
    if (size.sidebarCollapsed) {
        const availableHeight = Math.min(outerHeight, area.height) - frameHeight - compactNavHeight;
        const fittedHeight = Math.max(1, Math.min(availableHeight, (area.width - frameWidth) / aspectRatio));
        targetWidth = Math.min(area.width, frameWidth + Math.max(1, Math.round(fittedHeight * aspectRatio)));
        targetHeight = Math.min(area.height, frameHeight + compactNavHeight + Math.round(fittedHeight));
    } else {
        // Include the sidebar, stage gap, and content padding.
        const layoutWidth = size.sidebarTab === "files" ? 450 : 248;
        targetHeight = Math.min(expandedHeight, area.height);
        const stageHeight = Math.max(320, targetHeight - frameHeight - 20);
        const idealContentWidth = Math.round(stageHeight * aspectRatio + layoutWidth);
        const minWidth = Math.min(area.width, 568);
        const maxWidth = Math.max(minWidth, Math.floor(area.width * 0.96));
        targetWidth = Math.min(maxWidth, Math.max(minWidth, idealContentWidth + frameWidth));
    }
    const x = keepPosition
        ? Math.max(area.x, Math.min(bounds.x, area.x + area.width - targetWidth))
        : Math.round(area.x + (area.width - targetWidth) / 2);
    const y = keepPosition
        ? Math.max(area.y, Math.min(bounds.y, area.y + area.height - targetHeight))
        : Math.round(area.y + (area.height - targetHeight) / 2);

    viewerWindow.setSize(targetWidth, targetHeight);
    viewerWindow.setPosition(x, y);
};

const reportWindowSize = (size: { width: number; height: number }) => {
    if (!props.standalone || !window.utools?.sendToParent) return;
    const sizeKey = `${size.width}x${size.height}:${sidebarCollapsed.value ? "collapsed" : sidebarTab.value}`;
    if (sizeKey === lastReportedVideoSize) return;
    lastReportedVideoSize = sizeKey;
    window.utools.sendToParent("mirror-window-size", {
        device: selectedDevice.value,
        sidebarCollapsed: sidebarCollapsed.value,
        sidebarTab: sidebarTab.value,
        ...size,
    });
};

const reportVideoSize = (size: { width: number; height: number }) => {
    sessionMeta.value = size;
    if (!switchingQuality.value) reportWindowSize(size);
};

watch([sidebarCollapsed, sidebarTab], () => {
    const canvas = canvasRef.value;
    if (switchingQuality.value && hasVideoFrame.value && canvas) {
        reportWindowSize({ width: canvas.width, height: canvas.height });
    } else if (!switchingQuality.value && sessionMeta.value) {
        reportWindowSize(sessionMeta.value);
    }
});

const openMirrorWindow = () => {
    if (!window.utools?.createBrowserWindow) {
        searchError.value = "当前环境不支持独立投屏窗口";
        return;
    }
    const device = selectedDevice.value;
    const existingWindow = viewerWindows.get(device);
    if (existingWindow && !existingWindow.isDestroyed?.()) {
        existingWindow.show();
        existingWindow.moveTop?.();
        return;
    }
    const display = window.utools.getDisplayNearestPoint(window.utools.getCursorScreenPoint());
    const area = display.workArea;
    const height = Math.floor(area.height * 0.94);
    // 分辨率元数据尚未返回时使用中性的初始宽度；连接后再按设备比例精确调整。
    const width = Math.min(area.width, Math.max(680, Math.floor(height * 0.72)));
    const x = Math.round(area.x + (area.width - width) / 2);
    const y = Math.round(area.y + (area.height - height) / 2);
    const params = new URLSearchParams({ view: "screenMirror", device });
    const url = window.utools.isDev()
        ? `${window.location.origin}${window.location.pathname}?${params}`
        : `index.html?${params}`;
    if (!removeWindowSizeListener) {
        removeWindowSizeListener = window.services.onMirrorWindowSizeRequest?.(fitMirrorWindowToVideo) || null;
    }
    const viewerWindow = window.utools.createBrowserWindow(url, {
        title: `${t("安卓投屏")} - ${device}`,
        width, height, x, y,
        show: false,
        frame: true,
        resizable: true,
        fullscreenable: true,
        backgroundColor: "#11161d",
        webPreferences: {
            preload: window.services.getPreloadPath(),
            zoomFactor: 1,
        },
    }, () => {
        const currentWindow = viewerWindows.get(device);
        currentWindow?.show();
        currentWindow?.moveTop?.();
    });
    viewerWindows.set(device, viewerWindow);
    viewerWindow.on?.("closed", () => {
        if (viewerWindows.get(device) === viewerWindow) {
            viewerWindows.delete(device);
            viewerLayouts.delete(device);
        }
        if (!viewerWindows.size) {
            removeWindowSizeListener?.();
            removeWindowSizeListener = null;
        }
    });
};

// ---- 录屏保存：live-feed 帧实时喂 mp4 muxer，停止时封装保存并清理临时裸流 ----
const isRecording = ref(false);
const recordSeconds = ref(0);
const recordBusyText = ref("");
let recordTimer: number | ReturnType<typeof setInterval> | null = null;
let muxRecorder: ReturnType<typeof createMp4Recorder> | null = null;
let recordFilePath = "";          // startMirrorRecording 返回的临时裸流路径
let lastConfigFrame: any = null;  // 最近一个 config 帧（含 SPS/PPS），中途开录时补喂

// onFrame 分流：缓存 config 帧；录制时同步喂 muxer（帧对象 data 是 parser 子数组，引用安全）
const feedRecorder = (frame: any) => muxRecorder?.addFrame(frame);

// 会话终止时的录制兜底：清计时器并摘掉 muxer 与 lastConfigFrame（防跨会话陈旧 SPS/PPS 流入新会话录制）
const clearRecordingState = () => {
    if (recordTimer) { clearInterval(recordTimer); recordTimer = null; }
    isRecording.value = false;
    // 兜底清 busy 文本：录制启动 IPC 窗口期会话死亡（onEnded 先于 IPC 返回）时不致卡死
    // "正在启动录制..."，否则录制按钮跨会话永久禁用
    recordBusyText.value = "";
    muxRecorder = null;
    lastConfigFrame = null;
};

const toggleRecording = async () => {
    if (recordBusyText.value) return;
    if (!isRecording.value) {
        // 防抖：等待 IPC 期间按钮即禁用，双击不再退化为 立刻开始→立刻停止→弹零帧保存框
        recordBusyText.value = "正在启动录制...";
        const result = await window.services.startMirrorRecording();
        if (result.code !== 0) {
            searchError.value = result.error || "无法开始录制";
            recordBusyText.value = "";
            return;
        }
        recordFilePath = result.path;
        muxRecorder = createMp4Recorder({ width: sessionMeta.value!.width, height: sessionMeta.value!.height });
        if (lastConfigFrame) muxRecorder.addFrame(lastConfigFrame); // 中途开录也必须有 SPS/PPS 才能 finalize
        isRecording.value = true;
        // scrcpy 4.1 的 RESET_VIDEO 会让编码器立即重新输出 config + IDR。
        // 这样录像无需等待下一次周期关键帧，短录像也能从可独立解码的帧开始。
        window.services.sendMirrorControl(encodeResetVideo());
        recordSeconds.value = 0;
        recordTimer = setInterval(() => { recordSeconds.value += 1; }, 1000);
        recordBusyText.value = "";
        return;
    }
    // 停止：收流 → 直接 finalize（帧已实时喂入 muxer）→ 保存 → 清理临时裸流
    recordBusyText.value = "正在封装 MP4...";
    if (recordTimer) { clearInterval(recordTimer); recordTimer = null; }
    await window.services.stopMirrorRecording();
    isRecording.value = false;
    try {
        const mp4 = muxRecorder!.finalize();
        muxRecorder = null; // 立即摘引用：保存对话框期间视频流仍在推进，迟到的 addFrame 会对已 finalize 的 muxer 抛错
        const savePath = await window.utools.showSaveDialog({
            title: t("保存投屏录像"),
            defaultPath: `screen-mirror-${new Date().toISOString().replace(/[:.]/g, "-")}.mp4`,
        });
        if (savePath) {
            await window.services.writeMirrorFile(savePath, mp4);
            window.utools.showNotification(t("录像已保存"));
        }
        await window.services.deleteTempFile(recordFilePath);
    } catch (err: any) {
        searchError.value = "封装失败: " + (err?.message || err);
    } finally {
        recordBusyText.value = "";
        muxRecorder = null;
    }
};

const fmtTime = (s: number) =>
    `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;

const searchDevices = async () => {
    if (!window.services) return;
    isSearching.value = true;
    searchError.value = "";
    try {
        const result = await window.services.getConnectedDevices(() => {});
        if (result.code === 0) {
            adbMissing.value = false;
            adbDetail.value = "";
            updateDevices(result.devices || []);
        } else {
            searchError.value = result.error || "搜索设备失败";
            const adb = await window.services.checkAdbAvailable();
            adbMissing.value = !adb?.available;
            adbDetail.value = adb?.detail || "";
        }
    } finally {
        isSearching.value = false;
    }
};

const resetPipeline = (preserveFrame = false) => {
    parser = null;
    decoder?.reset({ preserveFrame });
    hasVideoFrame.value = preserveFrame && hasVideoFrame.value;
    awaitingQualityFrame.value = preserveFrame;
    sessionMeta.value = null;
};

const onEnded = (reason: string) => {
    mirroring.value = false;
    activePointers.clear();
    // 录制中会话断开：preload 会话已拆（stopMirrorRecording 只会返回“未在录制”），
    // 不能再走停止封装流程；用开录时记下的 recordFilePath 提示用户裸流位置，临时文件保留
    if (isRecording.value) {
        searchError.value = `会话中断，裸流保留于 ${recordFilePath}（含协议帧头，需工具转换后播放）`;
    }
    clearRecordingState();
    resetPipeline();
    lastEndReason.value = reason;
    reset();
    onLog(`[mirror] 会话结束: ${reason}\n`);
};

const startMirror = async () => {
    if (disposed || starting.value || mirroring.value) return;
    starting.value = true;
    let pendingParser: typeof parser = null;
    try {
        if (!props.standalone) {
            if (!selectedDevice.value) return;
            openMirrorWindow();
            return;
        }
        const device = selectedDevice.value;
        if (!device || !canvasRef.value) return;
        if (!webCodecsSupported) {
            searchError.value = "当前 uTools 内核不支持 WebCodecs，请升级 uTools 后重试";
            return;
        }
        const { scale, maxFps, videoBitRate } = quality;
        const maxSize = await maxSizeForScale(device, scale);
        const canvas = canvasRef.value;
        if (disposed || selectedDevice.value !== device || !canvas) return;
        const nextDecoder = createMirrorDecoder({
            canvas,
            onSize: reportVideoSize,
            onFirstFrame: () => {
                hasVideoFrame.value = true;
                awaitingQualityFrame.value = false;
                reportWindowSize({ width: canvas.width, height: canvas.height });
            },
        });
        decoder = nextDecoder;
        const nextParser = createVideoStreamParser({
            onSessionMeta: (m) => reportVideoSize({ width: m.width, height: m.height }),
            // Keep decode and mux errors from escaping into the socket data handler.
            onFrame: (f) => {
                if (f.config) lastConfigFrame = f;
                try { nextDecoder.push(f); feedRecorder(f); }
                catch (e) { console.error("[mirror] frame pipeline error", e); }
            },
        });
        parser = pendingParser = nextParser;
        const result = await window.services.startScreenMirror(
            device,
            { maxSize, maxFps, videoBitRate },
            (buf: Uint8Array) => { if (parser === nextParser) nextParser.push(buf); },
            (reason: string) => { if (parser === nextParser) onEnded(reason); },
            onLog,
        );
        if (disposed || parser !== nextParser) return;
        if (result.code !== 0) {
            searchError.value = result.error || "启动投屏失败";
            return;
        }
        mirroring.value = true;
        screenOff.value = false;
        lastEndReason.value = "";
    } catch (err: any) {
        searchError.value = "启动投屏失败: " + (err?.message || err);
    } finally {
        if (pendingParser && parser === pendingParser && !mirroring.value) resetPipeline();
        starting.value = false;
    }
};

const stopMirror = async ({ preserveFrame = false } = {}) => {
    if (isRecording.value) await toggleRecording();
    if (isRecording.value) {
        window.utools.showNotification(`${t("录制已中断，裸流保留于")} ${recordFilePath} (${t("含协议帧头，需工具转换后播放")})`);
    }
    mirroring.value = false;
    activePointers.clear();
    // Drop buffered packets before the preload finishes stopping the session.
    resetPipeline(preserveFrame);
    screenOff.value = false;
    await window.services.stopScreenMirror();
    clearRecordingState();
};

// ---- 鼠标操控：canvas pointer/wheel → 设备端触摸/滚轮 ----

const send = (u8) => {
    if (mirroring.value && !switchingQuality.value) window.services?.sendMirrorControl(u8);
};

// canvas 以 object-fit: contain 居中，先算出实际显示区，再映射回设备坐标并夹紧到画面内
const toDevicePoint = (e) => {
    const meta = sessionMeta.value;
    const canvas = canvasRef.value;
    if (!meta || !canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const scale = Math.min(rect.width / meta.width, rect.height / meta.height);
    const displayW = meta.width * scale;
    const displayH = meta.height * scale;
    const offX = (rect.width - displayW) / 2;
    const offY = (rect.height - displayH) / 2;
    const x = Math.round((e.clientX - rect.left - offX) / scale);
    const y = Math.round((e.clientY - rect.top - offY) / scale);
    return {
        x: Math.min(meta.width - 1, Math.max(0, x)),
        y: Math.min(meta.height - 1, Math.max(0, y)),
    };
};

const onPointerDown = (e) => {
    if (!mirroring.value || !sessionMeta.value || switchingQuality.value) return;
    e.preventDefault();
    e.target.setPointerCapture(e.pointerId);
    const point = toDevicePoint(e);
    if (!point) return;
    const { x, y } = point;
    activePointers.set(e.pointerId, { x, y });
    send(encodeInjectTouchEvent({
        action: ACTION_DOWN, pointerId: e.pointerId, x, y,
        screenWidth: sessionMeta.value.width, screenHeight: sessionMeta.value.height,
        pressure: 1, actionButton: BUTTON_PRIMARY, buttons: BUTTON_PRIMARY,
    }));
};

const onPointerMove = (e) => {
    if (!activePointers.has(e.pointerId) || !sessionMeta.value) return;
    e.preventDefault();
    const point = toDevicePoint(e);
    if (!point) return;
    const { x, y } = point;
    activePointers.set(e.pointerId, { x, y });
    send(encodeInjectTouchEvent({
        action: ACTION_MOVE, pointerId: e.pointerId, x, y,
        screenWidth: sessionMeta.value.width, screenHeight: sessionMeta.value.height,
        pressure: 1, buttons: BUTTON_PRIMARY,
    }));
};

// pointercancel 也走同一清理路径，避免残留 activePointers 条目
const onPointerUp = (e) => {
    if (!activePointers.has(e.pointerId) || !sessionMeta.value) return;
    e.preventDefault();
    const point = toDevicePoint(e);
    if (!point) return;
    const { x, y } = point;
    activePointers.delete(e.pointerId);
    send(encodeInjectTouchEvent({
        action: ACTION_UP, pointerId: e.pointerId, x, y,
        screenWidth: sessionMeta.value.width, screenHeight: sessionMeta.value.height,
        pressure: 0, buttons: 0,
    }));
};

const onWheel = (e) => {
    if (!sessionMeta.value) return;
    e.preventDefault();
    const point = toDevicePoint(e);
    if (!point) return;
    const { x, y } = point;
    // 同时传递触控板的横、纵两个轴，并保留高精度小数增量；鼠标滚轮仍只有纵轴。
    // Chromium 横向触控板增量与 Android HSCROLL 的直觉方向一致，无需使用纵轴的反向映射。
    const hScroll = -wheelDeltaToScrollTicks(e.deltaX, e.deltaMode);
    const vScroll = wheelDeltaToScrollTicks(e.deltaY, e.deltaMode);
    send(encodeScrollEvent({
        x, y, screenWidth: sessionMeta.value.width, screenHeight: sessionMeta.value.height,
        hScroll, vScroll,
    }));
};

// ---- 键盘与文本发送：canvas 聚焦时按键直达设备；工具栏快捷键/文本输入框 ----

const onKeydown = (e: KeyboardEvent) => {
    if (!sessionMeta.value) return;
    const mapped = mapKeyboardEvent(e);
    if (!mapped) return;
    e.preventDefault();
    send(encodeInjectKeycode({ action: ACTION_DOWN, keycode: mapped.keycode, metaState: mapped.metaState }));
};
const onKeyup = (e: KeyboardEvent) => {
    if (!sessionMeta.value) return;
    const mapped = mapKeyboardEvent(e);
    if (!mapped) return;
    e.preventDefault();
    send(encodeInjectKeycode({ action: ACTION_UP, keycode: mapped.keycode, metaState: mapped.metaState }));
};

const navigationShortcuts = [
    { name: "back", label: "返回", icon: "M17 5 6 12l11 7z" },
    { name: "home", label: "主页", icon: "M19 12a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z" },
    { name: "appSwitch", label: "多任务", icon: "M8 5h8a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3Z" },
];
const shortcuts = [
    ...navigationShortcuts,
    { name: "volumeDown", label: "音量−" },
    { name: "volumeUp", label: "音量+" },
    { name: "power", label: "电源" },
];
const tapShortcut = (name: string) => {
    const currentParser = parser;
    const keycode = mapKeyToShortcut(name);
    send(encodeInjectKeycode({ action: ACTION_DOWN, keycode }));
    setTimeout(() => {
        if (parser === currentParser) send(encodeInjectKeycode({ action: ACTION_UP, keycode }));
    }, 30);
};

const sendTextValue = ref("");
const sendText = () => {
    const text = sendTextValue.value;
    if (!text) return;
    send(encodeSetClipboard({ text, paste: true }));
    sendTextValue.value = "";
};

// ---- 关屏投射：设备屏幕关闭但视频流/操控继续（scrcpy SET_DISPLAY_POWER） ----
const screenOff = ref(false);
const toggleScreenPower = () => {
    screenOff.value = !screenOff.value;
    send(encodeSetDisplayPower(!screenOff.value));
};

const qualityPresets = {
    quality: { label: "质量", settings: { scale: 0.75, maxFps: 60, videoBitRate: 3000000 } },
    original: { label: "原画", settings: { scale: 1, maxFps: 30, videoBitRate: 4000000 } },
    smooth: { label: "流畅", settings: { scale: 0.5, maxFps: 60, videoBitRate: 2000000 } },
};
const qualityPreset = ref<keyof typeof qualityPresets | "custom">("quality");
const quality = reactive({ ...qualityPresets.quality.settings });
const qualityControlsDisabled = computed(() => switchingQuality.value || isRecording.value || !!recordBusyText.value);
let nativeSize: { device: string; longEdge: number } | null = null;

const maxSizeForScale = async (device: string, scale: number) => {
    if (scale >= 1) return 0;
    if (nativeSize?.device !== device) {
        const size = await window.services.getDeviceScreenSize?.(device)?.catch(() => null);
        if (size?.code === 0 && size.width > 0 && size.height > 0) {
            nativeSize = { device, longEdge: Math.max(size.width, size.height) };
        }
    }
    // scrcpy caps the long edge. Fall back to a 2400 px reference if adb cannot report the size.
    const longEdge = nativeSize?.device === device ? nativeSize.longEdge : 2400;
    return Math.max(2, Math.round(longEdge * scale / 2) * 2);
};

const applyQuality = async () => {
    if (!mirroring.value || qualityControlsDisabled.value) return;
    applyingQuality.value = true;
    searchError.value = "";
    try {
        await stopMirror({ preserveFrame: true });
        await startMirror();
    } catch (err: any) {
        searchError.value = "切换画质失败: " + (err?.message || err);
    } finally {
        if (!mirroring.value) resetPipeline();
        applyingQuality.value = false;
    }
};

const selectQualityPreset = () => {
    if (qualityPreset.value === "custom") return;
    const settings = qualityPresets[qualityPreset.value].settings;
    if (settings.scale === quality.scale && settings.maxFps === quality.maxFps && settings.videoBitRate === quality.videoBitRate) return;
    Object.assign(quality, settings);
    return applyQuality();
};

const customizeQuality = () => {
    qualityPreset.value = "custom";
    return applyQuality();
};

onMounted(async () => {
    await searchDevices();
    if (props.standalone && selectedDevice.value) await startMirror();
});
onBeforeUnmount(() => {
    disposed = true;
    removeWindowSizeListener?.();
    removeWindowSizeListener = null;
    if (props.standalone) stopMirror();
});
</script>

<template>
    <div class="container" :class="{ 'is-mirroring': mirrorViewActive, 'is-compact': mirrorViewActive && sidebarCollapsed }">
        <Statusbar v-if="!props.standalone || !mirrorViewActive" logo="sublogos/screencast-logo-v2.png" eyebrow="Android Tools" :title="t('安卓投屏')"
            :description="t('在插件窗口内查看并操控 Android 设备')"
            :status="badgeStatus" :statusText="badgeStatusText" />
        <div class="content">
            <div v-show="!mirrorViewActive" class="config-section">
                <div class="config-row">
                    <label class="field-label" for="mirror-device">{{ t('有线设备优先') }}</label>
                    <AppSelect id="mirror-device" v-model="selectedDevice" class="device-select"
                        :options="deviceOptions" :disabled="mirroring || isSearching || !devices.length" />
                    <button class="btn btn-small" type="button" :disabled="isSearching || mirroring"
                        @click="searchDevices">{{ t(isSearching ? '搜索中...' : '刷新设备') }}</button>
                </div>
                <div v-if="adbMissing" class="adb-guide">
                    <h2>{{ t('adb 不可用') }}</h2>
                    <p>{{ t('插件已内置 adb，但本次运行失败；请查看下方错误详情。如内置文件缺失或无法复制，可手动安装 Android Platform Tools 并将 adb 加入 PATH：') }}</p>
                    <p v-if="adbDetail" class="error-text">{{ localizeError(adbDetail) }}</p>
                    <ol>
                        <li>{{ t('下载 Platform Tools：') }}
                            <a href="https://developer.android.com/tools/releases/platform-tools" target="_blank"
                                rel="noopener">{{ t('官方下载页') }}</a>
                        </li>
                        <li>{{ t('解压到固定目录（如 D:\\platform-tools），将该目录加入系统环境变量 PATH') }}</li>
                        <li>{{ t('重启 uTools 以继承新的 PATH，然后点击「重新检测」') }}</li>
                    </ol>
                    <button class="btn btn-small" type="button" :disabled="isSearching" @click="searchDevices">{{
                        t(isSearching ? '检测中...' : '重新检测') }}</button>
                </div>
                <p v-else-if="searchError" class="error-text">{{ localizeError(searchError) }}</p>
                <p v-else-if="devices.length === 0" class="hint">{{ t('未发现设备，请确认 adb 连接后刷新') }}</p>
                <p v-else-if="wiredDevices.length" class="hint">{{ t('已发现有线设备，优先使用稳定的 USB 连接。') }}</p>
                <p v-else-if="!props.standalone" class="hint">{{ t('暂未发现有线设备，可使用下方无线连接。') }}</p>
                <p v-if="!props.standalone && devices.length" class="hint">{{ t('可依次选择不同手机并点击“开始投屏”，每台设备会打开独立窗口。') }}</p>

                <section v-if="!props.standalone" class="wireless-fallback" :class="{ expanded: wirelessExpanded }">
                    <button class="wireless-fallback-toggle" type="button"
                        :aria-expanded="wirelessExpanded" aria-controls="wireless-fallback-panel"
                        @click="wirelessExpanded = !wirelessExpanded">
                        <span>
                            <strong>{{ t('无线连接') }}</strong>
                            <small>{{ wirelessDevices.length
                                ? `${t('已连接无线设备')} · ${wirelessDevices.length} · ${t('可继续添加')}`
                                : t('扫码配对或手动连接，可添加多台设备') }}</small>
                        </span>
                        <span class="wireless-fallback-chevron" aria-hidden="true"></span>
                    </button>
                    <div v-if="wirelessExpanded" id="wireless-fallback-panel" class="wireless-fallback-panel">
                        <WirelessConnection @connected="searchDevices" />
                    </div>
                </section>
            </div>
            <div v-if="props.standalone || mirrorViewActive" class="mirror-workspace"
                :class="{ 'sidebar-collapsed': sidebarCollapsed }">
                <div class="mirror-stage">
                    <canvas ref="canvasRef" class="mirror-canvas" tabindex="0"
                        @pointerdown="onPointerDown" @pointermove="onPointerMove"
                        @pointerup="onPointerUp" @pointercancel="onPointerUp" @wheel="onWheel"
                        @keydown="onKeydown" @keyup="onKeyup"></canvas>
                    <p v-if="!hasVideoFrame" class="hint mirror-placeholder" role="status">{{
                        t(switchingQuality ? '正在切换画质…' : '正在连接设备画面…')
                    }}</p>
                </div>

                <nav v-if="mirrorViewActive && sidebarCollapsed" class="compact-nav" :aria-label="t('安卓导航')">
                    <button v-for="shortcut in navigationShortcuts" :key="shortcut.name" type="button"
                        :disabled="switchingQuality" :aria-label="t(shortcut.label)" :title="t(shortcut.label)"
                        @mousedown.prevent @click="tapShortcut(shortcut.name)">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"
                            stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                            <path :d="shortcut.icon" />
                        </svg>
                    </button>
                </nav>

                <aside v-if="mirrorViewActive" v-show="!sidebarCollapsed" class="mirror-sidebar"
                    :class="{ 'files-sidebar': sidebarTab === 'files' }" :aria-label="t('投屏控制栏')">
                    <div class="mirror-sidebar-head">
                        <div>
                            <span class="sidebar-eyebrow" role="status">{{ badgeStatusText }}</span>
                            <strong>{{ t(sidebarTab === 'files' ? '手机文件' : '投屏控制') }}</strong>
                        </div>
                        <span class="live-dot" :title="t('投屏中')"></span>
                    </div>

                    <div class="sidebar-tabs" :aria-label="t('侧栏功能')">
                        <button class="btn btn-small" :class="{ 'tab-active': sidebarTab === 'controls' }" :aria-pressed="sidebarTab === 'controls'" @click="sidebarTab = 'controls'">{{ t('控制') }}</button>
                        <button class="btn btn-small" :class="{ 'tab-active': sidebarTab === 'files' }" :aria-pressed="sidebarTab === 'files'" @click="sidebarTab = 'files'">{{ t('文件') }}</button>
                    </div>
                    <AndroidFileBrowser v-show="sidebarTab === 'files'" :device="selectedDevice" />

                    <template v-if="sidebarTab === 'controls'">
                    <section class="toolbar-group" :aria-label="t('画质')">
                        <label class="sidebar-field"><span>{{ t('画质') }}</span>
                            <select v-model="qualityPreset" class="text-input" :disabled="qualityControlsDisabled"
                                @change="selectQualityPreset">
                                <option v-for="(preset, key) in qualityPresets" :key="key" :value="key">{{ t(preset.label) }}</option>
                                <option v-if="qualityPreset === 'custom'" value="custom" disabled>{{ t('自定义') }}</option>
                            </select>
                        </label>
                        <label class="sidebar-field"><span>{{ t('分辨率') }}</span>
                            <select v-model.number="quality.scale" class="text-input" :disabled="qualityControlsDisabled"
                                @change="customizeQuality">
                                <option :value="1">100%</option>
                                <option :value="0.8">80%</option>
                                <option :value="0.75">75%</option>
                                <option :value="0.5">50%</option>
                            </select>
                        </label>
                        <label class="sidebar-field"><span>{{ t('帧率') }}</span>
                            <select v-model.number="quality.maxFps" class="text-input" :disabled="qualityControlsDisabled"
                                @change="customizeQuality">
                                <option :value="0">{{ t('不限') }}</option>
                                <option :value="30">30 fps</option>
                                <option :value="60">60 fps</option>
                            </select>
                        </label>
                        <label class="sidebar-field"><span>{{ t('码率') }}</span>
                            <select v-model.number="quality.videoBitRate" class="text-input" :disabled="qualityControlsDisabled"
                                @change="customizeQuality">
                                <option :value="2000000">2 Mbps</option>
                                <option :value="3000000">3 Mbps</option>
                                <option :value="4000000">4 Mbps</option>
                                <option :value="8000000">8 Mbps</option>
                            </select>
                        </label>
                    </section>

                    <section class="toolbar-group">
                        <h2>{{ t('导航按键') }}</h2>
                        <div class="shortcut-grid">
                            <button v-for="s in shortcuts" :key="s.name" class="btn btn-small" type="button"
                                :disabled="switchingQuality" @mousedown.prevent @click="tapShortcut(s.name)">{{ t(s.label) }}</button>
                        </div>
                    </section>

                    <section class="toolbar-group">
                        <h2>{{ t('设备操作') }}</h2>
                        <div class="sidebar-actions">
                            <button class="btn btn-small" :class="{ 'btn-danger': screenOff }" type="button"
                                :disabled="switchingQuality" @mousedown.prevent @click="toggleScreenPower">{{ t(screenOff ? '点亮屏幕' : '关屏投射') }}</button>
                            <button class="btn btn-small" :class="{ 'btn-danger': isRecording }" type="button"
                                :disabled="!mirroring || switchingQuality || !!recordBusyText || !sessionMeta"
                                @mousedown.prevent @click="toggleRecording">{{
                                    recordBusyText ? t(recordBusyText) : (isRecording ? `● ${t('录制中')} ${fmtTime(recordSeconds)}` : t('开始录制'))
                                }}</button>
                        </div>
                    </section>

                    <section class="toolbar-group text-send-group">
                        <h2>{{ t('发送文本') }}</h2>
                        <input v-model="sendTextValue" class="text-input mirror-text-input" type="text"
                            :placeholder="t('支持中文，Enter 发送')" :disabled="switchingQuality" @keyup.enter="sendText" />
                        <button class="btn btn-small" type="button" :disabled="switchingQuality || !sendTextValue"
                            @mousedown.prevent @click="sendText">{{ t('发送到设备') }}</button>
                    </section>

                    </template>
                    <p v-if="searchError" class="error-text sidebar-error">{{ localizeError(searchError) }}</p>
                    <button class="btn btn-danger stop-mirror-button" type="button" :disabled="applyingQuality"
                        @click="stopMirror()">{{ t('停止投屏') }}</button>
                </aside>
                <button v-if="mirrorViewActive" class="sidebar-toggle" type="button"
                    :class="{ 'is-collapsed': sidebarCollapsed }"
                    :title="t(sidebarCollapsed ? '展开工具栏' : '收起工具栏')"
                    :aria-label="t(sidebarCollapsed ? '展开右侧工具栏' : '收起右侧工具栏')"
                    :aria-expanded="!sidebarCollapsed" @mousedown.prevent
                    @click="sidebarCollapsed = !sidebarCollapsed">
                    <span class="sidebar-toggle-chevron" aria-hidden="true"></span>
                </button>
            </div>
            <div v-if="!mirrorViewActive" class="actions">
                <span v-if="lastEndReason && !mirroring" class="error-text disconnect-reason">{{ t('已断开') }}: {{ localizeError(lastEndReason) }}</span>
                <button class="btn btn-primary" type="button"
                    :disabled="!selectedDevice || starting || mirroring" @click="startMirror">{{
                        t(starting ? '启动中...' : (lastEndReason ? '重新连接' : '开始投屏'))
                    }}</button>
            </div>
            <LogPanel v-if="!props.standalone || !mirrorViewActive" :content="output" :status="badgeStatus" @clear="clearOutput" />
        </div>
    </div>
</template>

<style scoped>
.container {
    min-height: 100vh;
    display: flex;
    flex-direction: column;
}

.container.is-mirroring {
    height: 100vh;
    min-height: 0;
    overflow: hidden;
}

.content {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: var(--content-gap);
}

.is-mirroring .content {
    width: 100%;
    max-width: none;
    min-height: 0;
    padding: 10px;
    overflow: hidden;
}

.is-mirroring.is-compact .content {
    padding: 0;
}

.config-section {
    display: flex;
    flex-direction: column;
    gap: 10px;
}

.device-select {
    flex: 1 1 320px;
    min-width: 0;
}

.wireless-fallback {
    overflow: hidden;
    border: 1px solid var(--border-default);
    border-radius: var(--radius-control);
    background: var(--surface-card);
}

.wireless-fallback.expanded {
    border-color: var(--color-primary);
}

.wireless-fallback-toggle {
    display: flex;
    width: 100%;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 13px 16px;
    border: 0;
    background: transparent;
    color: var(--text-primary);
    text-align: left;
    cursor: pointer;
}

.wireless-fallback-toggle:hover {
    background: var(--surface-muted);
}

.wireless-fallback-toggle > span:first-child {
    display: flex;
    flex-direction: column;
    gap: 3px;
}

.wireless-fallback-toggle strong {
    font-size: 14px;
}

.wireless-fallback-toggle small {
    color: var(--text-tertiary);
    font-size: 12px;
}

.wireless-fallback-chevron {
    width: 8px;
    height: 8px;
    margin-right: 3px;
    border-right: 2px solid var(--text-tertiary);
    border-bottom: 2px solid var(--text-tertiary);
    transform: rotate(45deg);
    transition: transform .18s ease;
}

.wireless-fallback.expanded .wireless-fallback-chevron {
    transform: rotate(225deg);
}

.wireless-fallback-panel {
    padding: 0 10px 10px;
}

.wireless-fallback-panel :deep(.wireless-card) {
    border-radius: calc(var(--radius-control) - 2px);
    box-shadow: none;
}

.mirror-workspace {
    position: relative;
    display: flex;
    flex: 1 1 0;
    gap: 10px;
    min-width: 0;
    min-height: 320px;
}

.sidebar-toggle {
    position: fixed;
    z-index: 20;
    top: 50%;
    right: 0;
    width: 28px;
    height: 58px;
    padding: 0;
    border: 1px solid rgba(126, 158, 187, .48);
    border-right: 0;
    border-radius: 12px 0 0 12px;
    background: linear-gradient(145deg, rgba(45, 61, 77, .96), rgba(20, 29, 38, .96));
    color: #dbeaf5;
    box-shadow: -5px 0 18px rgba(0, 0, 0, .3), inset 1px 0 rgba(255, 255, 255, .08);
    backdrop-filter: blur(10px);
    cursor: pointer;
    transform: translateY(-50%);
    transition: width .16s ease, border-color .16s ease, background .16s ease, color .16s ease;
}

.sidebar-toggle:hover,
.sidebar-toggle:focus-visible {
    width: 32px;
    border-color: rgba(108, 184, 240, .8);
    outline: none;
    background: linear-gradient(145deg, #315675, #1d3549);
    color: #fff;
}

.sidebar-toggle-chevron {
    display: block;
    width: 9px;
    height: 9px;
    margin: 0 auto;
    border-top: 2px solid currentColor;
    border-right: 2px solid currentColor;
    transform: translateX(-2px) rotate(45deg);
    transition: transform .2s ease;
}

.sidebar-toggle:not(.is-collapsed) .sidebar-toggle-chevron {
    transform: translateX(2px) rotate(225deg);
}

.sidebar-toggle.is-collapsed {
    width: 16px;
    height: 44px;
    border-radius: 8px 0 0 8px;
}

.sidebar-toggle.is-collapsed:hover,
.sidebar-toggle.is-collapsed:focus-visible {
    width: 24px;
}

.sidebar-toggle.is-collapsed .sidebar-toggle-chevron {
    width: 7px;
    height: 7px;
}

.mirror-stage {
    position: relative;
    display: flex;
    flex: 1 1 0;
    align-items: center;
    justify-content: center;
    min-width: 0;
    min-height: 320px;
    background: #000;
    border: 1px solid #202b37;
    border-radius: 10px;
    overflow: hidden;
}

.mirror-canvas {
    display: block;
    max-width: 100%;
    max-height: 60vh;
    object-fit: contain;
    /* 触屏宿主上防止触摸拖动被浏览器 pan 手势抢走（退化为 pointercancel） */
    touch-action: none;
}

.is-mirroring .mirror-workspace,
.is-mirroring .mirror-stage {
    min-height: 240px;
}

.is-mirroring .mirror-canvas {
    width: 100%;
    height: 100%;
    max-width: 100%;
    max-height: 100%;
}

.is-compact .sidebar-collapsed {
    flex-direction: column;
    gap: 0;
    min-height: 0;
}

.is-compact .mirror-stage {
    min-height: 0;
    border: 0;
    border-radius: 0;
}

.compact-nav {
    display: grid;
    flex: 0 0 auto;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    box-sizing: border-box;
    height: v-bind('compactNavHeight + "px"');
    border-top: 1px solid #273442;
    background: #151d26;
}

.compact-nav button {
    display: grid;
    place-items: center;
    min-width: 0;
    padding: 0;
    border: 0;
    background: transparent;
    color: #d8e1ea;
    cursor: pointer;
}

.compact-nav button:hover:not(:disabled) {
    background: #202b37;
    color: #edf3f8;
}

.compact-nav button:active:not(:disabled) {
    background: #293746;
}

.compact-nav button:focus-visible {
    outline: 2px solid #829ab0;
    outline-offset: -3px;
}

.compact-nav button:disabled {
    opacity: .45;
    cursor: default;
}

.compact-nav svg {
    width: 22px;
    height: 22px;
}

.mirror-placeholder {
    position: absolute;
    inset: 50% auto auto 50%;
    margin: 0;
    transform: translate(-50%, -50%);
}

.mirror-sidebar {
    display: flex;
    flex: 0 0 218px;
    flex-direction: column;
    gap: 14px;
    min-height: 0;
    padding: 16px;
    border: 1px solid #273442;
    border-radius: 10px;
    background: #151d26;
    color: #e7edf4;
    overflow-x: hidden;
    overflow-y: auto;
}

.sidebar-tabs { display: flex; gap: 4px; padding: 3px; border: 1px solid #283340; border-radius: 8px; background: #10171f; }
.sidebar-tabs .btn { flex: 1; }

.mirror-sidebar-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-bottom: 4px;
}

.mirror-sidebar-head > div {
    display: flex;
    flex-direction: column;
    gap: 3px;
}

.mirror-sidebar-head strong {
    font-size: 16px;
}

.sidebar-eyebrow {
    color: #6fca95;
    font-size: 9px;
    font-weight: 700;
    letter-spacing: 1.4px;
}

.live-dot {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: #45c477;
    box-shadow: 0 0 0 4px rgba(69, 196, 119, 0.13);
}

.toolbar-group {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-top: 13px;
    border-top: 1px solid #2b3744;
}

.toolbar-group h2 {
    margin: 0;
    color: #8fa1b4;
    font-size: 10px;
    font-weight: 700;
    letter-spacing: .08em;
}

.sidebar-field {
    display: grid;
    grid-template-columns: 46px minmax(0, 1fr);
    align-items: center;
    gap: 8px;
    color: #aebbc8;
    font-size: 11px;
}

.sidebar-field .text-input,
.mirror-sidebar .mirror-text-input {
    width: 100%;
    height: 32px;
    border-color: #344353;
    background: #10171f;
    color: #edf3f8;
    font-size: 12px;
}

.sidebar-field .text-input {
    padding-inline: 8px;
    color-scheme: dark;
}

.sidebar-field .text-input:disabled {
    opacity: .65;
}

.shortcut-grid,
.sidebar-actions {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 7px;
}

.mirror-sidebar .btn:not(.btn-danger) {
    border-color: #344353;
    background: #202b37;
    color: #d8e1ea;
}

.mirror-sidebar .btn:hover:not(:disabled):not(.btn-danger) {
    border-color: #50647a;
    background: #293746;
    color: #fff;
}

/* Keep selected tabs distinct from the generic sidebar button and hover styles. */
.mirror-sidebar .sidebar-tabs .btn:not(.btn-danger) {
    border-color: transparent;
    border-radius: 5px;
    background: transparent;
    color: #8999a9;
    box-shadow: none;
}

.mirror-sidebar .sidebar-tabs .btn:hover:not(:disabled):not(.btn-danger) {
    border-color: transparent;
    background: #1b2530;
    color: #c6d1db;
}

.mirror-sidebar .sidebar-tabs .btn.tab-active:not(.btn-danger),
.mirror-sidebar .sidebar-tabs .btn.tab-active:hover:not(:disabled):not(.btn-danger) {
    border-color: #3a4755;
    background: #293440;
    color: #edf2f7;
    font-weight: 600;
    box-shadow: none;
}

.sidebar-tabs .btn:focus-visible {
    outline: 2px solid #829ab0;
    outline-offset: 2px;
}

.mirror-sidebar.files-sidebar {
    flex-basis: min(420px, 55%);
    min-width: 0;
}

.files-sidebar > .mirror-sidebar-head,
.files-sidebar > .sidebar-tabs {
    flex-shrink: 0;
}

.files-sidebar :deep(.phone-files) {
    flex: 1 1 auto;
    min-height: 0;
}

.files-sidebar :deep(.phone-files > :not(.file-list)) {
    flex-shrink: 0;
}

.files-sidebar :deep(.file-list) {
    flex: 1 1 auto;
    min-height: 120px;
    max-height: none;
}

.mirror-text-input {
    min-width: 0;
}

.text-send-group .btn,
.stop-mirror-button {
    width: 100%;
}

.sidebar-error {
    margin: 0;
    padding: 9px;
    border-radius: 6px;
    background: rgba(211, 62, 62, .12);
    font-size: 11px;
    line-height: 1.45;
}

.stop-mirror-button {
    flex: 0 0 auto;
    margin-top: auto;
}

/* actions 行内与按钮并排的断线原因文案：垂直居中，不随默认 stretch 拉伸 */
.disconnect-reason {
    align-self: center;
}

@media (max-width: 720px) {
    .is-mirroring .content {
        padding: 7px;
    }

    .mirror-workspace {
        gap: 7px;
    }

    .mirror-sidebar {
        flex-basis: 178px;
        gap: 11px;
        padding: 12px;
    }

    .sidebar-actions {
        grid-template-columns: 1fr;
    }
}

.adb-guide {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 14px 16px;
    border: 1px solid var(--border-default);
    border-radius: var(--radius-control);
    background: var(--color-primary-soft);
    font-size: 13px;
    color: var(--text-secondary);
}

.adb-guide h2 {
    margin: 0;
    font-size: 14px;
    color: var(--text-primary);
}

.adb-guide ol {
    margin: 0;
    padding-left: 18px;
    display: flex;
    flex-direction: column;
    gap: 4px;
}

.adb-guide a {
    color: var(--color-primary);
}

.adb-guide code {
    padding: 1px 4px;
    border-radius: 4px;
    background: var(--surface-muted);
}

.adb-guide .btn {
    align-self: flex-start;
}
</style>
