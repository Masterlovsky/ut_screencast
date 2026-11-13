import test from "node:test";
import assert from "node:assert/strict";
import { isWirelessDevice, useMirrorDevices } from "../src/composables/useMirrorDevices.js";

const usbA = { id: "USB-A", displayName: "Phone A" };
const usbB = { id: "USB-B", displayName: "Phone B" };
const wifiA = { id: "192.168.1.8:37099", displayName: "Phone A" };
const wifiB = { id: "adb-ABC-xyz._adb-tls-connect._tcp", displayName: "Phone B" };

test("recognizes wireless adb addresses and mDNS names", () => {
    for (const id of [wifiA.id, wifiB.id, `${wifiB.id}.`, "[fe80::1234]:40001", "phone.local:5555"]) {
        assert.equal(isWirelessDevice({ id }), true, id);
    }
    assert.equal(isWirelessDevice(usbA), false);
    assert.equal(isWirelessDevice({ id: "emulator-5554" }), false);
});

test("mixed discovery lists wired devices first and selects USB even with multiple devices", () => {
    const state = useMirrorDevices({});
    state.updateDevices([wifiA, usbB, wifiB, usbA]);
    assert.deepEqual(state.orderedDevices.value.map((device) => device.id), [usbB.id, usbA.id, wifiA.id, wifiB.id]);
    assert.equal(state.selectedDevice.value, usbB.id);
    assert.equal(state.wirelessExpanded.value, false);
});

test("refresh keeps a selected wired device instead of switching to the first USB device", () => {
    const state = useMirrorDevices({ initialDevice: usbA.id });
    state.updateDevices([usbB, wifiA, usbA]);
    assert.equal(state.selectedDevice.value, usbA.id);
});

test("USB arrival replaces a wireless entry-window selection and collapses pairing", () => {
    const state = useMirrorDevices({});
    state.updateDevices([wifiA]);
    assert.equal(state.selectedDevice.value, wifiA.id);
    assert.equal(state.wirelessExpanded.value, true);
    state.updateDevices([wifiA, usbA]);
    assert.equal(state.selectedDevice.value, usbA.id);
    assert.equal(state.wirelessExpanded.value, false);

    // A user can still explicitly select an already-connected wireless transport.
    state.selectedDevice.value = wifiA.id;
    state.wirelessExpanded.value = true;
    assert.equal(state.selectedDevice.value, wifiA.id);
    assert.equal(state.wirelessExpanded.value, true);
});

test("a standalone wireless mirror stays on its requested transport when USB is available", () => {
    const state = useMirrorDevices({ initialDevice: wifiA.id, standalone: true });
    state.updateDevices([usbA, wifiA]);
    assert.equal(state.selectedDevice.value, wifiA.id);
});

test("adding wireless devices with USB connected preserves the expanded pairing panel on refresh", () => {
    const state = useMirrorDevices({});
    state.updateDevices([usbA]);
    state.wirelessExpanded.value = true;
    state.updateDevices([usbA, wifiA]);
    assert.equal(state.wirelessExpanded.value, true);
    state.updateDevices([usbA, wifiA, wifiB]);
    assert.equal(state.wirelessExpanded.value, true);

    state.wirelessExpanded.value = false;
    state.updateDevices([usbA, wifiA, wifiB]);
    assert.equal(state.wirelessExpanded.value, false);
});

test("wireless fallback opens without USB and respects manual collapse until USB is removed", () => {
    const state = useMirrorDevices({});
    assert.equal(state.wirelessExpanded.value, false); // Wait for device discovery before starting wireless work.
    state.updateDevices([]);
    assert.equal(state.wirelessExpanded.value, true);
    state.wirelessExpanded.value = false;
    state.updateDevices([wifiA, wifiB]);
    assert.equal(state.wirelessExpanded.value, false);
    assert.equal(state.selectedDevice.value, ""); // Multiple wireless devices require a choice.
    state.updateDevices([usbA, wifiA]);
    assert.equal(state.wirelessExpanded.value, false);
    state.updateDevices([wifiA]);
    assert.equal(state.wirelessExpanded.value, true);
    assert.equal(state.selectedDevice.value, wifiA.id);
});

test("refresh removes stale selections and chooses a remaining wired device", () => {
    const state = useMirrorDevices({ initialDevice: usbA.id });
    state.updateDevices([usbA, usbB, wifiA]);
    state.updateDevices([wifiA, usbB]);
    assert.equal(state.selectedDevice.value, usbB.id);
    state.updateDevices([]);
    assert.equal(state.selectedDevice.value, "");
});
