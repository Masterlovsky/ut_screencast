<script lang="ts" setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref } from "vue";
import QRCode from "qrcode";
import { language, t, localizeError } from "../i18n.js";
import { createAdbQrPairingSession } from "../utils/adbQrPairing.js";

type MdnsService = {
    name: string;
    type: "connect" | "pairing";
    address: string;
    host: string;
};

type SavedDevice = {
    address: string;
    name: string;
    lastConnectedAt: string;
};

const emit = defineEmits(["connected"]);
const STORAGE_KEY = "screen-mirror-wireless-devices";
const PAIRING_COMPLETE_KEY = "screen-mirror-wireless-pairing-complete";

const discovered = ref<MdnsService[]>([]);
const savedDevices = ref<SavedDevice[]>([]);
const connectAddress = ref("");
const pairingAddress = ref("");
const pairingCode = ref("");
const discoveryBusy = ref(false);
const pairingBusy = ref(false);
const pairingComplete = ref(false);
const showAdditionalPairing = ref(false);
const pairingMode = ref<"qr" | "pin">("qr");
const qrDataUrl = ref("");
const qrActive = ref(false);
const qrPairingBusy = ref(false);
const qrSecondsLeft = ref(0);
const errorText = ref("");
const noticeText = ref("");
const busyAddresses = reactive(new Set<string>());
const connectionStates = reactive(new Map<string, string>());
let qrSession: null | { serviceName: string; password: string; payload: string } = null;
let qrPollTimer: null | ReturnType<typeof setTimeout> = null;
let qrCountdownTimer: null | ReturnType<typeof setInterval> = null;
let qrExpiresAt = 0;

const connectServices = computed(() => discovered.value.filter((item) =>
    item.type === "connect" && !savedDevices.value.some((saved) => saved.address === item.address),
));
const pairingServices = computed(() => discovered.value.filter((item) => item.type === "pairing"));

const formatLastConnected = (value: string) => {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return new Intl.DateTimeFormat(language.value === "zh-CN" ? "zh-CN" : "en", {
        dateStyle: "short",
        timeStyle: "short",
    }).format(date);
};

const storage = {
    get(key: string) {
        try {
            if (window.utools?.dbStorage) return window.utools.dbStorage.getItem(key);
            const value = window.localStorage.getItem(key);
            return value ? JSON.parse(value) : null;
        } catch (_) {
            return null;
        }
    },
    set(key: string, value: unknown) {
        try {
            if (window.utools?.dbStorage) window.utools.dbStorage.setItem(key, value);
            else window.localStorage.setItem(key, JSON.stringify(value));
        } catch (_) {
            // A storage failure must not prevent the current connection.
        }
    },
};

const saveHistory = () => storage.set(STORAGE_KEY, savedDevices.value);

const addressHost = (address: string) => {
    const value = String(address || "").trim();
    if (value.startsWith("[")) return value.slice(1, value.indexOf("]")).toLowerCase();
    return value.slice(0, value.lastIndexOf(":")).toLowerCase();
};

const upsertSavedDevice = (address: string, name = "") => {
    const existing = savedDevices.value.find((item) => item.address === address);
    if (existing) {
        existing.name = name || existing.name;
        existing.lastConnectedAt = new Date().toISOString();
    } else {
        savedDevices.value.push({ address, name, lastConnectedAt: new Date().toISOString() });
    }
    saveHistory();
};

const connectDevice = async (address: string, name = "", automatic = false) => {
    const input = String(address || "").trim();
    if (!input || busyAddresses.has(input)) return;
    busyAddresses.add(input);
    connectionStates.set(input, "连接中");
    if (!automatic) {
        errorText.value = "";
        noticeText.value = "";
    }
    try {
        const result = await window.services.connectAdbDevice(input);
        const normalizedAddress = result.address || input;
        if (result.code !== 0) {
            connectionStates.set(input, "连接失败");
            if (!automatic) errorText.value = result.error || "连接无线设备失败";
            return;
        }
        connectionStates.delete(input);
        connectionStates.set(normalizedAddress, "已连接");
        upsertSavedDevice(normalizedAddress, name);
        connectAddress.value = "";
        if (!automatic) noticeText.value = t("无线设备连接成功");
        emit("connected");
    } catch (error: any) {
        connectionStates.set(input, "连接失败");
        if (!automatic) errorText.value = error?.message || String(error);
    } finally {
        busyAddresses.delete(input);
    }
};

const discover = async () => {
    if (discoveryBusy.value) return discovered.value;
    discoveryBusy.value = true;
    errorText.value = "";
    try {
        const result = await window.services.discoverAdbMdnsServices();
        if (result.code !== 0) {
            discovered.value = [];
            errorText.value = result.error || "mDNS 发现失败";
            return discovered.value;
        }
        discovered.value = result.services || [];
        if (result.warnings?.length) {
            console.warn("[wireless] ignored unrecognized mDNS output", result.warnings);
        }
    } catch (error: any) {
        discovered.value = [];
        errorText.value = error?.message || String(error);
    } finally {
        discoveryBusy.value = false;
    }
    return discovered.value;
};

const selectPairingService = (service: MdnsService) => {
    pairingAddress.value = service.address;
    pairingCode.value = "";
};

const stopQrSession = () => {
    if (qrPollTimer) clearTimeout(qrPollTimer);
    if (qrCountdownTimer) clearInterval(qrCountdownTimer);
    qrPollTimer = null;
    qrCountdownTimer = null;
    qrSession = null;
    qrExpiresAt = 0;
    qrDataUrl.value = "";
    qrActive.value = false;
    qrPairingBusy.value = false;
    qrSecondsLeft.value = 0;
};

const completePairing = async (pairedHost: string) => {
    pairingComplete.value = true;
    showAdditionalPairing.value = false;
    storage.set(PAIRING_COMPLETE_KEY, true);
    noticeText.value = t("配对成功，正在查找设备");
    const services = await discover();
    const normalizedHost = String(pairedHost || "").toLowerCase();
    const connectionService = services.find((service) =>
        service.type === "connect"
        && String(service.host || addressHost(service.address)).toLowerCase() === normalizedHost,
    );
    if (connectionService) {
        await connectDevice(connectionService.address, connectionService.name);
    } else {
        noticeText.value = t("配对成功，暂未发现连接地址，请刷新发现");
    }
};

const pollQrPairing = async (session: { serviceName: string; password: string }) => {
    if (qrSession !== session || !qrActive.value) return;
    if (Date.now() >= qrExpiresAt) {
        stopQrSession();
        errorText.value = "二维码已过期，请重新生成";
        return;
    }
    try {
        const result = await window.services.discoverAdbMdnsServices();
        if (qrSession !== session || !qrActive.value) return;
        const service = (result.services || []).find((item: MdnsService) =>
            item.type === "pairing" && item.name === session.serviceName,
        );
        if (service) {
            qrPairingBusy.value = true;
            const pairResult = await window.services.pairAdbQrService(
                session.serviceName, session.password,
            );
            if (qrSession !== session) return;
            if (pairResult.code !== 0) {
                stopQrSession();
                errorText.value = pairResult.error || "二维码配对失败";
                return;
            }
            const host = service.host || addressHost(service.address);
            stopQrSession();
            await completePairing(host);
            return;
        }
    } catch (_) {
        // Keep polling until the session expires so transient mDNS errors can recover.
    }
    if (qrSession === session && qrActive.value) {
        qrPollTimer = setTimeout(() => pollQrPairing(session), 1500);
    }
};

const startQrPairing = async () => {
    stopQrSession();
    pairingMode.value = "qr";
    errorText.value = "";
    noticeText.value = "";
    try {
        const session = createAdbQrPairingSession();
        qrSession = session;
        const dataUrl = await QRCode.toDataURL(session.payload, {
            width: 280,
            margin: 2,
            errorCorrectionLevel: "M",
        });
        if (qrSession !== session || pairingMode.value !== "qr") return;
        qrDataUrl.value = dataUrl;
        qrActive.value = true;
        qrExpiresAt = Date.now() + 120000;
        qrSecondsLeft.value = 120;
        qrCountdownTimer = setInterval(() => {
            qrSecondsLeft.value = Math.max(0, Math.ceil((qrExpiresAt - Date.now()) / 1000));
            if (!qrSecondsLeft.value) {
                stopQrSession();
                errorText.value = "二维码已过期，请重新生成";
            }
        }, 1000);
        qrPollTimer = setTimeout(() => pollQrPairing(session), 500);
    } catch (error: any) {
        stopQrSession();
        errorText.value = error?.message || "无法生成配对二维码";
    }
};

const switchPairingMode = (mode: "qr" | "pin") => {
    if (mode === pairingMode.value) return;
    pairingMode.value = mode;
    errorText.value = "";
    noticeText.value = "";
    if (mode === "qr") startQrPairing();
    else stopQrSession();
};

const toggleAdditionalPairing = () => {
    showAdditionalPairing.value = !showAdditionalPairing.value;
    if (showAdditionalPairing.value) startQrPairing();
    else stopQrSession();
};

const beginPinPairing = (service: MdnsService) => {
    stopQrSession();
    pairingMode.value = "pin";
    showAdditionalPairing.value = true;
    selectPairingService(service);
};

const pairDevice = async () => {
    if (pairingBusy.value) return;
    pairingBusy.value = true;
    errorText.value = "";
    noticeText.value = "";
    try {
        const result = await window.services.pairAdbDevice(pairingAddress.value, pairingCode.value);
        if (result.code !== 0) {
            errorText.value = result.error || "无线配对失败";
            return;
        }
        const pairedAddress = result.address || pairingAddress.value;
        pairingCode.value = "";
        await completePairing(result.host || addressHost(pairedAddress));
    } catch (error: any) {
        errorText.value = error?.message || String(error);
    } finally {
        pairingBusy.value = false;
    }
};

const disconnectDevice = async (device: SavedDevice) => {
    if (busyAddresses.has(device.address)) return;
    busyAddresses.add(device.address);
    errorText.value = "";
    try {
        const result = await window.services.disconnectAdbDevice(device.address);
        if (result.code !== 0) {
            errorText.value = result.error || "断开无线设备失败";
            return;
        }
        connectionStates.set(device.address, "已断开");
        emit("connected");
    } catch (error: any) {
        errorText.value = error?.message || String(error);
    } finally {
        busyAddresses.delete(device.address);
    }
};

const removeSavedDevice = (address: string) => {
    savedDevices.value = savedDevices.value.filter((item) => item.address !== address);
    connectionStates.delete(address);
    saveHistory();
};

onMounted(async () => {
    pairingComplete.value = storage.get(PAIRING_COMPLETE_KEY) === true;
    const saved = storage.get(STORAGE_KEY);
    if (Array.isArray(saved)) {
        savedDevices.value = saved.filter((item) =>
            item && typeof item.address === "string" && typeof item.lastConnectedAt === "string",
        ).map((item) => ({
            address: item.address,
            name: typeof item.name === "string" ? item.name : "",
            lastConnectedAt: item.lastConnectedAt,
        }));
    }
    if (pairingComplete.value) {
        await Promise.allSettled([
            discover(),
            ...savedDevices.value.map((device) => connectDevice(device.address, device.name, true)),
        ]);
    } else await startQrPairing();
});

onBeforeUnmount(stopQrSession);
</script>

<template>
    <section class="wireless-card">
        <div class="wireless-heading">
            <div>
                <h2>{{ t('无线连接') }}</h2>
                <p>{{ t(pairingComplete
                    ? '发现、配对或手动连接同一局域网内的 Android 设备'
                    : '首次使用请先通过二维码或 6 位 PIN 完成无线配对') }}</p>
            </div>
            <div v-if="pairingComplete" class="wireless-heading-actions">
                <button class="btn btn-small btn-primary" type="button" :disabled="pairingBusy || qrPairingBusy"
                    :aria-expanded="showAdditionalPairing" aria-controls="wireless-pairing-panel"
                    @click="toggleAdditionalPairing">
                    {{ t(showAdditionalPairing ? '取消添加' : '添加无线设备') }}
                </button>
                <button class="btn btn-small" type="button" :disabled="discoveryBusy" @click="discover">
                    {{ t(discoveryBusy ? '发现中...' : '刷新发现') }}
                </button>
            </div>
        </div>

        <div v-if="!pairingComplete || showAdditionalPairing" id="wireless-pairing-panel" class="first-pairing">
            <div class="pairing-guide">
                <strong>{{ t(pairingComplete ? '添加另一台无线设备' : '请先完成无线配对') }}</strong>
                <span>{{ t(pairingComplete
                    ? '在另一台手机上扫码或输入 PIN 配对；已连接的设备可继续投屏，配对成功后可继续添加。'
                    : '配对成功后会自动查找并连接设备，之后可继续添加其他手机。') }}</span>
            </div>
            <div class="pairing-tabs" role="tablist" :aria-label="t('选择配对方式')">
                <button type="button" role="tab" :aria-selected="pairingMode === 'qr'"
                    :class="{ active: pairingMode === 'qr' }" @click="switchPairingMode('qr')">
                    {{ t('二维码配对') }}
                </button>
                <button type="button" role="tab" :aria-selected="pairingMode === 'pin'"
                    :class="{ active: pairingMode === 'pin' }" @click="switchPairingMode('pin')">
                    {{ t('PIN 配对') }}
                </button>
            </div>

            <div v-if="pairingMode === 'qr'" class="qr-pairing-panel">
                <p>{{ t('在手机“无线调试”中选择“使用二维码配对设备”，然后扫描下方二维码。') }}</p>
                <div class="qr-frame">
                    <img v-if="qrDataUrl" :src="qrDataUrl" :alt="t('ADB 无线配对二维码')" />
                    <span v-else>{{ t('正在生成二维码...') }}</span>
                </div>
                <p v-if="qrPairingBusy" class="qr-status">{{ t('已发现设备，正在完成配对...') }}</p>
                <p v-else-if="qrActive" class="qr-status">
                    {{ t('等待手机扫描') }} · {{ qrSecondsLeft }}s
                </p>
                <button class="btn btn-small" type="button" :disabled="qrPairingBusy" @click="startQrPairing">
                    {{ t(qrActive ? '重新生成二维码' : '生成新二维码') }}
                </button>
            </div>

            <form v-else class="wireless-form pairing-form" @submit.prevent="pairDevice">
                <label for="pairing-address">{{ t('无线配对') }}</label>
                <input id="pairing-address" v-model.trim="pairingAddress" class="text-input" type="text"
                    autocomplete="off" :placeholder="t('配对地址，例如 192.168.1.8:37000')" />
                <input v-model.trim="pairingCode" class="text-input pairing-code" type="text" inputmode="numeric"
                    autocomplete="one-time-code" maxlength="6" :placeholder="t('6 位配对码')" />
                <button class="btn btn-small" type="submit" :disabled="pairingBusy || !pairingAddress || !pairingCode">
                    {{ t(pairingBusy ? '配对中...' : '配对') }}
                </button>
            </form>
        </div>

        <template v-if="pairingComplete">
            <div v-if="connectServices.length || pairingServices.length" class="discovery-list">
                <div v-for="service in connectServices" :key="`connect:${service.address}`" class="wireless-device">
                    <div class="device-copy">
                        <strong>{{ service.name }}</strong>
                        <span>{{ service.address }}</span>
                    </div>
                    <button class="btn btn-small" type="button" :disabled="busyAddresses.has(service.address)"
                        @click="connectDevice(service.address, service.name)">
                        {{ t(busyAddresses.has(service.address) ? '连接中' : '连接') }}
                    </button>
                </div>
                <div v-for="service in pairingServices" :key="`pair:${service.address}`" class="wireless-device">
                    <div class="device-copy">
                        <strong>{{ service.name }}</strong>
                        <span>{{ service.address }} · {{ t('需要配对') }}</span>
                    </div>
                    <button class="btn btn-small" type="button" @click="beginPinPairing(service)">
                        {{ t('填写配对') }}
                    </button>
                </div>
            </div>
            <p v-else-if="!discoveryBusy" class="hint">{{ t('未发现无线调试服务，可使用下方手动连接') }}</p>

            <form class="wireless-form" @submit.prevent="connectDevice(connectAddress)">
                <label for="wireless-address">{{ t('手动连接') }}</label>
                <input id="wireless-address" v-model.trim="connectAddress" class="text-input" type="text"
                    autocomplete="off" placeholder="192.168.1.8:5555" />
                <button class="btn btn-small" type="submit" :disabled="!connectAddress || busyAddresses.has(connectAddress)">
                    {{ t(busyAddresses.has(connectAddress) ? '连接中' : '连接') }}
                </button>
            </form>

            <div v-if="savedDevices.length" class="saved-devices">
                <h3>{{ t('已保存设备') }}</h3>
                <div v-for="device in savedDevices" :key="device.address" class="wireless-device">
                    <div class="device-copy">
                        <strong>{{ device.name || device.address }}</strong>
                        <span>{{ device.address }}<template v-if="connectionStates.get(device.address)"> · {{ t(connectionStates.get(device.address) || '') }}</template></span>
                        <span>{{ t('上次连接') }}：{{ formatLastConnected(device.lastConnectedAt) }}</span>
                    </div>
                    <div class="device-actions">
                        <button class="btn btn-small" type="button" :disabled="busyAddresses.has(device.address)"
                            @click="connectDevice(device.address, device.name)">{{ t('重连') }}</button>
                        <button class="btn btn-small" type="button" :disabled="busyAddresses.has(device.address)"
                            @click="disconnectDevice(device)">{{ t('断开') }}</button>
                        <button class="btn btn-small" type="button" :disabled="busyAddresses.has(device.address)"
                            @click="removeSavedDevice(device.address)">{{ t('删除记录') }}</button>
                    </div>
                </div>
            </div>

        </template>

        <p v-if="noticeText" class="success-text">{{ noticeText }}</p>
        <p v-if="errorText" class="error-text">{{ localizeError(errorText) }}</p>
    </section>
</template>

<style scoped>
.wireless-card {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 14px 16px;
    border: 1px solid var(--border-default);
    border-radius: var(--radius-control);
    background: var(--surface-card);
}

.wireless-heading,
.wireless-device {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
}

.wireless-heading h2,
.saved-devices h3 {
    margin: 0;
    color: var(--text-primary);
    font-size: 14px;
}

.wireless-heading p,
.wireless-card > p {
    margin: 3px 0 0;
}

.wireless-heading p {
    color: var(--text-tertiary);
    font-size: 12px;
}

.wireless-heading {
    flex-wrap: wrap;
}

.wireless-heading-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
}

.first-pairing,
.pairing-guide {
    display: flex;
    flex-direction: column;
    gap: 10px;
}

.first-pairing {
    padding: 12px;
    border: 1px solid color-mix(in srgb, var(--color-primary) 32%, var(--border-default));
    border-radius: 9px;
    background: var(--color-primary-soft);
}

.pairing-guide strong {
    color: var(--text-primary);
    font-size: 13px;
}

.pairing-guide span {
    color: var(--text-secondary);
    font-size: 12px;
    line-height: 1.55;
}

.pairing-tabs {
    display: inline-flex;
    align-self: flex-start;
    padding: 3px;
    border-radius: 8px;
    background: var(--surface-muted);
}

.pairing-tabs button {
    padding: 7px 12px;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: var(--text-tertiary);
    font-size: 12px;
    cursor: pointer;
}

.pairing-tabs button.active {
    background: var(--surface-card);
    color: var(--color-primary);
    box-shadow: 0 1px 4px rgba(0, 0, 0, .12);
    font-weight: 600;
}

.qr-pairing-panel {
    display: flex;
    align-items: center;
    flex-direction: column;
    gap: 10px;
    padding: 4px 0;
}

.qr-pairing-panel > p {
    margin: 0;
    color: var(--text-secondary);
    font-size: 12px;
    line-height: 1.55;
    text-align: center;
}

.qr-frame {
    width: 224px;
    height: 224px;
    padding: 8px;
    border: 1px solid var(--border-default);
    border-radius: 10px;
    display: flex;
    align-items: center;
    justify-content: center;
    background: #fff;
}

.qr-frame img {
    display: block;
    width: 100%;
    height: 100%;
}

.qr-frame span {
    color: #66717c;
    font-size: 12px;
}

.qr-pairing-panel .qr-status {
    color: var(--color-primary);
    font-weight: 600;
}

.discovery-list,
.saved-devices {
    display: flex;
    flex-direction: column;
    gap: 8px;
}

.wireless-device {
    padding: 9px 10px;
    border-radius: 8px;
    background: var(--surface-muted);
}

.device-copy {
    display: flex;
    min-width: 0;
    flex-direction: column;
    gap: 2px;
}

.device-copy strong,
.device-copy span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.device-copy strong {
    color: var(--text-primary);
    font-size: 12px;
}

.device-copy span {
    color: var(--text-tertiary);
    font-size: 11px;
}

.wireless-form {
    display: grid;
    grid-template-columns: 86px minmax(0, 1fr) auto;
    align-items: center;
    gap: 10px;
}

.pairing-form {
    grid-template-columns: 86px minmax(0, 1fr) 120px auto;
}

.wireless-form label {
    color: var(--text-secondary);
    font-size: 12px;
    font-weight: 600;
}

.pairing-code {
    width: 120px;
}

.saved-devices {
    padding-top: 2px;
}

.device-actions {
    display: flex;
    flex: 0 0 auto;
    gap: 6px;
}

.success-text {
    color: #23824f;
    font-size: 12px;
}

@media (max-width: 700px) {
    .wireless-form,
    .pairing-form {
        grid-template-columns: 1fr;
    }

    .pairing-code {
        width: 100%;
    }

    .wireless-device {
        align-items: stretch;
        flex-direction: column;
    }

    .device-actions {
        flex-wrap: wrap;
    }
}
</style>
