import { describe, expect, it, vi } from "vitest";
import { WalkingPadController } from "../../controller/WalkingPadController";
import { BleWalkingPad } from "./bleWalkingPad";
import { FTMS_FEATURE_UUID, FTMS_SERVICE_UUID } from "./ftms";
import { urevo } from "./pads/urevo/urevo";
import type {
	BleCharacteristic,
	BleConnection,
	BleTransport,
} from "./webBluetooth";

const {
	serviceUuid: UREVO_SERVICE_UUID,
	notifyUuid: FFF1_NOTIFY_UUID,
	commandUuid: FFF2_WRITE_UUID,
} = urevo;

const DIS = "0000180a-0000-1000-8000-00805f9b34fb";

const bytesOf = (buf: BufferSource): number[] => {
	if (buf instanceof ArrayBuffer) return [...new Uint8Array(buf)];
	return [...new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)];
};

const deviceInfo = (value: string): BleCharacteristic => ({
	readValue: async () => new DataView(new TextEncoder().encode(value).buffer),
	writeValueWithResponse: async () => {},
	startNotifications: async () => async () => {},
});

const viewOf = (...bytes: number[]) =>
	new DataView(Uint8Array.from(bytes).buffer);

function createFakeGatt(options?: {
	inclineSupported?: boolean;
	/** false models a pad that never acks the fff2 command frames */
	ackFff2?: boolean;
	/** false models a pad that sends no fff1 status frames */
	statusPings?: boolean;
}) {
	const writes: Array<{ uuid: string; bytes: number[] }> = [];
	const notifyHandlers = new Map<string, (view: DataView) => void>();
	let disconnectCb: (() => void) | undefined;
	let disconnected = false;

	const emit = (uuid: string, view: DataView) => {
		notifyHandlers.get(uuid)?.(view);
	};

	const makeChar = (uuid: string, readData?: DataView): BleCharacteristic => ({
		readValue: async () => {
			if (!readData) throw new Error(`unexpected read on ${uuid}`);
			return readData;
		},
		writeValueWithResponse: async (value) => {
			const bytes = bytesOf(value);
			writes.push({ uuid, bytes });
			// measured: the pad starts sending status pings right after the handshake
			if (
				uuid === FFF2_WRITE_UUID &&
				bytes[1] === 0x50 &&
				options?.statusPings !== false
			) {
				queueMicrotask(() =>
					emit(FFF1_NOTIFY_UUID, viewOf(0x02, 0x51, 0x00, 0x00, 0x0b, 0x03)),
				);
			}
			if (
				uuid === FFF2_WRITE_UUID &&
				bytes[1] === 0x53 &&
				// measured: resume (op 09) gets no ack
				bytes[2] !== 0x09 &&
				options?.ackFff2 !== false
			) {
				// measured: a URTM pad acks each fff2 command frame on fff1
				queueMicrotask(() =>
					emit(
						FFF1_NOTIFY_UUID,
						viewOf(0x02, 0x53, bytes[2] ?? 0, 0x03, 0x0d, 0x03),
					),
				);
			}
		},
		startNotifications: async (onValue) => {
			notifyHandlers.set(uuid, onValue);
			return async () => {
				notifyHandlers.delete(uuid);
			};
		},
	});

	const featureBytes = options?.inclineSupported
		? viewOf(0x08, 0, 0, 0, 0x02, 0, 0, 0)
		: viewOf(0x01, 0, 0, 0, 0x01, 0, 0, 0);

	const chars = new Map<string, BleCharacteristic>([
		[`${DIS}:00002a29-0000-1000-8000-00805f9b34fb`, deviceInfo("UREVO")],
		[`${DIS}:00002a24-0000-1000-8000-00805f9b34fb`, deviceInfo("URTM051")],
		[
			`${FTMS_SERVICE_UUID}:${FTMS_FEATURE_UUID}`,
			makeChar(FTMS_FEATURE_UUID, featureBytes),
		],
		[`${UREVO_SERVICE_UUID}:${FFF1_NOTIFY_UUID}`, makeChar(FFF1_NOTIFY_UUID)],
		[`${UREVO_SERVICE_UUID}:${FFF2_WRITE_UUID}`, makeChar(FFF2_WRITE_UUID)],
	]);

	const conn: BleConnection = {
		getCharacteristic: async (serviceUuid, charUuid) => {
			const c = chars.get(`${serviceUuid}:${charUuid}`);
			if (!c) throw new Error(`missing characteristic ${charUuid}`);
			return c;
		},
		getOptionalCharacteristic: async (serviceUuid, charUuid) =>
			chars.get(`${serviceUuid}:${charUuid}`),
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
		writes,
		emitFff1Status: (rawStatus: number, speedRaw = 0) => {
			const frame = new Uint8Array(19);
			frame.set([0x02, 0x51, rawStatus, speedRaw], 0);
			emit(FFF1_NOTIFY_UUID, new DataView(frame.buffer));
		},
		emitFff1IdlePing: () => {
			emit(FFF1_NOTIFY_UUID, viewOf(0x02, 0x51, 0x00, 0x00, 0x0b, 0x03));
		},
		triggerUnexpectedDisconnect: () => {
			disconnected = true;
			disconnectCb?.();
		},
		isDisconnected: () => disconnected,
	};
}

// 8 zero payload bytes: a start without a time limit
const START_FRAME = [0x02, 0x53, 0x01, 0, 0, 0, 0, 0, 0, 0, 0, 0x0e, 0x03];

describe("BleWalkingPad", () => {
	it("starts disconnected and connects with only the UREVO handshake writes", async () => {
		const gatt = createFakeGatt({ inclineSupported: false });
		const pad = new BleWalkingPad(gatt.transport, async () => {});

		expect(pad.state).toEqual({
			connection: { status: "disconnected" },
			belt: { status: "stopped" },
			incline: 0,
		});

		await pad.connect();

		expect(pad.state.connection).toEqual({ status: "connected" });
		expect(pad.inclineSupported).toBe(false);
		expect(gatt.writes).toEqual([
			{ uuid: FFF2_WRITE_UUID, bytes: [0x02, 0x51, 0x0b, 0x03] },
			{ uuid: FFF2_WRITE_UUID, bytes: [0x02, 0x50, 0x03, 0x09, 0x03] },
		]);
	});

	it("waits for FFF1 RUNNING after countdown on start() and reads speed from fff1", async () => {
		const gatt = createFakeGatt({ inclineSupported: true });
		const pad = new BleWalkingPad(gatt.transport, async () => {});
		await pad.connect();
		gatt.emitFff1IdlePing();
		gatt.writes.length = 0;

		let started = false;
		const startPromise = pad.start().then(() => {
			started = true;
		});
		await Promise.resolve();
		await Promise.resolve();
		gatt.emitFff1Status(0x02); // COUNTDOWN
		await Promise.resolve();
		expect(started).toBe(false);
		expect(pad.state.belt).toEqual({ status: "stopped" });

		gatt.emitFff1Status(0x03); // RUNNING
		await startPromise;
		expect(started).toBe(true);

		gatt.emitFff1Status(0x03, 34);
		expect(pad.state.belt).toEqual({ status: "running", speed: 3.4 });
		expect(gatt.writes).toEqual([
			{ uuid: FFF2_WRITE_UUID, bytes: START_FRAME },
		]);
	});

	it("holds start() until the pad is back in idle after a stop", async () => {
		const gatt = createFakeGatt();
		const pad = new BleWalkingPad(gatt.transport, async () => {});
		await pad.connect();
		gatt.emitFff1Status(0x01); // stopped: the pad ignores 07 here
		gatt.writes.length = 0;

		const startPromise = pad.start();
		for (let i = 0; i < 6; i++) await Promise.resolve();
		expect(gatt.writes).toEqual([]);

		gatt.emitFff1IdlePing();
		for (let i = 0; i < 30; i++) await Promise.resolve();
		expect(gatt.writes.map((w) => w.bytes)).toEqual([START_FRAME]);
		gatt.emitFff1Status(0x03, 10);
		await startPromise;
	});

	it("start() resumes a paused pad and settles on its status, without an ack", async () => {
		const gatt = createFakeGatt();
		const pad = new BleWalkingPad(gatt.transport, async () => {});
		await pad.connect();
		gatt.emitFff1Status(0x0a);
		gatt.writes.length = 0;

		const resumed = pad.start();
		for (let i = 0; i < 10; i++) await Promise.resolve();
		expect(gatt.writes).toEqual([
			{ uuid: FFF2_WRITE_UUID, bytes: [0x02, 0x53, 0x09, 0x06, 0x03] },
		]);
		gatt.emitFff1Status(0x02);
		gatt.emitFff1Status(0x03, 10);
		await resumed;
		expect(pad.state.belt).toEqual({ status: "running", speed: 1 });
	});

	it("rejects a resume the pad ignores", async () => {
		vi.useFakeTimers();
		try {
			const gatt = createFakeGatt();
			const pad = new BleWalkingPad(gatt.transport, async () => {});
			await pad.connect();
			gatt.emitFff1Status(0x0a);

			const caught = pad.start().catch((e: unknown) => e);
			await vi.advanceTimersByTimeAsync(6500);
			const err = await caught;
			if (!(err instanceof Error)) throw err;
			expect(err.message).toContain("did not reach status running");
		} finally {
			vi.useRealTimers();
		}
	});

	it("sends set-speed in 0.1 km/h steps down to 0.1 and settles on the fff1 ack", async () => {
		const gatt = createFakeGatt();
		const pad = new BleWalkingPad(gatt.transport, async () => {});
		await pad.connect();
		gatt.emitFff1Status(0x03, 10);
		await pad.setTargetSpeed(0.1);
		// 0.1 km/h at 0 % incline; chk = (0x53 + 0x02 + 0x01) ^ 0x5a
		expect(gatt.writes.at(-1)).toEqual({
			uuid: FFF2_WRITE_UUID,
			bytes: [0x02, 0x53, 0x02, 0x01, 0x00, 0x0c, 0x03],
		});
	});

	it("connect waits for the pad's first status frame and fails when none arrives", async () => {
		vi.useFakeTimers();
		try {
			const silent = createFakeGatt({ statusPings: false });
			const pad = new BleWalkingPad(silent.transport, async () => {});
			const caught = pad.connect().catch((e: unknown) => e);
			await vi.advanceTimersByTimeAsync(3500);
			const err = await caught;
			if (!(err instanceof Error)) throw err;
			expect(err.message).toContain("not reporting status");
			expect(pad.state.connection).toEqual({ status: "disconnected" });
		} finally {
			vi.useRealTimers();
		}
	});

	it("a silent reconnect that never finishes times out, so Connect is not stuck", async () => {
		vi.useFakeTimers();
		try {
			const gatt = createFakeGatt();
			let hang = true;
			const transport: BleTransport = (mode) =>
				hang && mode === "granted"
					? new Promise(() => {})
					: gatt.transport(mode);
			const pad = new BleWalkingPad(transport, async () => {});
			const silent = pad.connect("granted").catch((e: unknown) => e);
			await vi.advanceTimersByTimeAsync(16_000);
			const err = await silent;
			if (!(err instanceof Error)) throw err;
			expect(err.message).toContain("timed out");
			hang = false;
			await pad.connect("pick");
			expect(pad.state.connection).toEqual({ status: "connected" });
		} finally {
			vi.useRealTimers();
		}
	});

	it("refuses speed and incline commands unless the belt is running, and logs status changes", async () => {
		const gatt = createFakeGatt({ inclineSupported: true });
		const pad = new BleWalkingPad(gatt.transport, async () => {});
		await pad.connect();
		gatt.emitFff1Status(0x0a); // paused
		const writesBefore = gatt.writes.length;
		await expect(pad.setTargetSpeed(3)).rejects.toThrow("not running");
		await expect(pad.setTargetIncline(5)).rejects.toThrow("not running");
		expect(gatt.writes).toHaveLength(writesBefore);
		expect(
			pad.log.some((e) =>
				e.text.startsWith(
					"status 0x0a (paused) speed=0 incline=0 frame=[02 51 0a",
				),
			),
		).toBe(true);
	});

	it("skips an incline write that rounds to the incline the pad already has", async () => {
		const gatt = createFakeGatt({ inclineSupported: true });
		const pad = new BleWalkingPad(gatt.transport, async () => {});
		await pad.connect();
		gatt.emitFff1Status(0x03, 10);
		const writesBefore = gatt.writes.length;
		await pad.setTargetIncline(0.4);
		expect(gatt.writes).toHaveLength(writesBefore);
	});

	it("sends the current speed with a new incline and stops with the fff2 stop frame", async () => {
		const gatt = createFakeGatt({ inclineSupported: true });
		const pad = new BleWalkingPad(gatt.transport, async () => {});
		await pad.connect();
		gatt.emitFff1Status(0x03, 10);
		await pad.setTargetIncline(5);
		expect(gatt.writes.at(-1)?.bytes).toEqual([
			0x02, 0x53, 0x02, 0x0a, 0x32, 0xcb, 0x03,
		]);
		await pad.stop();
		expect(gatt.writes.at(-1)?.bytes).toEqual([0x02, 0x53, 0x03, 0x0c, 0x03]);
	});

	it("rejects a command the pad never acks and cleans up on unexpected disconnect", async () => {
		vi.useFakeTimers();
		try {
			const gatt = createFakeGatt({ ackFff2: false });
			const pad = new BleWalkingPad(gatt.transport, async () => {}, 200);
			await pad.connect();
			gatt.emitFff1Status(0x03, 10);

			const speedPromise = pad.setTargetSpeed(2.5);
			const caught = speedPromise.catch((e: unknown) => e);
			await vi.advanceTimersByTimeAsync(250);
			const err = await caught;
			if (!(err instanceof Error)) throw err;
			expect(err.message).toContain("timeout");

			gatt.triggerUnexpectedDisconnect();
			expect(pad.state.connection).toEqual({ status: "disconnected" });
			await expect(pad.start()).rejects.toThrow("disconnected");
		} finally {
			vi.useRealTimers();
		}
	});

	it("drives WalkingPadController ramp steps as fff2 frames", async () => {
		const gatt = createFakeGatt();
		const pad = new BleWalkingPad(gatt.transport, async () => {});
		await pad.connect();
		gatt.emitFff1Status(0x03, 10);

		const controller = new WalkingPadController(pad, { speed: 0, incline: 0 });
		controller.setTarget({ speed: 1.0, incline: 0 });
		await controller.tick(1); // first ramp step: 0.1 km/h, which this pad accepts

		expect(gatt.writes.at(-1)).toEqual({
			uuid: FFF2_WRITE_UUID,
			bytes: [0x02, 0x53, 0x02, 0x01, 0x00, 0x0c, 0x03],
		});
		await controller.stop();
		expect(pad.state.belt).toEqual({ status: "stopped" });
	});

	it("shares in-flight connect() and aborts if disconnect() runs during transport", async () => {
		const gatt = createFakeGatt();
		let resolveTransport!: (conn: Awaited<ReturnType<BleTransport>>) => void;
		let transportCalls = 0;
		const pendingTransport: BleTransport = () => {
			transportCalls++;
			return new Promise((resolve) => {
				resolveTransport = resolve;
			});
		};
		const pad = new BleWalkingPad(pendingTransport, async () => {});
		const p1 = pad.connect();
		const p2 = pad.connect();
		expect(transportCalls).toBe(1);
		const disc = pad.disconnect();
		resolveTransport(await gatt.transport("pick"));
		await expect(p1).rejects.toThrow("aborted");
		await expect(p2).rejects.toThrow("aborted");
		await disc;
		expect(gatt.isDisconnected()).toBe(true);
		expect(pad.state.connection).toEqual({ status: "disconnected" });
	});

	it("rejects pending start() countdown immediately when stop() is called", async () => {
		const gatt = createFakeGatt();
		const pad = new BleWalkingPad(gatt.transport, async () => {});
		await pad.connect();
		gatt.emitFff1IdlePing();
		const startPromise = pad.start();
		// let 0x07 finish so start() enters #waitForRunning() in countdown
		for (let i = 0; i < 6; i++) await Promise.resolve();
		gatt.emitFff1Status(0x02);
		const stopPromise = pad.stop();
		await expect(startPromise).rejects.toThrow(
			"stopped before entering running state",
		);
		await stopPromise;
		expect(pad.state.belt).toEqual({ status: "stopped" });
	});

	it("logs each connect phase before connected", async () => {
		const gatt = createFakeGatt();
		const transport: BleTransport = async (mode, onStage) => {
			onStage?.("picked");
			return gatt.transport(mode);
		};
		const pad = new BleWalkingPad(transport, async () => {});
		await pad.connect();

		const entries = pad.log.map((e) => e.text);
		const expected = [
			"connect start (pick)",
			"picked",
			"gatt connected (pick)",
			"gatt ready",
			"connected (pick)",
		];
		let cursor = -1;
		for (const label of expected) {
			const idx = entries.indexOf(label, cursor + 1);
			expect(
				idx,
				`missing log ${label} in ${JSON.stringify(entries)}`,
			).toBeGreaterThan(cursor);
			cursor = idx;
		}
	});

	it("times out a hung post-transport GATT setup in pick mode and lets the next connect succeed", async () => {
		vi.useFakeTimers();
		try {
			const gatt = createFakeGatt();
			let rejectHung!: (err: Error) => void;
			let hang = true;
			const transport: BleTransport = async (mode) => {
				const conn = await gatt.transport(mode);
				if (!hang) return conn;
				return {
					...conn,
					getOptionalCharacteristic: () =>
						new Promise((_, reject) => {
							rejectHung = reject;
						}),
				};
			};
			const pad = new BleWalkingPad(transport, async () => {});
			const caught = pad.connect("pick").catch((e: unknown) => e);
			await vi.advanceTimersByTimeAsync(16_000);
			const err = await caught;
			if (!(err instanceof Error)) throw err;
			expect(err.message).toContain("timed out");
			expect(gatt.isDisconnected()).toBe(true);
			expect(pad.state.connection).toEqual({ status: "disconnected" });

			hang = false;
			const nextConnect = pad.connect("pick");
			// late failure from the timed-out attempt must not kill the new connect
			rejectHung(new Error("late gatt failure"));
			await nextConnect;
			expect(pad.state.connection).toEqual({ status: "connected" });
		} finally {
			vi.useRealTimers();
		}
	});
});
