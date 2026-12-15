import type { Sample, Target, Workout } from "../domain/types";
import { asNumber, asRecord, asString } from "./persistence";

function parseSample(raw: unknown): Sample {
	const s = asRecord(raw, "sample");
	return {
		t: asNumber(s.t, "t"),
		hr: asNumber(s.hr, "hr"),
		speed: asNumber(s.speed, "speed"),
		incline: asNumber(s.incline, "incline"),
	};
}

export function parseSamples(raw: unknown): Sample[] {
	if (!Array.isArray(raw)) throw new Error("samples must be an array");
	return raw.map(parseSample);
}

export function parseWorkout(raw: unknown): Workout {
	const w = asRecord(raw, "workout");
	return {
		id: asString(w.id, "id"),
		durationSec: asNumber(w.durationSec, "durationSec"),
		startSpeed: asNumber(w.startSpeed, "startSpeed"),
		incline: asNumber(w.incline, "incline"),
		warmupSec: asNumber(w.warmupSec, "warmupSec"),
	};
}

export function parseTarget(raw: unknown): Target {
	const t = asRecord(raw, "target");
	return {
		speed: asNumber(t.speed, "speed"),
		incline: asNumber(t.incline, "incline"),
	};
}
