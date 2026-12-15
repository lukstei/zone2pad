import { describe, expect, it } from "vitest";
import { parseFtmsFeatures, parseSupportedSpeedRange } from "./ftms";

const viewOf = (...bytes: number[]) =>
	new DataView(Uint8Array.from(bytes).buffer);

describe("FTMS decoders", () => {
	it("detects incline support from machine or target feature bits", () => {
		expect(
			parseFtmsFeatures(viewOf(0x08, 0, 0, 0, 0, 0, 0, 0)).inclineSupported,
		).toBe(true);
		expect(
			parseFtmsFeatures(viewOf(0, 0, 0, 0, 0x02, 0, 0, 0)).inclineSupported,
		).toBe(true);
		expect(
			parseFtmsFeatures(viewOf(0x01, 0, 0, 0, 0x01, 0, 0, 0)).inclineSupported,
		).toBe(false);
		expect(() => parseFtmsFeatures(viewOf(0, 0))).toThrow(
			"expected >= 8 bytes",
		);
	});

	it("parses supported speed range", () => {
		expect(
			parseSupportedSpeedRange(viewOf(0x50, 0x00, 0x8a, 0x02, 0x0a, 0x00)),
		).toEqual({
			minKmh: 0.8,
			maxKmh: 6.5,
			stepKmh: 0.1,
		});
	});
});
