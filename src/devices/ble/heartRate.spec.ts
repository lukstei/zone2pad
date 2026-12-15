import { describe, expect, it } from "vitest";
import { formatHeartRatePacket, parseHeartRateMeasurement } from "./heartRate";

const viewOf = (...bytes: number[]) =>
	new DataView(Uint8Array.from(bytes).buffer);

describe("parseHeartRateMeasurement", () => {
	it("decodes 8-bit BPM when format bit is 0", () => {
		expect(parseHeartRateMeasurement(viewOf(0x00, 128))).toEqual({
			status: "ok",
			hr: 128,
		});
	});

	it("decodes 16-bit little-endian BPM when format bit is 1", () => {
		// 0x012C = 300 bpm (little-endian: 0x2c, 0x01)
		expect(parseHeartRateMeasurement(viewOf(0x01, 0x2c, 0x01))).toEqual({
			status: "ok",
			hr: 300,
		});
	});

	it("maps explicit sensor-contact-lost to lost while ignoring unsupported contact bits", () => {
		// bits 2..1 = 10 (0x04): supported, no contact
		expect(parseHeartRateMeasurement(viewOf(0x04, 72))).toEqual({
			status: "lost",
		});
		// bits 2..1 = 11 (0x06): supported, contact detected
		expect(parseHeartRateMeasurement(viewOf(0x06, 134))).toEqual({
			status: "ok",
			hr: 134,
		});
		// bits 2..1 = 01 (0x02): contact not supported -> treat as normal reading
		expect(parseHeartRateMeasurement(viewOf(0x02, 118))).toEqual({
			status: "ok",
			hr: 118,
		});
	});

	it("maps 0 bpm to lost", () => {
		expect(parseHeartRateMeasurement(viewOf(0x00, 0))).toEqual({
			status: "lost",
		});
		expect(parseHeartRateMeasurement(viewOf(0x01, 0, 0))).toEqual({
			status: "lost",
		});
	});

	it("ignores trailing energy-expended and RR-interval bytes", () => {
		// 8-bit HR + Energy Expended (0x08) + RR-Interval (0x10)
		expect(
			parseHeartRateMeasurement(viewOf(0x18, 142, 0x10, 0x00, 0x20, 0x03)),
		).toEqual({
			status: "ok",
			hr: 142,
		});
	});

	it("returns undefined for truncated packets", () => {
		expect(parseHeartRateMeasurement(viewOf())).toBeUndefined();
		expect(parseHeartRateMeasurement(viewOf(0x00))).toBeUndefined();
		expect(parseHeartRateMeasurement(viewOf(0x01, 0x80))).toBeUndefined();
	});
});

describe("formatHeartRatePacket", () => {
	it("formats HR, flags, contact bit, RR intervals in ms, and raw hex", () => {
		// 0x1e = 16-bit off, contact supported+detected (0x06), energy (0x08), RR (0x10)
		// RR = 0x0200 = 512 / 1024 s = 500 ms
		expect(
			formatHeartRatePacket(viewOf(0x1e, 131, 0x00, 0x00, 0x00, 0x02)),
		).toBe("hr=131 flags=0x1e contact=1 rr=500ms [1e 83 00 00 00 02]");
	});

	it("formats truncated and contact-lost packets", () => {
		expect(formatHeartRatePacket(viewOf(0x00))).toBe("truncated [00]");
		expect(formatHeartRatePacket(viewOf(0x04, 72))).toBe(
			"hr=lost flags=0x04 contact=0 [04 48]",
		);
	});
});
