import { computed, ref } from "vue";

export function isWirelessDevice(device) {
    const id = String(device?.id || "");
    return /:\d+$/.test(id) || /\._adb-tls-connect\._tcp\.?$/i.test(id);
}

export function useMirrorDevices(props) {
    const devices = ref([]);
    const selectedDevice = ref(props.initialDevice || "");
    const wirelessExpanded = ref(false);
    let deviceSearchInitialized = false;
    let hadWiredDevices = false;

    const wiredDevices = computed(() => devices.value.filter((device) => !isWirelessDevice(device)));
    const wirelessDevices = computed(() => devices.value.filter(isWirelessDevice));
    const orderedDevices = computed(() => [...wiredDevices.value, ...wirelessDevices.value]);

    const updateDevices = (connectedDevices = []) => {
        devices.value = connectedDevices;
        const selected = devices.value.find((device) => device.id === selectedDevice.value);

        // Prefer USB in the entry window; keep an existing standalone window on its selected transport.
        if (wiredDevices.value.length && (!selected || (!props.standalone && isWirelessDevice(selected)))) {
            selectedDevice.value = wiredDevices.value[0].id;
        } else if (!selected) {
            selectedDevice.value = devices.value.length === 1 ? devices.value[0].id : "";
        }

        // Choose the initial state from USB availability, then preserve the user's choice on refresh.
        // Keep pairing accessible while adding wireless devices, even when USB is connected.
        const hasWiredDevices = wiredDevices.value.length > 0;
        if (!deviceSearchInitialized || hadWiredDevices !== hasWiredDevices) {
            wirelessExpanded.value = !hasWiredDevices;
        }
        hadWiredDevices = hasWiredDevices;
        deviceSearchInitialized = true;
    };

    return { devices, selectedDevice, wiredDevices, wirelessDevices, orderedDevices, wirelessExpanded, updateDevices };
}
