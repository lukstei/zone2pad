import type { PadCommand, PadProfile, PadStatus } from "../types";

const SERVICE_UUID = "0000fff0-0000-1000-8000-00805f9b34fb";
const NOTIFY_UUID = "0000fff1-0000-1000-8000-00805f9b34fb";
const COMMAND_UUID = "0000fff2-0000-1000-8000-00805f9b34fb";
const FEE0_SERVICE_UUID = "0000fee0-0000-1000-8000-00805f9b34fb";
const FEE1_NOTIFY_UUID = "0000fee1-0000-1000-8000-00805f9b34fb";

/** ops of the URTM command frames (measured on the pad; resume from the phone app, run 2026-12-05-1) */
const OPS = {
	start: 0x01,
	setSpeedIncline: 0x02,
	stop: 0x03,
	resume: 0x09,
	pause: 0x0a,
} as const;

const BYTE_MAX = 0xff;
const CHECKSUM_XOR = 0x5a;
const COMMAND_HEAD = 0x53;
const STATUS_HEAD = 0x51;
const HANDSHAKE_HEAD = 0x50;

/** `02 53 <op> <payload> <chk> 03`; the pad silently drops a frame with a wrong chk */
function command(op: number, payload: number[]): PadCommand {
	for (const b of payload) {
		if (!Number.isInteger(b) || b < 0 || b > BYTE_MAX) {
			throw new Error(`invalid URTM payload byte: ${b}`);
		}
	}
	const chk =
		((COMMAND_HEAD + op + payload.reduce((a, b) => a + b, 0)) & BYTE_MAX) ^
		CHECKSUM_XOR;
	return {
		op,
		frame: Uint8Array.from([0x02, COMMAND_HEAD, op, ...payload, chk, 0x03]),
	};
}

const STATUS_MAP: Record<number, PadStatus> = {
	0: "idle",
	1: "stopped",
	2: "countdown",
	3: "running",
	4: "pausing",
	10: "paused",
};

const IDLE_LEN = 6;
const ACTIVE_LEN = 19;

export const urevo: PadProfile = {
	namePrefix: "URTM",
	manufacturer: "UREVO",
	// only measured hardware: the sibling URTM059 sends status frames this parser does not read
	models: ["URTM051"],
	serviceUuid: SERVICE_UUID,
	notifyUuid: NOTIFY_UUID,
	commandUuid: COMMAND_UUID,
	probeNotify: [
		{ serviceUuid: FEE0_SERVICE_UUID, characteristicUuid: FEE1_NOTIFY_UUID },
	],
	// measured: the pad accepts 0.1 km/h although its 2AD4 range says 1.0
	speedBounds: { minKmh: 0.1, maxKmh: 6.5 },
	// edge case: the pad acks but ignores fractional incline (0.5 stayed 0)
	inclineStepPct: 1,
	handshake: [
		new Uint8Array([0x02, STATUS_HEAD, 0x0b, 0x03]),
		new Uint8Array([0x02, HANDSHAKE_HEAD, 0x03, 0x09, 0x03]),
	],
	// edge case: payload bytes 2-3 (u16 LE, s) are a pad-side time limit, where the phone app sends its training time; zeros mean none, and a short payload makes the pad read stale bytes there
	start: () => command(OPS.start, [0, 0, 0, 0, 0, 0, 0, 0]),
	resume: () => command(OPS.resume, []).frame,
	pause: () => command(OPS.pause, []),
	stop: () => command(OPS.stop, []),
	// one frame sets both: speed in 0.1 km/h, incline in 0.1 %
	setSpeedIncline: (kmh, inclinePct) =>
		command(OPS.setSpeedIncline, [
			Math.round(kmh * 10),
			Math.round(inclinePct * 10),
		]),
	/**
	 * `02 53 <op>` acks a command. `02 51 <status>` is a 6-byte idle ping or a 19-byte frame
	 * with speed (0.1 km/h) at byte 3 and incline (0.1 %) at byte 4. `02 50` answers the handshake.
	 */
	parseNotification(view) {
		const len = view.byteLength;
		if (len < 2 || view.getUint8(0) !== 0x02) return undefined;
		const head = view.getUint8(1);
		if (head === HANDSHAKE_HEAD) return { kind: "handshake-ack" };
		if (head === COMMAND_HEAD && len >= 3) {
			return { kind: "ack", op: view.getUint8(2) };
		}
		if (head !== STATUS_HEAD || (len !== IDLE_LEN && len !== ACTIVE_LEN)) {
			return undefined;
		}
		const rawStatus = view.getUint8(2);
		const active = len === ACTIVE_LEN;
		return {
			kind: "status",
			status: STATUS_MAP[rawStatus] ?? "unknown",
			rawStatus,
			speedKmh: active ? view.getUint8(3) / 10 : undefined,
			inclinePct: active ? view.getUint8(4) / 10 : undefined,
		};
	},
};
