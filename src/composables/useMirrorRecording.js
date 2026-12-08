import { ref } from "vue";
import { language, t } from "../i18n.js";
import { encodeResetVideo } from "../utils/scrcpy/controlMessages.js";
import { createMp4Recorder } from "../utils/scrcpy/recordingMux.js";

export function useMirrorRecording(sessionMeta, onError) {
    const isRecording = ref(false);
    const recordSeconds = ref(0);
    const recordBusyText = ref("");
    let timer;
    let recorder;
    let capture;
    let lastConfig;
    let session = 0;

    function clearTimer() {
        clearInterval(timer);
        timer = undefined;
    }

    function resetRecording() {
        session++;
        clearTimer();
        isRecording.value = false;
        recordBusyText.value = "";
        capture = undefined;
        recorder = undefined;
        lastConfig = undefined;
    }

    function feedRecorder(frame) {
        if (frame.config) lastConfig = frame;
        recorder?.addFrame(frame);
    }

    function recordingInterrupted() {
        if (isRecording.value && capture) {
            onError(`会话中断，裸流保留于 ${capture.path}（含协议帧头，需工具转换后播放）`);
        }
        resetRecording();
    }

    async function toggleRecording() {
        if (recordBusyText.value) return;
        const currentSession = session;
        if (!isRecording.value) {
            const size = sessionMeta.value;
            if (!size) return;
            recordBusyText.value = "正在启动录制...";
            try {
                const result = await window.services.startMirrorRecording();
                if (session !== currentSession) return;
                if (result.code !== 0) throw new Error(result.error || "无法开始录制");
                capture = result;
                recorder = createMp4Recorder(size);
                if (lastConfig) recorder.addFrame(lastConfig);
                isRecording.value = true;
                window.services.sendMirrorControl(encodeResetVideo());
                recordSeconds.value = 0;
                timer = setInterval(() => { recordSeconds.value++; }, 1000);
            } catch (err) {
                if (session === currentSession) {
                    onError(err.message || String(err));
                    const interruptedCapture = capture;
                    capture = undefined;
                    recorder = undefined;
                    isRecording.value = false;
                    if (interruptedCapture) {
                        await window.services.stopMirrorRecording(interruptedCapture.id);
                        await window.services.discardMirrorRecording(interruptedCapture.id);
                    }
                }
            } finally {
                if (session === currentSession) recordBusyText.value = "";
            }
            return;
        }

        const previousCapture = capture;
        const previousRecorder = recorder;
        recordBusyText.value = "正在封装 MP4...";
        clearTimer();
        try {
            const stopped = await window.services.stopMirrorRecording(previousCapture.id);
            if (session !== currentSession) return;
            recorder = undefined;
            isRecording.value = false;
            if (stopped.code !== 0) throw new Error(stopped.error);
            const result = await window.services.saveMirrorRecording(previousRecorder.finalize(), language.value);
            if (result.code !== 0) throw new Error(result.error);
            if (!result.cancelled) window.utools.showNotification(t("录像已保存"));
            const discarded = await window.services.discardMirrorRecording(previousCapture.id);
            if (discarded.code !== 0 && session === currentSession) onError(discarded.error);
        } catch (err) {
            if (session === currentSession) {
                onError(`封装失败: ${err.message || err}。录制已中断，裸流保留于 ${previousCapture.path}（含协议帧头，需工具转换后播放）`);
            }
        } finally {
            if (session === currentSession) {
                capture = undefined;
                recorder = undefined;
                isRecording.value = false;
                recordBusyText.value = "";
            }
        }
    }

    return { isRecording, recordSeconds, recordBusyText, feedRecorder, toggleRecording, recordingInterrupted, resetRecording };
}
