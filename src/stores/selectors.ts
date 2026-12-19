import { cleanHrHistory } from "../domain/adjust";
import {
	MAX_SAMPLE_GAP_SEC,
	PROGRESS_MAX_GLITCH_FRACTION,
	PROGRESS_MAX_MISSING_FRACTION,
	PROGRESS_MIN_MEASURED_SEC,
	PROGRESS_MIN_RELATIVE_FRACTION,
} from "../domain/constants";
import type {
	Calibration,
	Sample,
	Settings,
	Workout,
	Zone,
} from "../domain/types";
import { bandEntrySec, warmupEndSec } from "../domain/warmup";
import { zoneForHr } from "../domain/zones";
import type { FinishedSession } from "./sessionStore";

export const elapsedSec = (startedAt: number, now: number): number =>
	(now - startedAt) / 1000;

/** undefined until the first HR sample exists */
export function currentZone(
	samples: Sample[],
	thresholds: Settings["zoneThresholds"],
): Zone | undefined {
	const latest = samples.at(-1);
	return latest && zoneForHr(latest.hr, thresholds);
}

/** Each sample's speed is taken to hold since the previous sample. */
export function distanceKm(samples: Sample[]): number {
	return toIntervals(samples).reduce(
		(km, interval) =>
			km + (interval.speed * (interval.to - interval.from)) / 3600,
		0,
	);
}

/**
 * Samples after warm-up with brief optical HR drops removed: the basis of every figure except distance.
 * Warm-up HR is still catching up with speed, and a dropout is a sensor artifact, not physiology.
 */
export function steadySamples(input: {
	samples: Sample[];
	warmupSec: Workout["warmupSec"];
	thresholds: Settings["zoneThresholds"] | undefined;
}): Sample[] {
	const { clean } = cleanHrHistory(input.samples);
	// edge case: old workouts only recorded the scheduled warm-up duration
	const from = input.thresholds
		? warmupEndSec({ ...input, thresholds: input.thresholds, samples: clean })
		: input.warmupSec;
	return clean.filter((s) => s.t >= from);
}

export const sessionSteadySamples = (session: FinishedSession): Sample[] =>
	steadySamples({
		samples: session.samples,
		warmupSec: session.workout.warmupSec,
		thresholds: session.calibration?.zoneThresholds,
	});

/** Mean HR; undefined when there are no samples. */
export function averageHr(samples: Sample[]): number | undefined {
	if (samples.length === 0) return undefined;
	return samples.reduce((sum, s) => sum + s.hr, 0) / samples.length;
}

/** Same convention as distanceKm: each sample's zone is taken to hold since the previous sample. */
export function timeInZone2Sec(
	samples: Sample[],
	thresholds: Settings["zoneThresholds"],
): number {
	return toIntervals(samples).reduce(
		(sec, interval) =>
			zoneForHr(interval.hr, thresholds) === 2
				? sec + (interval.to - interval.from)
				: sec,
		0,
	);
}

type Interval = { from: number; to: number; speed: number; hr: number };

/** Same convention as distanceKm: each sample's values hold since the previous one. */
function toIntervals(samples: Sample[]): Interval[] {
	const out: Interval[] = [];
	for (let i = 1; i < samples.length; i++) {
		const [prev, cur] = [samples[i - 1], samples[i]];
		if (!prev || !cur) continue;
		const dt = cur.t - prev.t;
		if (dt > 0 && dt <= MAX_SAMPLE_GAP_SEC)
			out.push({ from: prev.t, to: cur.t, speed: cur.speed, hr: cur.hr });
	}
	return out;
}

const measuredSec = (steady: Interval[]) =>
	steady.reduce((sum, i) => sum + (i.to - i.from), 0);

const weightedMean = (steady: Interval[], value: (i: Interval) => number) =>
	steady.reduce((sum, i) => sum + value(i) * (i.to - i.from), 0) /
	measuredSec(steady);

/**
 * Steady samples from the moment HR first reached zone 2: the basis of net index and drift.
 * Until then HR lags the warm-up speed ramp, which would inflate speed per HR.
 * Empty when HR never reached zone 2 or there is no calibration.
 */
export function sessionProgressSamples(session: FinishedSession): Sample[] {
	if (session.calibration === null) return [];
	const steady = sessionSteadySamples(session);
	const entry = bandEntrySec(steady, session.calibration.zoneThresholds);
	return entry === undefined ? [] : steady.filter((s) => s.t >= entry);
}

/** Avg speed / (avg HR - resting HR) * 100; undefined when the HR rise is not positive. */
function indexOf(intervals: Interval[], restingHr: number): number | undefined {
	const rise = weightedMean(intervals, (i) => i.hr) - restingHr;
	// edge case: HR average at or below the stored resting HR makes the ratio meaningless
	if (rise <= 0) return undefined;
	return (weightedMean(intervals, (i) => i.speed) / rise) * 100;
}

export type ProgressExclusion = "short" | "hr-signal" | "gaps";

export type SessionProgress = {
	index: number | undefined;
	drift: number | undefined;
	measuredSec: number;
	exclusions: ProgressExclusion[];
};

type CalibratedSession = FinishedSession & { calibration: Calibration };

function driftOf(intervals: Interval[], restingHr: number): number | undefined {
	const first = intervals[0];
	const last = intervals.at(-1);
	if (!first || !last) return undefined;
	const mid = (first.from + last.to) / 2;
	// an interval straddling the midpoint contributes to both halves, clipped
	const half = (lo: number, hi: number) =>
		intervals
			.map((i) => ({
				...i,
				from: Math.max(i.from, lo),
				to: Math.min(i.to, hi),
			}))
			.filter((i) => i.to > i.from);
	const firstIndex = indexOf(half(first.from, mid), restingHr);
	const secondIndex = indexOf(half(mid, last.to), restingHr);
	if (firstIndex === undefined || secondIndex === undefined) return undefined;
	return ((firstIndex - secondIndex) / firstIndex) * 100;
}

/** Quality gate and metric calculation shared by table, chart, and rolling mean. */
function assessProgress(
	session: FinishedSession,
	minMeasuredSec: number = PROGRESS_MIN_MEASURED_SEC,
): SessionProgress {
	if (session.calibration === null) {
		return {
			index: undefined,
			drift: undefined,
			measuredSec: 0,
			exclusions: [],
		};
	}
	const samples = sessionProgressSamples(session);
	const intervals = toIntervals(samples);
	const measured = measuredSec(intervals);
	const exclusions: ProgressExclusion[] = [];
	if (measured < minMeasuredSec) exclusions.push("short");
	if (session.samples.length > 0) {
		const { clean } = cleanHrHistory(session.samples);
		const glitchFraction =
			(session.samples.length - clean.length) / session.samples.length;
		if (glitchFraction > PROGRESS_MAX_GLITCH_FRACTION)
			exclusions.push("hr-signal");
	}
	const first = samples[0];
	const last = samples.at(-1);
	const span = first && last ? last.t - first.t : 0;
	if (span > 0 && (span - measured) / span > PROGRESS_MAX_MISSING_FRACTION)
		exclusions.push("gaps");
	if (exclusions.length > 0) {
		return {
			index: undefined,
			drift: undefined,
			measuredSec: measured,
			exclusions,
		};
	}
	const { restingHr } = session.calibration;
	return {
		index: indexOf(intervals, restingHr),
		drift: driftOf(intervals, restingHr),
		measuredSec: measured,
		exclusions,
	};
}

/**
 * Net index = avg speed / (avg HR - resting HR) * 100, from zone-2 entry on and without HR dropouts.
 * Subtracting resting HR counts only the load-induced rise. Undefined when too little data remains.
 */
export function netIndex(
	session: FinishedSession,
	minMeasuredSec: number = PROGRESS_MIN_MEASURED_SEC,
): number | undefined {
	return assessProgress(session, minMeasuredSec).index;
}

/**
 * Net index lost from the first to the second half of the progress part, in % of the first half
 * (positive = efficiency fell). HR-normalised, so a speed drop that the controller made to offset a
 * high HR does not count. Undefined when too little data remains.
 */
export function indexDriftPct(
	session: FinishedSession,
	minMeasuredSec: number = PROGRESS_MIN_MEASURED_SEC,
): number | undefined {
	return assessProgress(session, minMeasuredSec).drift;
}

/** Sessions are only comparable when run under the same incline and calibration. */
type ProgressGroup = {
	id: string;
	incline: number;
	calibration: Calibration;
	/** chronological; rolling = mean index of this and up to the 4 previous sessions */
	points: { startedAt: number; index: number; rolling: number }[];
};

const ROLLING_SESSIONS = 5;

function progressGroupKey(session: CalibratedSession): string {
	const { zoneThresholds: z, restingHr } = session.calibration;
	return `${session.workout.incline}|${z.z1z2}|${z.z2z3}|${restingHr}`;
}

function assessSessions(sessions: FinishedSession[]): {
	session: CalibratedSession;
	progress: SessionProgress;
}[] {
	const calibrated = sessions.filter(
		(session): session is CalibratedSession => session.calibration !== null,
	);
	const maxMeasured = new Map<string, number>();
	for (const session of calibrated) {
		const key = progressGroupKey(session);
		const measured = measuredSec(toIntervals(sessionProgressSamples(session)));
		maxMeasured.set(key, Math.max(maxMeasured.get(key) ?? 0, measured));
	}
	return calibrated.map((session) => {
		const max = maxMeasured.get(progressGroupKey(session)) ?? 0;
		const minMeasured = Math.max(
			PROGRESS_MIN_MEASURED_SEC,
			max * PROGRESS_MIN_RELATIVE_FRACTION,
		);
		return { session, progress: assessProgress(session, minMeasured) };
	});
}

/** Per-session progress metrics and exclusion reasons for the history table. */
export function progressBySession(
	sessions: FinishedSession[],
): Map<number, SessionProgress> {
	return new Map(
		assessSessions(sessions).map(({ session, progress }) => [
			session.startedAt,
			progress,
		]),
	);
}

/** Sessions without enough steady data or excluded by the quality gate are omitted. */
export function progressByGroup(sessions: FinishedSession[]): ProgressGroup[] {
	const groups = new Map<string, ProgressGroup>();
	const assessed = assessSessions(sessions).sort(
		(a, b) => a.session.startedAt - b.session.startedAt,
	);
	for (const { session: s, progress } of assessed) {
		const index = progress.index;
		if (index === undefined) continue;
		const id = progressGroupKey(s);
		const group = groups.get(id) ?? {
			id,
			incline: s.workout.incline,
			calibration: s.calibration,
			points: [],
		};
		const recent = [...group.points.map((p) => p.index), index].slice(
			-ROLLING_SESSIONS,
		);
		group.points.push({
			startedAt: s.startedAt,
			index,
			rolling: recent.reduce((a, b) => a + b, 0) / recent.length,
		});
		groups.set(id, group);
	}
	return [...groups.values()];
}
