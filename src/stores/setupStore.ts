import { createStore } from "@tanstack/store";
import { MAX_SPEED_KMH } from "../domain/constants";
import {
	asNumber,
	asRecord,
	readPersisted,
	type StorageLike,
	writePersisted,
} from "./persistence";

const KEY = "walkingpad.setup";

export type WorkoutSetup = {
	durationMin: number;
	startSpeed: number;
	incline: number;
	warmupMin: number;
};

export const DEFAULT_WORKOUT_SETUP: WorkoutSetup = {
	durationMin: 60,
	startSpeed: 4,
	incline: 6,
	warmupMin: 5,
};

export function isValidWorkoutSetup(setup: WorkoutSetup): boolean {
	return (
		Number.isFinite(setup.durationMin) &&
		setup.durationMin > 0 &&
		Number.isFinite(setup.startSpeed) &&
		setup.startSpeed > 0 &&
		setup.startSpeed <= MAX_SPEED_KMH &&
		Number.isFinite(setup.incline) &&
		setup.incline >= 0 &&
		Number.isFinite(setup.warmupMin) &&
		setup.warmupMin >= 0 &&
		setup.warmupMin < setup.durationMin
	);
}

function parseWorkoutSetup(raw: unknown): WorkoutSetup {
	const r = asRecord(raw, "workout setup");
	const setup: WorkoutSetup = {
		durationMin: asNumber(r.durationMin, "durationMin"),
		startSpeed: asNumber(r.startSpeed, "startSpeed"),
		incline: asNumber(r.incline, "incline"),
		warmupMin: asNumber(r.warmupMin, "warmupMin"),
	};
	if (!isValidWorkoutSetup(setup)) {
		throw new Error("invalid workout setup");
	}
	return setup;
}

export function createSetupStore(storage: StorageLike) {
	const initial =
		readPersisted(storage, KEY, parseWorkoutSetup) ?? DEFAULT_WORKOUT_SETUP;
	return createStore<
		WorkoutSetup,
		{
			update: (next: WorkoutSetup) => void;
		}
	>(initial, ({ setState }) => ({
		update(next) {
			if (!isValidWorkoutSetup(next)) {
				throw new Error("invalid workout setup");
			}
			writePersisted(storage, KEY, next);
			setState(() => next);
		},
	}));
}
