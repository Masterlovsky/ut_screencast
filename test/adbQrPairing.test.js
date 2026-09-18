import assert from "node:assert/strict";
import test from "node:test";
import { createAdbQrPairingSession } from "../src/utils/adbQrPairing.js";

test("createAdbQrPairingSession builds the Android ADB Wi-Fi payload", () => {
    const values = ["Ab3dE5gH7j", "Kl9Mn2Pq4Rs6Tu8Vw0Xy"];
    const session = createAdbQrPairingSession(() => values.shift());
    assert.deepEqual(session, {
        serviceName: "studio-Ab3dE5gH7j",
        password: "Kl9Mn2Pq4Rs6Tu8Vw0Xy",
        payload: "WIFI:T:ADB;S:studio-Ab3dE5gH7j;P:Kl9Mn2Pq4Rs6Tu8Vw0Xy;;",
    });
});
