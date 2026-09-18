# 安卓投屏（uTools 插件）

简体中文 | [English](README.en.md)

一个用于在 [uTools](https://www.u.tools/) 中投屏并操控 Android 设备的插件。插件内置 [scrcpy](https://github.com/Genymobile/scrcpy) 4.1 服务端，并自行处理视频解码与控制消息；电脑上无需另装 scrcpy。

界面支持简体中文和英文：根据运行环境报告的首选语言自动选择，中文优先时显示中文，其他语言显示英文。系统首选语言变更后，重新打开插件即可更新界面；若运行环境发出语言变化事件，已打开的窗口也会随之更新。

## 功能

- 每台设备在独立窗口中投屏；窗口可调整大小、全屏，工具栏可收起。
- 使用鼠标点击、拖动、滚动和多点触控手势操控设备；聚焦画面后可使用键盘。
- 侧栏提供返回、Home、多任务、音量和电源快捷键，也可发送中文等文本到设备并粘贴。
- 关屏投射：关闭设备显示屏，同时继续投屏和操控；停止投屏时会尝试点亮设备屏幕。
- 录制无音频的 MP4 视频；停止录制时选择保存位置。
- 调整分辨率（原画、720p、1080p）、帧率（不限、30、60 fps）和视频码率（4、8、16 Mbps）。更改画质会重启投屏会话，录制期间不能更改。
- 在插件内通过 mDNS 发现同一局域网内的 Android 11+ 无线调试设备，支持二维码或 6 位 PIN 配对、手动输入 `IP:端口` 连接，以及保存设备后自动重连。

## 运行要求

- 当前打包面向 **Windows x64**，附带 Windows 版 adb。内置 adb 文件缺失或无法复制到临时目录时，插件会改用系统 `PATH` 中的 `adb`。当前包未提供 macOS 或 Linux 的 adb，不能据此假定这两个平台可直接使用。
- 安装 uTools，并使用支持 WebCodecs 的 uTools 内核；如果界面提示不支持 WebCodecs，请升级 uTools。
- Android 设备已开启 **USB 调试**，连接电脑后在设备上允许调试授权。也可以使用已经通过 adb 建立连接的无线设备。

## 使用方法

1. 在 uTools 中输入 `投屏`、`安卓投屏`、`安卓镜像`、`screen mirror` 或 `scrcpy`。
2. USB 设备可直接从设备列表选择。首次使用局域网投屏时，在「无线连接」区域显示二维码，然后用手机无线调试页面的“使用二维码配对设备”扫描；也可切换到 PIN 配对，输入配对地址和 6 位配对码。
3. 完成首次配对后，「无线连接」区域会开放自动发现和手动 `IP:端口` 连接，成功连接的地址将在下次打开插件时自动重连。
4. 从设备列表中选择设备，点击「开始投屏」。画面会在独立窗口中打开；可返回入口窗口为其他设备再开窗口。
5. 在投屏窗口使用画面和右侧工具栏。点击「开始录制」后，再次点击录制按钮或停止投屏时会打开 MP4 保存对话框。

## 常见问题

- **找不到设备**：检查 USB 调试是否开启、手机上的授权弹窗是否已确认，并点击「刷新设备」。Android 11+ 无线调试请确认电脑和手机位于同一局域网；若 mDNS 被防火墙或网络配置阻断，可使用无线调试页面中的地址手动配对和连接。
- **提示「adb 不可用」**：当前选用的 adb 未成功运行。若内置文件缺失或无法复制，可从 [Android 官方 Platform Tools 下载页](https://developer.android.com/tools/releases/platform-tools) 安装 adb，加入 `PATH` 后重启 uTools，再点击「重新检测」。若内置 adb 文件存在但运行失败，插件当前不会自动切换到 `PATH` 中的 adb；请查看界面中的错误详情。
- **提示不支持 WebCodecs**：升级 uTools 后重试。
- **投屏意外断开**：检查 USB 线或无线 adb 连接，然后在投屏窗口点击「重新连接」。如果断开时正在录制，界面会显示保留的临时裸流路径；该文件含协议帧头，不能直接当作 MP4 播放。
- **录像保存在哪里**：停止录制时选择路径；取消保存对话框则不会生成 MP4 文件。录像不包含设备音频。

## 开发

```bash
npm install
npm run dev            # 打包 preload 并启动 Vite 开发服务器
npm run build:preload  # 将 src/preload/services.js 打包到 public/preload/services.js
npm run build          # 打包 preload，并生成 dist/
npm test               # 运行 Node.js 协议与相关回归测试
```

`npm run dev` 启动的是开发服务器；设备连接和独立窗口等功能需要在 uTools 中运行。修改 preload 源码后，运行 `npm run build:preload` 以更新分发文件。

## 许可

本项目以 [Apache License 2.0](LICENSE) 开源。

## 第三方组件与许可

插件随附 scrcpy 4.1 服务端，许可见 [`public/scrcpy/LICENSE-scrcpy`](public/scrcpy/LICENSE-scrcpy)（Apache License 2.0）。Windows adb 二进制文件的许可说明见 [`public/adb/LICENSE-adb.txt`](public/adb/LICENSE-adb.txt)。
