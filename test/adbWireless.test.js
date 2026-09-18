import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const {
    interpretAdbWirelessResult,
    normalizeAdbAddress,
    parseAdbMdnsServices,
    validatePairingCode,
    validateQrPairingCredentials,
} = require("../src/preload/adbWireless.cjs");

test("normalizeAdbAddress validates IPv4, host names, and IPv6", () => {
    assert.deepEqual(normalizeAdbAddress(" 192.168.1.8:37099 "), {
        ok: true, address: "192.168.1.8:37099", host: "192.168.1.8", port: 37099,
    });
    assert.equal(normalizeAdbAddress("Phone.local:5555").address, "phone.local:5555");
    assert.equal(normalizeAdbAddress("[fe80::1234]:40001").address, "[fe80::1234]:40001");
    assert.equal(normalizeAdbAddress("fe80::1234:40001").ok, false);
    assert.equal(normalizeAdbAddress("192.168.1.8:70000").ok, false);
    assert.equal(normalizeAdbAddress("bad host:5555").ok, false);
});

test("validatePairingCode accepts exactly six digits", () => {
    assert.deepEqual(validatePairingCode(" 123456 "), { ok: true, pairingCode: "123456" });
    assert.equal(validatePairingCode("12345").ok, false);
    assert.equal(validatePairingCode("12345a").ok, false);
});

test("validateQrPairingCredentials accepts only generated credential shapes", () => {
    assert.deepEqual(
        validateQrPairingCredentials("studio-Ab3dE5gH7j", "Ab3dE5gH7jKl9Mn2Pq4R"),
        {
            ok: true,
            serviceName: "studio-Ab3dE5gH7j",
            password: "Ab3dE5gH7jKl9Mn2Pq4R",
        },
    );
    assert.equal(validateQrPairingCredentials("adb-Ab3dE5gH7j", "Ab3dE5gH7jKl9Mn2Pq4R").ok, false);
    assert.equal(validateQrPairingCredentials("studio-Ab3dE5gH7j", "short").ok, false);
});

test("parseAdbMdnsServices classifies, normalizes, and deduplicates services", () => {
    const parsed = parseAdbMdnsServices(`
List of discovered mdns services
adb-ABC-xy._adb-tls-connect._tcp. _adb-tls-connect._tcp. 192.168.1.8:37123
adb-ABC-xy._adb-tls-connect._tcp. _adb-tls-connect._tcp 192.168.1.8:37123
adb-ABC-pair._adb-tls-pairing._tcp. _adb-tls-pairing._tcp. [fe80::1234]:38888
unrecognized output
`);
    assert.equal(parsed.services.length, 2);
    assert.deepEqual(parsed.services.map((service) => service.type), ["connect", "pairing"]);
    assert.equal(parsed.services[1].address, "[fe80::1234]:38888");
    assert.deepEqual(parsed.warnings, ["unrecognized output"]);
});

test("interpretAdbWirelessResult handles adb success text and logical failures", () => {
    assert.equal(interpretAdbWirelessResult("connect", {
        code: 0, stdout: "connected to 192.168.1.8:5555", stderr: "",
    }).code, 0);
    assert.equal(interpretAdbWirelessResult("connect", {
        code: 0, stdout: "failed to connect to 192.168.1.8:5555", stderr: "",
    }).code, 1);
    assert.equal(interpretAdbWirelessResult("pair", {
        code: 0, stdout: "Successfully paired to 192.168.1.8:37000 [guid=x]", stderr: "",
    }).code, 0);
    assert.equal(interpretAdbWirelessResult("disconnect", {
        code: 0, stdout: "disconnected 192.168.1.8:5555", stderr: "",
    }).code, 0);
});
