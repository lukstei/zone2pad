import type { HrReading } from "../types";

export const HEART_RATE_SERVICE_UUID = "0000180d-0000-1000-8000-00805f9b34fb";
export const HEART_RATE_MEASUREMENT_UUID =
	"00002a37-0000-1000-8000-00805f9b34fb";

/**
 * Decodes Bluetooth SIG GATT Heart Rate Measurement (0x2A37).
 * Returns undefined for truncated packets; maps 0 bpm or explicit
 * sensor-contact-lost flags to `{ status: "lost" }`.
 */
export function parseHeartRateMeasurement(
	view: DataView,
): HrReading | undefined {
	if (view.byteLength < 2) return undefined;
	const flags = view.getUint8(0);
	const is16Bit = (flags & 0x01) !== 0;
	if (is16Bit && view.byteLength < 3) return undefined;

	const contactSupported = (flags & 0x04) !== 0;
	const contactDetected = (flags & 0x02) !== 0;
	if (contactSupported && !contactDetected) {
		return { status: "lost" };
	}

	const hr = is16Bit ? view.getUint16(1, true) : view.getUint8(1);
	if (hr <= 0) return { status: "lost" };
	return { status: "ok", hr };
}

/** Formats a raw 0x2A37 packet for the debug log: decoded HR/contact/RR-intervals plus raw hex bytes. */
export function formatHeartRatePacket(view: DataView): string {
	const bytes = Array.from(
		new Uint8Array(view.buffer, view.byteOffset, view.byteLength),
		(b) => b.toString(16).padStart(2, "0"),
	).join(" ");
	const parsed = parseHeartRateMeasurement(view);
	if (!parsed) return `truncated [${bytes}]`;

	const flags = view.getUint8(0);
	const is16Bit = (flags & 0x01) !== 0;
	const contactSupported = (flags & 0x04) !== 0;
	const contactDetected = (flags & 0x02) !== 0;
	const energyPresent = (flags & 0x08) !== 0;
	const rrPresent = (flags & 0x10) !== 0;

	const rrMs: number[] = [];
	if (rrPresent) {
		let offset = (is16Bit ? 3 : 2) + (energyPresent ? 2 : 0);
		while (offset + 2 <= view.byteLength) {
			rrMs.push(Math.round((view.getUint16(offset, true) * 1000) / 1024));
			offset += 2;
		}
	}

	const parts = [
		`hr=${parsed.status === "ok" ? parsed.hr : "lost"}`,
		`flags=0x${flags.toString(16).padStart(2, "0")}`,
	];
	if (contactSupported) parts.push(`contact=${contactDetected ? 1 : 0}`);
	if (rrMs.length > 0) parts.push(`rr=${rrMs.join(",")}ms`);
	parts.push(`[${bytes}]`);
	return parts.join(" ");
}
