import { createStore } from "@tanstack/store";
import type { Calibration, Sample, Target, Workout } from "../domain/types";
import { parseSamples, parseTarget, parseWorkout } from "./parsers";
import {
	asNumber,
	asRecord,
	readPersisted,
	type StorageLike,
	writePersisted,
} from "./persistence";
import { parseCalibration } from "./settingsStore";

const KEY = "walkingpad.activeSession";

export type FinishedSession = {
	workout: Workout;
	/** Settings fixed at start. Older workouts did not record them. */
	calibration: Calibration | null;
	/** ms since epoch */
	startedAt: number;
	/** ms since epoch */
	endedAt: number;
	samples: Sample[];
};

/** Raw data only; elapsed, zone, distance etc. are derived by selectors. */
export type SessionState =
	| { status: "idle" }
	| {
			status: "running";
			workout: Workout;
			calibration: Calibration;
			startedAt: number;
			samples: Sample[];
			/** the controller's last decision, kept so a reload continues from it instead of from a measured speed */
			target: Target;
	  }
	| {
			status: "paused";
			workout: Workout;
			calibration: Calibration;
			/** moved forward on resume by the paused duration, so elapsed excludes pauses */
			startedAt: number;
			/** ms since epoch */
			pausedAt: number;
			samples: Sample[];
			target: Target;
	  }
	| ({ status: "finished"; calibration: Calibration } & FinishedSession);

type ActiveSession = Extract<SessionState, { status: "running" | "paused" }>;

function parseActive(raw: unknown): ActiveSession {
	const r = asRecord(raw, "active session");
	const base = {
		workout: parseWorkout(r.workout),
		calibration: parseCalibration(r.calibration),
		startedAt: asNumber(r.startedAt, "startedAt"),
		samples: parseSamples(r.samples),
		target: parseTarget(r.target),
	};
	switch (r.status) {
		case "running":
			return { status: "running", ...base };
		case "paused":
			return {
				status: "paused",
				...base,
				pausedAt: asNumber(r.pausedAt, "pausedAt"),
			};
		default:
			throw new Error("active session status must be running or paused");
	}
}

/** An active session is persisted so a page reload can resume it; finished sessions live in the history store. */
export function createSessionStore(storage: StorageLike) {
	const persist = (active: ActiveSession) =>
		writePersisted(storage, KEY, active);
	return createStore<
		SessionState,
		{
			start: (
				workout: Workout,
				calibration: Calibration,
				startedAt: number,
			) => void;
			addSample: (sample: Sample) => void;
			setTarget: (target: Target) => void;
			pause: (pausedAt: number) => void;
			resume: (now: number) => void;
			finish: (endedAt: number) => FinishedSession;
		}
	>(
		readPersisted(storage, KEY, parseActive) ?? { status: "idle" },
		({ setState, get }) => ({
			start(workout, calibration, startedAt) {
				const next: ActiveSession = {
					status: "running",
					workout,
					calibration,
					startedAt,
					samples: [],
					target: { speed: workout.startSpeed, incline: workout.incline },
				};
				persist(next);
				setState(() => next);
			},
			addSample(sample) {
				const s = get();
				if (s.status !== "running") throw new Error("no running session");
				const next = { ...s, samples: [...s.samples, sample] };
				persist(next);
				setState(() => next);
			},
			setTarget(target) {
				const s = get();
				if (s.status !== "running") throw new Error("no running session");
				const next = { ...s, target };
				persist(next);
				setState(() => next);
			},
			pause(pausedAt) {
				const s = get();
				if (s.status !== "running") throw new Error("no running session");
				const next: ActiveSession = { ...s, status: "paused", pausedAt };
				persist(next);
				setState(() => next);
			},
			resume(now) {
				const s = get();
				if (s.status !== "paused") throw new Error("no paused session");
				const next: ActiveSession = {
					status: "running",
					workout: s.workout,
					calibration: s.calibration,
					startedAt: s.startedAt + (now - s.pausedAt),
					samples: s.samples,
					target: s.target,
				};
				persist(next);
				setState(() => next);
			},
			finish(endedAt) {
				const s = get();
				if (s.status !== "running" && s.status !== "paused") {
					throw new Error("no active session");
				}
				const done = {
					workout: s.workout,
					calibration: s.calibration,
					startedAt: s.startedAt,
					endedAt,
					samples: s.samples,
				};
				storage.removeItem(KEY);
				setState(() => ({ status: "finished", ...done }));
				return done;
			},
		}),
	);
}
