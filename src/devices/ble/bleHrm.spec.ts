import { describe, expect, it, vi } from "vitest";
import { BleHrm } from "./bleHrm";
import {
	HEART_RATE_MEASUREMENT_UUID,
	HEART_RATE_SERVICE_UUID,
} from "./heartRate";
import type {
	BleCharacteristic,
	BleConnection,
	BleTransport,
} from "./webBluetooth";

const viewOf = (...bytes: number[]) =>
	new DataView(Uint8Array.from(bytes).buffer);

function createFakeHrGatt() {
	let onNotify: ((view: DataView) => void) | undefined;
	let disconnectCb: (() => void) | undefined;
	let disconnected = false;
	let notificationsStopped = false;

	const char: BleCharacteristic = {
		readValue: async () => {
			throw new Error("unexpected read on 2A37");
		},
		writeValueWithResponse: async () => {
			throw new Error("unexpected write on 2A37");
		},
		startNotifications: async (onValue) => {
			onNotify = onValue;
			return async () => {
				notificationsStopped = true;
				onNotify = undefined;
			};
		},
	};

	const conn: BleConnection = {
		getCharacteristic: async (serviceUuid, charUuid) => {
			if (
				serviceUuid !== HEART_RATE_SERVICE_UUID ||
				charUuid !== HEART_RATE_MEASUREMENT_UUID
			) {
				throw new Error(`unexpected characteristic ${serviceUuid}:${charUuid}`);
			}
			return char;
		},
		getOptionalCharacteristic: async () => undefined,
		onDisconnect: (cb) => {
			disconnectCb = cb;
			return () => {
				if (disconnectCb === cb) disconnectCb = undefined;
			};
		},
		disconnect: () => {
			disconnected = true;
		},
	};

	const transport: BleTransport = async () => conn;

	return {
		transport,
		emitHr8: (bpm: number, flags = 0x00) => {
			onNotify?.(viewOf(flags, bpm));
		},
		emitHr16: (bpm: number, flags = 0x01) => {
			onNotify?.(viewOf(flags, bpm & 0xff, (bpm >> 8) & 0xff));
		},
		triggerUnexpectedDisconnect: () => {
			disconnected = true;
			disconnectCb?.();
		},
		isDisconnected: () => disconnected,
		isNotificationsStopped: () => notificationsStopped,
	};
}

describe("BleHrm", () => {
	it("starts disconnected and streams 8-bit and 16-bit heart-rate readings", async () => {
		const gatt = createFakeHrGatt();
		const hrm = new BleHrm(gatt.transport);
		const seen: Array<typeof hrm.state> = [];
		const unsub = hrm.subscribe((s) => seen.push(s));

		expect(hrm.state).toEqual({
			connection: { status: "disconnected" },
			reading: { status: "lost" },
		});

		await hrm.connect();
		expect(hrm.state).toEqual({
			connection: { status: "connected" },
			reading: { status: "lost" },
		});

		gatt.emitHr8(126);
		expect(hrm.state).toEqual({
			connection: { status: "connected" },
			reading: { status: "ok", hr: 126 },
		});

		// duplicate HR does not emit redundant state updates
		gatt.emitHr8(126);
		gatt.emitHr16(260);
		expect(hrm.state).toEqual({
			connection: { status: "connected" },
			reading: { status: "ok", hr: 260 },
		});
		expect(seen).toHaveLength(3);

		unsub();
		await hrm.disconnect();
		expect(gatt.isNotificationsStopped()).toBe(true);
		expect(gatt.isDisconnected()).toBe(true);
		expect(hrm.state).toEqual({
			connection: { status: "disconnected" },
			reading: { status: "lost" },
		});
	});

	it("marks reading lost on sensor-contact loss and recovers on valid measurement", async () => {
		const gatt = createFakeHrGatt();
		const hrm = new BleHrm(gatt.transport);
		await hrm.connect();

		gatt.emitHr8(132, 0x06); // contact supported & detected
		expect(hrm.state.reading).toEqual({ status: "ok", hr: 132 });

		gatt.emitHr8(132, 0x04); // contact supported & lost
		expect(hrm.state.reading).toEqual({ status: "lost" });

		gatt.emitHr8(135, 0x06);
		expect(hrm.state.reading).toEqual({ status: "ok", hr: 135 });
	});

	it("marks reading lost when notifications go stale and recovers when they resume", async () => {
		vi.useFakeTimers();
		try {
			const gatt = createFakeHrGatt();
			const hrm = new BleHrm(gatt.transport, 5000);
			await hrm.connect();

			gatt.emitHr8(118);
			await vi.advanceTimersByTimeAsync(4000);
			expect(hrm.state.reading).toEqual({ status: "ok", hr: 118 });

			// refreshed by another packet before 5 s elapses
			gatt.emitHr8(120);
			await vi.advanceTimersByTimeAsync(4000);
			expect(hrm.state.reading).toEqual({ status: "ok", hr: 120 });

			// 5 s with no packet -> stale reading becomes lost
			await vi.advanceTimersByTimeAsync(1100);
			expect(hrm.state).toEqual({
				connection: { status: "connected" },
				reading: { status: "lost" },
			});

			// resumes cleanly when packets arrive again
			gatt.emitHr8(124);
			expect(hrm.state.reading).toEqual({ status: "ok", hr: 124 });
		} finally {
			vi.useRealTimers();
		}
	});

	it("cleans up state and stale timer on unexpected GATT disconnect", async () => {
		vi.useFakeTimers();
		try {
			const gatt = createFakeHrGatt();
			const hrm = new BleHrm(gatt.transport, 5000);
			await hrm.connect();
			gatt.emitHr8(125);
			expect(hrm.state.reading).toEqual({ status: "ok", hr: 125 });

			gatt.triggerUnexpectedDisconnect();
			expect(hrm.state).toEqual({
				connection: { status: "disconnected" },
				reading: { status: "lost" },
			});
			await vi.advanceTimersByTimeAsync(6000);
			expect(hrm.state).toEqual({
				connection: { status: "disconnected" },
				reading: { status: "lost" },
			});
		} finally {
			vi.useRealTimers();
		}
	});

	it("shares in-flight connect() and aborts if disconnect() runs during transport", async () => {
		const gatt = createFakeHrGatt();
		let resolveTransport!: (conn: Awaited<ReturnType<BleTransport>>) => void;
		let transportCalls = 0;
		const pendingTransport: BleTransport = () => {
			transportCalls++;
			return new Promise((resolve) => {
				resolveTransport = resolve;
			});
		};
		const hrm = new BleHrm(pendingTransport);
		const p1 = hrm.connect();
		const p2 = hrm.connect();
		expect(transportCalls).toBe(1);

		const disc = hrm.disconnect();
		resolveTransport(await gatt.transport("pick"));
		await expect(p1).rejects.toThrow("aborted");
		await expect(p2).rejects.toThrow("aborted");
		await disc;
		expect(gatt.isDisconnected()).toBe(true);
		expect(hrm.state).toEqual({
			connection: { status: "disconnected" },
			reading: { status: "lost" },
		});
	});

	it("records raw packet log with stale timeouts and disconnects, bounded to 500 entries", async () => {
		vi.useFakeTimers();
		try {
			const gatt = createFakeHrGatt();
			const hrm = new BleHrm(gatt.transport, 5000);
			await hrm.connect();
			for (let i = 0; i < 505; i++) gatt.emitHr8(120 + (i % 10));
			await vi.advanceTimersByTimeAsync(5100);
			await hrm.disconnect();
			expect(hrm.log).toHaveLength(500);
			expect(hrm.log.at(-2)?.text).toBe("stale timeout (5000ms)");
			expect(hrm.log.at(-1)?.text).toBe("disconnected");
		} finally {
			vi.useRealTimers();
		}
	});
});
