import { createStore } from "@tanstack/store";
import type { Calibration } from "../domain/types";
import {
	asNumber,
	asRecord,
	asString,
	readPersisted,
	type StorageLike,
	writePersisted,
} from "./persistence";

const KEY = "walkingpad.settings";

/** No defaults: Start stays impossible until the user entered thresholds and resting HR. */
export type SettingsState =
	| { status: "unconfigured" }
	| ({ status: "incomplete" } & Pick<Calibration, "zoneThresholds">)
	| ({ status: "configured" } & Calibration);

function parseThresholds(raw: unknown): Calibration["zoneThresholds"] {
	const t = asRecord(raw, "zoneThresholds");
	const z1z2 = asNumber(t.z1z2, "z1z2");
	const z2z3 = asNumber(t.z2z3, "z2z3");
	if (!(z1z2 > 0 && z1z2 < z2z3)) {
		throw new Error("zone thresholds must be positive and increasing");
	}
	return { z1z2, z2z3 };
}

export function parseCalibration(raw: unknown): Calibration {
	const obj = asRecord(raw, "calibration");
	const zoneThresholds = parseThresholds(obj.zoneThresholds);
	const restingHr = asNumber(obj.restingHr, "restingHr");
	if (!(restingHr > 0 && restingHr < zoneThresholds.z1z2)) {
		throw new Error("restingHr must be positive and below z1z2");
	}
	return { zoneThresholds, restingHr };
}

export function parseSettings(
	raw: unknown,
	source: "storage" | 1 | 2 | 3,
): SettingsState {
	const obj = asRecord(raw, "settings");
	const status = asString(obj.status, "status");
	if (status === "unconfigured") return { status };

	// edge case: settings saved before resting HR was introduced only had thresholds
	const legacy =
		(source === "storage" || source === 1) && status === "configured";
	const incomplete =
		(source === "storage" || source === 3) && status === "incomplete";
	if ((legacy || incomplete) && !Object.hasOwn(obj, "restingHr")) {
		return {
			status: "incomplete",
			zoneThresholds: parseThresholds(obj.zoneThresholds),
		};
	}
	if (status === "configured" && source !== 1) {
		return { status, ...parseCalibration(obj) };
	}
	throw new Error("invalid settings for this format");
}

export function createSettingsStore(storage: StorageLike) {
	const initial = readPersisted(storage, KEY, (raw) =>
		parseSettings(raw, "storage"),
	) ?? {
		status: "unconfigured" as const,
	};
	return createStore<
		SettingsState,
		{
			configure: (calibration: Calibration) => void;
			restore: (
				settings: Exclude<SettingsState, { status: "unconfigured" }>,
			) => void;
		}
	>(initial, ({ setState }) => {
		const save = (next: SettingsState) => {
			writePersisted(storage, KEY, next);
			setState(() => next);
		};
		return {
			configure(calibration) {
				save({ status: "configured", ...parseCalibration(calibration) });
			},
			restore(settings) {
				save(settings);
			},
		};
	});
}
