<script lang="ts" setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { useTaskRunner } from "../composables/useTaskRunner.js";
import { useMirrorRecording } from "../composables/useMirrorRecording.js";
import { isWirelessDevice, useMirrorDevices } from "../composables/useMirrorDevices.js";
import Statusbar from "../components/Statusbar.vue";
import LogPanel from "../components/LogPanel.vue";
import AppSelect from "../components/AppSelect.vue";
import WirelessConnection from "../components/WirelessConnection.vue";
import AndroidFileBrowser from "../components/AndroidFileBrowser.vue";
import "../styles/common.css";
import { createVideoStreamParser } from "../utils/scrcpy/streamParser.js";
import { createPointerMoves } from "./pointerMoves.js";
import { createMirrorDecoder } from "./videoDecoder.js";
import {
    encodeInjectTouchEvent, encodeScrollEvent,
    encodeInjectKeycode, encodeSetClipboard, encodeSetDisplayPower, encodeResetVideo,
    wheelDeltaToScrollTicks,
    ACTION_DOWN, ACTION_UP, ACTION_MOVE, BUTTON_PRIMARY,
} from "../utils/scrcpy/controlMessages.js";
import { mapKeyboardEvent, mapKeyToShortcut } from "../utils/scrcpy/keycodes.js";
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
const frameRate = ref("");
const awaitingQualityFrame = ref(false);
const switchingQuality = computed(() => applyingQuality.value || awaitingQualityFrame.value);
const mirrorViewActive = computed(() => mirroring.value || applyingQuality.value);
const nativeStarting = ref(false);
const helpDialog = ref<HTMLDialogElement | null>(null);
const nativeBuffer = ref("auto");
const nativeBitrate = ref("auto");
const nativeMirrorAvailable = !props.standalone && !!window.services?.nativeMirrorAvailable?.();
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

const {
    isRecording, recordSeconds, recordBusyText, feedRecorder,
    toggleRecording, recordingInterrupted, resetRecording,
} = useMirrorRecording(sessionMeta, (error: string) => { searchError.value = error; });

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
    recordingInterrupted();
    resetPipeline();
    lastEndReason.value = reason;
    reset();
    onLog(`[mirror] 会话结束: ${reason}\n`);
};

const startNativeMirror = async () => {
    const device = selectedDevice.value;
    if (!device || starting.value || nativeStarting.value)
        return;
    const viewer = viewerWindows.get(device);
    if (viewer && !viewer.isDestroyed?.()) {
        searchError.value = "请先关闭此设备的插件内投屏窗口";
        return;
    }
    searchError.value = "";
    nativeStarting.value = true;
    try {
        const wireless = isWirelessDevice({id: device});
        const bufferMs = nativeBuffer.value === "auto" ? (wireless ? 16 : 0) : Number(nativeBuffer.value);
        const bitrateMbps = nativeBitrate.value === "auto" ? (wireless ? 6 : 8) : Number(nativeBitrate.value);
        onLog("[mirror] H.265 " + bufferMs + " ms, " + bitrateMbps + " Mbps\n");
        const result = await window.services.startNativeMirror(device, onLog, ({code, error}) => {
            if (code && selectedDevice.value === device)
                searchError.value = error || "原生投屏退出，请查看运行日志";
        }, bufferMs, bitrateMbps);
        if (result.code !== 0)
            searchError.value = result.error;
    } catch (err: any) {
        searchError.value = err?.message || String(err);
    } finally {
        nativeStarting.value = false;
    }
};

const startMirror = async () => {
    if (disposed || starting.value || nativeStarting.value || mirroring.value) return;
    starting.value = true;
    let pendingParser: typeof parser = null;
    try {
        if (!props.standalone) {
            if (!selectedDevice.value) return;
            if (window.services?.nativeMirrorRunning?.(selectedDevice.value)) {
                searchError.value = "请先关闭此设备的原生投屏窗口";
                return;
            }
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
        frameRate.value = "";
        const nextDecoder = createMirrorDecoder({
            canvas,
            bufferMs: isWirelessDevice({ id: device }) ? 16 : 0,
            onFrameRate: (received: number, drawn: number) => {
                frameRate.value = `${t("接收")} ${received} · ${t("绘制")} ${drawn} fps`;
            },
            onKeyFrameNeeded: () => {
                if (parser === nextParser) window.services.sendMirrorControl(encodeResetVideo());
            },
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
                try { nextDecoder.push(f); }
                catch (e) { console.error("[mirror] preview frame error", e); }
                try { feedRecorder(f); }
                catch (e) { console.error("[mirror] recording frame error", e); }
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
        if (pendingParser && parser === pendingParser && !mirroring.value) {
            resetRecording();
            resetPipeline();
        }
        starting.value = false;
    }
};

const stopMirror = async ({ preserveFrame = false } = {}) => {
    if (isRecording.value) await toggleRecording();
    if (isRecording.value) recordingInterrupted();
    mirroring.value = false;
    activePointers.clear();
    // Drop buffered packets before the preload finishes stopping the session.
    resetPipeline(preserveFrame);
    screenOff.value = false;
    await window.services.stopScreenMirror();
    resetRecording();
};

// ---- 鼠标操控：canvas pointer/wheel → 设备端触摸/滚轮 ----

const send = (u8) => {
    if (mirroring.value && !switchingQuality.value) window.services?.sendMirrorControl(u8);
};

// The canvas uses object-fit: contain; find the displayed bounds, map to device coordinates, and clamp to the frame.
const toDevicePoint = (e) => {
    const meta = sessionMeta.value;
    const canvas = canvasRef.value;
    if (!meta || !canvas)
        return null;
    const rect = canvas.getBoundingClientRect();
    const scale = Math.min(rect.width / meta.width, rect.height / meta.height);
    const displayW = meta.width * scale;
    const displayH = meta.height * scale;
    const offX = (rect.width - displayW) / 2;
    const offY = (rect.height - displayH) / 2;
    const x = Math.round((e.clientX - rect.left - offX) / scale);
    const y = Math.round((e.clientY - rect.top - offY) / scale);
    return {
        x : Math.min(meta.width - 1, Math.max(0, x)),
        y : Math.min(meta.height - 1, Math.max(0, y)),
    };
};

const onPointerDown = (e) => {
    if (!mirroring.value || !sessionMeta.value || switchingQuality.value) return;
    e.preventDefault();
    e.target.setPointerCapture(e.pointerId);
    const point = toDevicePoint(e);
    if (!point)
        return;
    const { x, y } = point;
    activePointers.begin(e.pointerId, point);
    decoder?.notifyInput();
    send(encodeInjectTouchEvent({
        action : ACTION_DOWN,
        pointerId : e.pointerId,
        x,
        y,
        screenWidth : sessionMeta.value.width,
        screenHeight : sessionMeta.value.height,
        pressure : 1,
        actionButton : BUTTON_PRIMARY,
        buttons : BUTTON_PRIMARY,
    }));
};

const activePointers = createPointerMoves((pointerId: number, {x, y}: {x: number; y: number}) => {
    if (!sessionMeta.value)
        return;
    decoder?.notifyInput();
    send(encodeInjectTouchEvent({
        action : ACTION_MOVE,
        pointerId,
        x,
        y,
        screenWidth : sessionMeta.value.width,
        screenHeight : sessionMeta.value.height,
        pressure : 1,
        buttons : BUTTON_PRIMARY,
    }));
});

const onPointerMove = (e: PointerEvent) => {
    if (!activePointers.accepts(e.pointerId, e.type === "pointerrawupdate"))
        return;
    const point = toDevicePoint(e);
    if (point)
        activePointers.move(e.pointerId, point);
};

// Use the same cleanup path for pointercancel to avoid stale activePointers entries.
const onPointerUp = (e) => {
    if (!activePointers.end(e.pointerId) || !sessionMeta.value)
        return;
    e.preventDefault();
    const point = toDevicePoint(e);
    if (!point)
        return;
    const { x, y } = point;
    decoder?.notifyInput();
    send(encodeInjectTouchEvent({
        action : ACTION_UP,
        pointerId : e.pointerId,
        x,
        y,
        screenWidth : sessionMeta.value.width,
        screenHeight : sessionMeta.value.height,
        pressure : 0,
        buttons : 0,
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
    decoder?.notifyInput();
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
    quality: { label: "质量", settings: { scale: 0.75, maxFps: 30, videoBitRate: 3000000 } },
    original: { label: "原画", settings: { scale: 1, maxFps: 30, videoBitRate: 4000000 } },
    smooth: { label: "流畅", settings: { scale: 0.5, maxFps: 60, videoBitRate: 2000000 } },
};
const qualityPreset = ref<keyof typeof qualityPresets | "custom">("quality");
const quality = reactive({ ...qualityPresets.quality.settings });
const qualityControlsDisabled = computed(() => switchingQuality.value || isRecording.value || !!recordBusyText.value);
let nativeSize: { device: string; longEdge: number } | null = null;

const maxSizeForScale = async (device: string, scale: number) => {
    if (scale > 1) return scale;
    if (scale === 1) return 0;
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
    activePointers.clear();
    removeWindowSizeListener?.();
    removeWindowSizeListener = null;
    if (props.standalone) stopMirror();
});
</script>

<template>
    <div class="container" :class="{ 'is-mirroring': mirrorViewActive, 'is-compact': mirrorViewActive && sidebarCollapsed }">
        <Statusbar v-if="!props.standalone || !mirrorViewActive" logo="sublogos/screencast-logo-v2.png" eyebrow="Android Tools" :title="t('安卓投屏')"
            :status="badgeStatus" :statusText="badgeStatusText">
            <template #status-extra>
                <button type="button" class="mirror-help" aria-haspopup="dialog"
                    :aria-label="t('投屏设置与说明')" @click="helpDialog?.showModal()">!</button>
            </template>
        </Statusbar>
        <dialog ref="helpDialog" class="mirror-dialog" aria-labelledby="mirror-help-title"
            @click.self="helpDialog?.close()">
            <section class="mirror-dialog-body">
                <header>
                    <h2 id="mirror-help-title">{{ t('投屏设置与说明') }}</h2>
                    <button type="button" class="mirror-close" :aria-label="t('关闭')"
                        @click="helpDialog?.close()">×</button>
                </header>
                <template v-if="nativeMirrorAvailable">
                    <div class="config-row">
                        <label class="field-label" for="native-buffer">{{ t('原生投屏缓冲') }}</label>
                        <select id="native-buffer" v-model="nativeBuffer" class="text-input" :disabled="nativeStarting">
                            <option value="auto">{{ t('自动') }} ({{ t('无线') }} 16 ms / {{ t('有线') }} 0 ms)</option>
                            <option v-for="ms in [0, 16, 32]" :key="ms" :value="ms">{{ ms }} ms</option>
                        </select>
                    </div>
                    <div class="config-row">
                        <label class="field-label" for="native-bitrate">{{ t('原生投屏码率') }}</label>
                        <select id="native-bitrate" v-model="nativeBitrate" class="text-input" :disabled="nativeStarting">
                            <option value="auto">{{ t('自动') }} ({{ t('无线') }} 6 Mbps / {{ t('有线') }} 8 Mbps)</option>
                            <option v-for="rate in [6, 8]" :key="rate" :value="rate">{{ rate }} Mbps</option>
                        </select>
                    </div>
                </template>
                <ul>
                    <li v-if="!devices.length && !adbMissing">{{ t('未发现设备，请确认 adb 连接后刷新') }}</li>
                    <li v-else-if="wiredDevices.length">{{ t('已发现有线设备，优先使用稳定的 USB 连接。') }}</li>
                    <li v-else-if="!props.standalone && !adbMissing">{{ t('暂未发现有线设备，可使用无线连接。') }}</li>
                    <li v-if="!props.standalone">{{ t('无线连接支持扫码配对或手动连接，可添加多台设备。') }}</li>
                    <li v-if="!props.standalone">{{ t('依次选择手机并启动投屏，每台设备会打开独立窗口。') }}</li>
                    <li>{{ t('macOS/Linux 需自行安装 Platform Tools，并确保 adb 在 PATH 中。') }}</li>
                </ul>
            </section>
        </dialog>
        <div class="content">
            <div v-show="!mirrorViewActive" class="config-section">
                <div class="config-row">
                    <label class="field-label" for="mirror-device">{{ t('有线设备优先') }}</label>
                    <AppSelect id="mirror-device" v-model="selectedDevice" class="device-select"
                        :options="deviceOptions" :disabled="mirrorViewActive || isSearching || !devices.length" />
                    <button class="btn btn-small" type="button" :disabled="isSearching || mirrorViewActive"
                        @click="searchDevices">{{ t(isSearching ? '搜索中...' : '刷新设备') }}</button>
                </div>
                <div v-if="adbMissing" class="adb-guide">
                    <h2>{{ t('adb 不可用') }}</h2>
                    <p>{{ t('无法运行 adb。请查看下方错误详情，或手动安装 Android Platform Tools。') }}</p>
                    <p v-if="adbDetail" class="error-text">{{ localizeError(adbDetail) }}</p>
                    <ol>
                        <li>{{ t('下载 Platform Tools：') }}
                            <a href="https://developer.android.com/tools/releases/platform-tools" target="_blank"
                                rel="noopener">{{ t('官方下载页') }}</a>
                        </li>
                        <li>{{ t('将 Platform Tools 解压到固定目录，并将该目录加入 PATH') }}</li>
                        <li>{{ t('重启 uTools 以继承新的 PATH，然后点击「重新检测」') }}</li>
                    </ol>
                    <button class="btn btn-small" type="button" :disabled="isSearching" @click="searchDevices">{{
                        t(isSearching ? '检测中...' : '重新检测') }}</button>
                </div>
                <p v-else-if="searchError" class="error-text">{{ localizeError(searchError) }}</p>


                <section v-if="!props.standalone" class="wireless-fallback" :class="{ expanded: wirelessExpanded }">
                    <button class="wireless-fallback-toggle" type="button"
                        :aria-expanded="wirelessExpanded" aria-controls="wireless-fallback-panel"
                        @click="wirelessExpanded = !wirelessExpanded">
                        <strong>{{ t('无线连接') }}<template v-if="wirelessDevices.length"> · {{ wirelessDevices.length }}</template></strong>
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
                        @pointerdown="onPointerDown" @pointerrawupdate="onPointerMove" @pointermove="onPointerMove"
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
                            <span class="sidebar-eyebrow">{{ switchingQuality ? badgeStatusText : frameRate || badgeStatusText }}</span>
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
                                <option :value="720">720p</option>
                                <option :value="1080">1080p</option>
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
                                <option :value="16000000">16 Mbps</option>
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
                    <button class="btn btn-danger stop-mirror-button" type="button" :disabled="applyingQuality || !!recordBusyText"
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
                <span v-if="lastEndReason && !mirrorViewActive" class="error-text disconnect-reason">{{ t('已断开') }}: {{ localizeError(lastEndReason) }}</span>
                <button v-if="nativeMirrorAvailable" class="btn btn-primary" type="button"
                    :disabled="!selectedDevice || starting || nativeStarting" @click="startNativeMirror">{{
                        nativeStarting ? t('启动中...') : t('原生投屏（H.265）')
                    }}</button>
                <button class="btn" :class="{ 'btn-primary': !nativeMirrorAvailable }" type="button"
                    :disabled="!selectedDevice || starting || nativeStarting" @click="startMirror">{{
                        t(starting ? '启动中...' : lastEndReason ? '重新连接' : nativeMirrorAvailable ? '插件内投屏' : '开始投屏')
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

.mirror-help,
.mirror-close {
    display: grid;
    place-items: center;
    width: 30px;
    height: 30px;
    padding: 0;
    border: 1px solid var(--border-strong);
    border-radius: 50%;
    background: var(--surface-card);
    color: var(--text-secondary);
    font-size: 15px;
    font-weight: 700;
}
.mirror-close { font-size: 20px; border: none; font-weight: 400; }
.mirror-help:hover, .mirror-close:hover {
    background: var(--color-primary-soft);
    border-color: var(--color-primary);
    color: var(--color-primary);
}
.mirror-dialog {
    width: min(500px, calc(100% - 32px));
    max-height: 88vh;
    padding: 0;
    border: 1px solid var(--border-default);
    border-radius: 14px;
    color: var(--text-primary);
    background: var(--surface-card);
    box-shadow: var(--shadow-float);
}
.mirror-dialog::backdrop { background: rgba(12, 22, 38, .48); }
.mirror-dialog-body { display: grid; gap: 14px; padding: 20px; }
.mirror-dialog header { display: flex; align-items: center; justify-content: space-between; }
.mirror-dialog h2 { margin: 0; font-size: 17px; }
.mirror-dialog .config-row { display: grid; grid-template-columns: 110px minmax(0, 1fr); }
.mirror-dialog select { width: 100%; font-size: 13px; }
.mirror-dialog ul {
    margin: 0;
    padding: 12px 14px 12px 30px;
    border-radius: var(--radius-control);
    background: var(--surface-muted);
    color: var(--text-secondary);
    font-size: 13px;
    line-height: 1.65;
}
.mirror-dialog li + li { margin-top: 6px; }
@media (max-width: 490px) {
    .mirror-dialog .config-row { grid-template-columns: minmax(0, 1fr); gap: 6px; }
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

.wireless-fallback-toggle strong {
    font-size: 14px;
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
