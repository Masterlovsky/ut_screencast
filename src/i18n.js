import { ref } from "vue";

export function resolveLanguage(preferredLanguages) {
    const first = Array.isArray(preferredLanguages) ? preferredLanguages[0] : preferredLanguages;
    return /^zh(?:-|$)/i.test(String(first || "")) ? "zh-CN" : "en";
}

const messages = {
    "未连接": "Not connected",
    "投屏中": "Mirroring",
    "已停止": "Stopped",
    "异常": "Error",
    "请选择设备": "Select a device",
    "当前环境不支持独立投屏窗口": "This environment does not support a separate mirror window",
    "安卓投屏": "Android Screen Mirror",
    "在插件窗口内查看并操控 Android 设备": "Mirror and control an Android device",
    "目标设备": "Target device",
    "搜索中...": "Searching...",
    "刷新设备": "Refresh devices",
    "adb 不可用": "adb unavailable",
    "插件已内置 adb，但本次运行失败；请查看下方错误详情。如内置文件缺失或无法复制，可手动安装 Android Platform Tools 并将 adb 加入 PATH：": "Bundled adb failed. Check the error below. If bundled files are missing or cannot be copied, install Android Platform Tools and add adb to PATH:",
    "下载 Platform Tools：": "Download Platform Tools:",
    "官方下载页": "Official download page",
    "解压到固定目录（如 D:\\platform-tools），将该目录加入系统环境变量 PATH": "Extract to a permanent directory (for example, D:\\platform-tools) and add it to your system PATH.",
    "重启 uTools 以继承新的 PATH，然后点击「重新检测」": "Restart uTools to pick up the new PATH, then click Check again.",
    "检测中...": "Checking...",
    "重新检测": "Check again",
    "未发现设备，请确认 adb 连接后刷新": "No devices found. Check the adb connection, then refresh.",
    "每台设备会在独立窗口中投屏；可返回此处选择另一台设备继续打开。": "Each device opens in a separate window. Return here to open another device.",
    "正在连接设备画面…": "Connecting to the device display…",
    "投屏控制栏": "Mirror controls",
    "投屏控制": "Mirror controls",
    "画质": "Video quality",
    "分辨率": "Resolution",
    "原画": "Original",
    "帧率": "Frame rate",
    "不限": "Uncapped",
    "码率": "Bitrate",
    "导航按键": "Navigation",
    "设备操作": "Device controls",
    "返回": "Back",
    "多任务": "Recent apps",
    "音量−": "Volume −",
    "音量+": "Volume +",
    "电源": "Power",
    "点亮屏幕": "Turn screen on",
    "关屏投射": "Turn screen off",
    "开始录制": "Start recording",
    "录制中": "Recording",
    "发送文本": "Send text",
    "支持中文，Enter 发送": "Enter text and press Enter to send",
    "发送到设备": "Send to device",
    "停止投屏": "Stop mirroring",
    "展开工具栏": "Expand toolbar",
    "收起工具栏": "Collapse toolbar",
    "展开右侧工具栏": "Expand right toolbar",
    "收起右侧工具栏": "Collapse right toolbar",
    "启动中...": "Starting...",
    "重新连接": "Reconnect",
    "开始投屏": "Start mirroring",
    "执行日志": "Activity log",
    "行": "lines",
    "复制": "Copy",
    "清空": "Clear",
    "日志已复制": "Log copied",
    "正在启动录制...": "Starting recording...",
    "正在封装 MP4...": "Finalizing MP4...",
    "无法开始录制": "Could not start recording",
    "保存投屏录像": "Save mirror recording",
    "录像已保存": "Recording saved",
    "封装失败": "MP4 finalization failed",
    "搜索设备失败": "Could not search for devices",
    "当前 uTools 内核不支持 WebCodecs，请升级 uTools 后重试": "This uTools runtime does not support WebCodecs. Upgrade uTools and try again.",
    "启动投屏失败": "Could not start mirroring",
    "录制中不能调整画质": "Video quality cannot be changed while recording",
    "已断开": "Disconnected",
    "会话中断，裸流保留于": "Session interrupted. Raw stream saved at",
    "录制已中断，裸流保留于": "Recording interrupted. Raw stream saved at",
    "含协议帧头，需工具转换后播放": "contains protocol frame headers and requires conversion before playback",
    "会话结束": "Session ended",
    "录制缺少 SPS/PPS，无法封装 MP4": "Recording is missing SPS/PPS and cannot be saved as MP4",
    "录制没有可用的关键帧，无法封装 MP4": "Recording has no usable keyframe and cannot be saved as MP4",
    "投屏正在启动中": "Mirroring is already starting",
    "未找到 scrcpy-server": "scrcpy-server not found",
    "释放 scrcpy-server 到临时目录失败": "Could not extract scrcpy-server to a temporary directory",
    "push scrcpy-server 失败": "Could not push scrcpy-server",
    "adb forward 失败": "adb forwarding failed",
    "连接 scrcpy 失败": "Could not connect to scrcpy",
    "已取消": "Cancelled",
    "投屏未启动": "Mirroring has not started",
    "已在录制中": "Already recording",
    "未在录制": "Not recording",
};

const errorKeys = [
    "当前环境不支持独立投屏窗口", "adb 不可用", "无法开始录制", "封装失败",
    "搜索设备失败", "当前 uTools 内核不支持 WebCodecs，请升级 uTools 后重试",
    "启动投屏失败", "录制中不能调整画质", "会话中断，裸流保留于",
    "录制已中断，裸流保留于", "含协议帧头，需工具转换后播放",
    "录制缺少 SPS/PPS，无法封装 MP4", "录制没有可用的关键帧，无法封装 MP4",
    "投屏正在启动中", "未找到 scrcpy-server", "释放 scrcpy-server 到临时目录失败",
    "push scrcpy-server 失败", "adb forward 失败", "连接 scrcpy 失败",
    "已取消", "投屏未启动", "已在录制中", "未在录制",
].sort((a, b) => b.length - a.length);

const browserLanguages = () =>
    typeof navigator === "undefined" ? [] : navigator.languages?.length ? navigator.languages : [navigator.language];

export const language = ref(resolveLanguage(browserLanguages()));

export function syncLanguage() {
    language.value = resolveLanguage(browserLanguages());
    if (typeof document !== "undefined") document.documentElement.lang = language.value;
}

export function t(source) {
    return language.value === "zh-CN" ? source : (messages[source] || source);
}

export function localizeError(message) {
    if (language.value === "zh-CN" || !message) return message;
    let translated = String(message);
    for (const zh of errorKeys) {
        const en = messages[zh];
        if (translated.includes(zh)) translated = translated.replaceAll(zh, en);
    }
    return translated;
}
