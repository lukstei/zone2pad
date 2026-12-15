import { describe, expect, it } from "vitest";
import {
	FTMS_FEATURE_UUID,
	FTMS_MACHINE_STATUS_UUID,
	FTMS_SERVICE_UUID,
	FTMS_SPEED_RANGE_UUID,
	FTMS_TREADMILL_DATA_UUID,
} from "./ftms";
import { runPadProbe } from "./padProbe";
import { urevo } from "./pads/urevo/urevo";
import type { BleCharacteristic, BleConnection } from "./webBluetooth";

const view = (...bytes: number[]) =>
	new DataView(Uint8Array.from(bytes).buffer);
const {
	serviceUuid: UREVO_SERVICE_UUID,
	notifyUuid: FFF1_NOTIFY_UUID,
	commandUuid: FFF2_WRITE_UUID,
} = urevo;
const FEE0_SERVICE_UUID = "0000fee0-0000-1000-8000-00805f9b34fb";
const FEE1_NOTIFY_UUID = "0000fee1-0000-1000-8000-00805f9b34fb";

const deviceInfo = (value: string): BleCharacteristic => ({
	readValue: async () => new DataView(new TextEncoder().encode(value).buffer),
	writeValueWithResponse: async () => {},
	startNotifications: async () => async () => {},
});

const bytesOf = (b: BufferSource) =>
	Array.from(
		b instanceof ArrayBuffer
			? new Uint8Array(b)
			: new Uint8Array(b.buffer, b.byteOffset, b.byteLength),
	);

/**
 * Models the measured pad: no 2ACD, commands are `02 53 <op>` frames on fff2 acked on fff1 (except resume),
 * running frames are 19 bytes (speed and incline in 0.1 units), the start frame is ignored at status 01 (stopped) and works at status 00.
 */
function fakePad(options: { silent?: boolean; ignoreStop?: boolean } = {}) {
	const handlers = new Map<string, (v: DataView) => void>();
	const emit = (uuid: string, v: DataView) =>
		queueMicrotask(() => handlers.get(uuid)?.(v));
	const pad = { status: 0, speed: 0, incline: 0 };
	const writes: number[][] = [];

	const frame = () => {
		const f = new Array<number>(19).fill(0);
		f[0] = 0x02;
		f[1] = 0x51;
		f[2] = pad.status;
		f[3] = pad.speed;
		f[4] = pad.incline;
		emit(FFF1_NOTIFY_UUID, view(...f));
	};
	const ack = (op: number) =>
		emit(
			FFF1_NOTIFY_UUID,
			view(0x02, 0x53, op, pad.speed, pad.incline, 0, 0x03),
		);
	const startBelt = () => {
		emit(FTMS_MACHINE_STATUS_UUID, view(0x04));
		emit(FEE1_NOTIFY_UUID, view(0x01));
		emit(FFF1_NOTIFY_UUID, view(0x02, 0x51, 0x02, 0x03, 0x0c, 0x03));
		pad.status = 3;
		pad.speed = 10;
		frame();
	};

	// measured: the pad takes `02 53 <op> <payload> <chk> 03` frames on fff2 and acks them on fff1
	const onFff2Frame = (b: number[]) => {
		writes.push(b);
		const op = b[2];
		if (options.ignoreStop && op === 0x03) return;
		if (op === 0x01) {
			if (pad.status === 0) {
				ack(0x01);
				startBelt();
			}
		} else if (op === 0x09) {
			// measured: resume gets no ack
			if (pad.status === 0x0a) startBelt();
		} else if (op === 0x02) {
			ack(0x02);
			pad.speed = b[3] ?? 0;
			pad.incline = b[4] ?? 0;
			if (pad.status === 3) frame();
		} else if (op === 0x0a) {
			ack(0x0a);
			pad.status = 0x0a;
			pad.speed = 0;
			frame();
		} else if (op === 0x03) {
			ack(0x03);
			pad.status = 1;
			pad.speed = 0;
			frame();
			setTimeout(() => {
				pad.status = 0;
				frame();
			}, 20);
		}
	};

	const char = (uuid: string, read?: DataView): BleCharacteristic => ({
		readValue: async () => read ?? view(),
		writeValueWithResponse: async (value) => {
			const b = bytesOf(value);
			if (uuid === FFF2_WRITE_UUID && b[1] === 0x53) onFff2Frame(b);
			if (uuid === FFF2_WRITE_UUID && b[1] === 0x50) {
				emit(FFF1_NOTIFY_UUID, view(0x02, 0x50, 0x03, 0, 0, 0x59, 0xf6, 0x03));
				if (!options.silent) {
					emit(FFF1_NOTIFY_UUID, view(0x02, 0x51, 0x00, 0x00, 0x0b, 0x03));
				}
			}
		},
		startNotifications: async (cb) => {
			handlers.set(uuid, cb);
			return async () => {};
		},
	});

	const chars = new Map<string, BleCharacteristic>([
		["00002a29-0000-1000-8000-00805f9b34fb", deviceInfo("UREVO")],
		["00002a24-0000-1000-8000-00805f9b34fb", deviceInfo("URTM051")],
		[
			FTMS_FEATURE_UUID,
			char(FTMS_FEATURE_UUID, view(0x5c, 0x16, 0, 0, 3, 0, 0, 0)),
		],
		[
			FTMS_SPEED_RANGE_UUID,
			char(FTMS_SPEED_RANGE_UUID, view(100, 0, 0x58, 0x02, 10, 0)),
		],
		[FTMS_TREADMILL_DATA_UUID, char(FTMS_TREADMILL_DATA_UUID)],
		[FFF1_NOTIFY_UUID, char(FFF1_NOTIFY_UUID)],
		[FFF2_WRITE_UUID, char(FFF2_WRITE_UUID)],
		[FTMS_MACHINE_STATUS_UUID, char(FTMS_MACHINE_STATUS_UUID)],
		[FEE1_NOTIFY_UUID, char(FEE1_NOTIFY_UUID)],
	]);
	let disconnected = false;
	const conn: BleConnection = {
		getCharacteristic: async (_s, c) => {
			const found = chars.get(c);
			if (!found) throw new Error(`missing ${c}`);
			return found;
		},
		getOptionalCharacteristic: async (s, c) =>
			s === FTMS_SERVICE_UUID ||
			s === UREVO_SERVICE_UUID ||
			s === FEE0_SERVICE_UUID
				? chars.get(c)
				: undefined,
		onDisconnect: () => () => {},
		disconnect: () => {
			disconnected = true;
		},
	};
	return {
		conn,
		writes,
		wasDisconnected: () => disconnected,
	};
}

const timing = {
	replyMs: 40,
	settleMs: 80,
	ackMs: 40,
	idleStartMs: 60,
	gapMs: 1,
};

const alerts: string[] = [];
const run = (pad: ReturnType<typeof fakePad>) =>
	runPadProbe({
		transport: async () => pad.conn,
		timing,
		sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
		now: () => performance.now(),
		onStepStart: () => {},
		onAlert: (m) => alerts.push(m),
		onStep: () => {},
	}).done;

describe("padProbe", () => {
	it("starts the belt itself, accepts fff1 acks as replies and tells which start sequences work", async () => {
		const pad = fakePad();
		const report = await run(pad);
		expect(report.error).toBeNull();
		expect(report.steps.map((s) => [s.id, s.status])).toMatchInlineSnapshot(`
			[
			  [
			    "discovery",
			    "pass",
			  ],
			  [
			    "handshake",
			    "pass",
			  ],
			  [
			    "status-stream",
			    "pass",
			  ],
			  [
			    "start",
			    "pass",
			  ],
			  [
			    "edges",
			    "pass",
			  ],
			  [
			    "pause-resume",
			    "pass",
			  ],
			  [
			    "stop",
			    "pass",
			  ],
			  [
			    "start-gating",
			    "pass",
			  ],
			]
		`);
		const gating = report.steps.find((s) => s.id === "start-gating");
		// type-safe: the probe writes `tried` as an array of objects
		const tried = (
			(gating?.data.tried ?? []) as Array<Record<string, unknown>>
		).map((t) => ({
			variant: t.variant,
			statusAtSend: t.statusAtSend,
			started: t.countdownMs !== null,
		}));
		expect(tried).toMatchInlineSnapshot(`
			[
			  {
			    "started": false,
			    "statusAtSend": "stopped",
			    "variant": "start frame right after stop (status stopped)",
			  },
			  {
			    "started": true,
			    "statusAtSend": "idle",
			    "variant": "start frame once idle (status idle)",
			  },
			]
		`);
		expect(pad.writes).toContainEqual([0x02, 0x53, 0x09, 0x06, 0x03]);
		expect(pad.writes.at(-1)).toEqual([0x02, 0x53, 0x03, 0x0c, 0x03]);
		expect(new Set(report.frames.map((f) => f.char))).toContain("2ADA");
		expect(new Set(report.frames.map((f) => f.char))).toContain("fee1");
		expect(report.alert).toBeNull();
		expect(pad.wasDisconnected()).toBe(true);
	});

	it("stops early with a clear error when the pad never reports status", async () => {
		const report = await run(fakePad({ silent: true }));
		expect(report.error).toBe("pad is not reporting status on fff1");
		expect(report.steps.map((s) => s.id)).toEqual([
			"discovery",
			"handshake",
			"status-stream",
		]);
	});

	it("alerts loudly when the pad ignores stop while the belt still moves", async () => {
		alerts.length = 0;
		const report = await run(fakePad({ ignoreStop: true }));
		expect(report.alert).toContain("stop it with the remote");
		expect(alerts).toEqual([report.alert]);
	});
});
