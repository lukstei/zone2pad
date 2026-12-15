import { describe, expect, it } from "vitest";
import { urevo } from "./urevo";

const viewOf = (...bytes: number[]) =>
	new DataView(Uint8Array.from(bytes).buffer);

describe("UREVO command frames", () => {
	it("matches the frames measured on the pad", () => {
		expect([...urevo.start().frame]).toEqual([
			0x02, 0x53, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x0e,
			0x03,
		]);
		expect([...urevo.resume()]).toEqual([0x02, 0x53, 0x09, 0x06, 0x03]);
		expect([...urevo.stop().frame]).toEqual([0x02, 0x53, 0x03, 0x0c, 0x03]);
		expect([...urevo.pause().frame]).toEqual([0x02, 0x53, 0x0a, 0x07, 0x03]);
		expect([...urevo.setSpeedIncline(1.2, 0).frame]).toEqual([
			0x02, 0x53, 0x02, 0x0c, 0x00, 0x3b, 0x03,
		]);
		expect([...urevo.setSpeedIncline(1, 5).frame]).toEqual([
			0x02, 0x53, 0x02, 0x0a, 0x32, 0xcb, 0x03,
		]);
	});

	it("rejects payload bytes that do not fit a byte", () => {
		expect(() => urevo.setSpeedIncline(26, 0)).toThrow("payload byte");
	});
});

describe("UREVO notifications", () => {
	it("parses 19-byte active and 6-byte idle status frames and ignores others", () => {
		const active = new Uint8Array(19);
		active.set([0x02, 0x51, 0x03, 0x0a, 0x32], 0);
		expect(urevo.parseNotification(new DataView(active.buffer))).toEqual({
			kind: "status",
			status: "running",
			rawStatus: 0x03,
			speedKmh: 1,
			inclinePct: 5,
		});
		expect(
			urevo.parseNotification(viewOf(0x02, 0x51, 0x01, 0x00, 0x0b, 0x03)),
		).toEqual({
			kind: "status",
			status: "stopped",
			rawStatus: 0x01,
			speedKmh: undefined,
			inclinePct: undefined,
		});
		expect(urevo.parseNotification(viewOf(0x02, 0x51, 0x03))).toBeUndefined();
	});

	it("reads command acks and the handshake reply", () => {
		expect(
			urevo.parseNotification(viewOf(0x02, 0x53, 0x01, 0x03, 0x0d, 0x03)),
		).toEqual({ kind: "ack", op: 1 });
		expect(urevo.parseNotification(viewOf(0x02, 0x50, 0x03))).toEqual({
			kind: "handshake-ack",
		});
	});
});
