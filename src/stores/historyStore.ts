import { createStore } from "@tanstack/store";
import { parseSamples, parseWorkout } from "./parsers";
import {
	asNumber,
	asRecord,
	readPersisted,
	type StorageLike,
	writePersisted,
} from "./persistence";
import type { FinishedSession } from "./sessionStore";
import { parseCalibration } from "./settingsStore";

const KEY = "walkingpad.history";

function parseEntry(
	raw: unknown,
	source: "storage" | 1 | 2 | 3,
): FinishedSession {
	const e = asRecord(raw, "history entry");
	// edge case: the original history format had no calibration snapshot
	const legacy =
		(source === "storage" || source === 1) && !Object.hasOwn(e, "calibration");
	const missingSnapshot =
		(source === "storage" || source === 3) && e.calibration === null;
	if (source === 1 && !legacy)
		throw new Error("unexpected calibration in version 1 history");
	return {
		workout: parseWorkout(e.workout),
		calibration:
			legacy || missingSnapshot ? null : parseCalibration(e.calibration),
		startedAt: asNumber(e.startedAt, "startedAt"),
		endedAt: asNumber(e.endedAt, "endedAt"),
		samples: parseSamples(e.samples),
	};
}

export function parseHistory(
	raw: unknown,
	source: "storage" | 1 | 2 | 3,
): FinishedSession[] {
	if (!Array.isArray(raw)) throw new Error("history must be an array");
	return raw.map((entry) => parseEntry(entry, source));
}

/** Raw finished sessions only; summary stats are derived by selectors. */
export function createHistoryStore(storage: StorageLike) {
	const initial =
		readPersisted(storage, KEY, (raw) => parseHistory(raw, "storage")) ?? [];
	return createStore<
		FinishedSession[],
		{
			add: (entry: FinishedSession) => void;
			remove: (startedAt: number) => void;
			replaceAll: (entries: FinishedSession[]) => void;
		}
	>(initial, ({ setState, get }) => ({
		add(entry) {
			const next = [...get(), entry];
			writePersisted(storage, KEY, next);
			setState(() => next);
		},
		remove(startedAt) {
			const current = get();
			const next = current.filter((entry) => entry.startedAt !== startedAt);
			if (next.length === current.length) return;
			writePersisted(storage, KEY, next);
			setState(() => next);
		},
		replaceAll(entries) {
			writePersisted(storage, KEY, entries);
			setState(() => entries);
		},
	}));
}
