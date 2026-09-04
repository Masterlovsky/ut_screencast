# 安卓投屏（uTools 插件）

在 uTools 中投屏并操控你的 Android 设备：画面清晰、延迟低、支持鼠标键盘操作与录屏。
基于 scrcpy 服务端（Apache 2.0）自研客户端实现，无需在电脑上安装 scrcpy。

## 功能

- **独立窗口投屏**：设备画面在独立窗口中实时显示，可缩放、全屏
- **鼠标操控**：点击、拖动、滚轮滚动，多点触控手势自然映射
- **键盘操控**：画布聚焦时按键直达设备，侧栏提供返回 / Home / 多任务 / 音量 / 电源快捷键
- **发送文本**：中文文本直接发送到设备剪贴板并粘贴
- **MP4 录屏**：一键录制投屏画面并保存为 MP4
- **关屏投射**：关闭设备屏幕但继续投射与操控（护屏省电）
- **画质调节**：分辨率（原画 / 720p / 1080p）、帧率（30 / 60 fps）、码率（4 / 8 / 16 Mbps）

## 环境要求

- Windows / macOS / Linux（uTools 支持的平台）
- 电脑需安装 Android 平台工具 **adb** 并加入 PATH：
  1. 从 [Android Platform Tools 官方下载页](https://developer.android.com/tools/releases/platform-tools) 下载（国内可搜索「platform-tools 下载」选择镜像站）
  2. 解压到固定目录（如 `D:\platform-tools`），将该目录加入系统环境变量 PATH
  3. 重启 uTools 后生效
- 安卓设备已开启 **USB 调试** 并连接电脑（或已通过无线 adb 连接）

## 使用

1. uTools 触发关键词：`投屏` / `安卓投屏` / `scrcpy`
2. 选择设备 → 「开始投屏」（自动在独立窗口打开）
3. 在投屏窗口侧栏使用录制、快捷键、画质等功能

## 常见问题

- **提示「未检测到 adb」**：按引导卡片安装 platform-tools 并配置 PATH，重启 uTools
- **搜索不到设备**：确认手机已开启 USB 调试、连接弹窗已授权；可点「刷新设备」重试
- **投屏自动断开**：数据线质量、设备休眠策略（投屏期间会保持唤醒）或 adb 连接不稳均可能导致，重连即可
- **录制文件在哪**：停止录制时弹出保存对话框，自行选择位置

## 开源声明

投屏服务端基于 [scrcpy](https://github.com/Genymobile/scrcpy)（Apache License 2.0），
其 LICENSE 随插件分发（`scrcpy/LICENSE-scrcpy`）。

## 开发

```bash
npm install
npm run dev            # 打包 preload 后启动 Vite 开发服务
npm run build:preload  # 单独打包 src/preload/services.js
npm run build          # 构建生产产物到 dist/
npm test               # 运行 scrcpy 协议层回归测试
```
