import type { Settings, Zone } from "./types";

export function zoneForHr(
	hr: number,
	thresholds: Settings["zoneThresholds"],
): Zone {
	if (hr < thresholds.z1z2) return 1;
	if (hr > thresholds.z2z3) return 3;
	return 2;
}
