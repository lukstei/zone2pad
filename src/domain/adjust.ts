import {
	HR_CENTER_DEADBAND_BPM,
	HR_GLITCH_BASELINE_WINDOW_SEC,
	HR_GLITCH_DROP_BPM,
	HR_GLITCH_MAX_HOLD_SEC,
	HR_LEAD_SEC,
	HR_SLOPE_WINDOW_SEC,
	HR_SMOOTHING_WINDOW_SEC,
	MAX_SAMPLE_GAP_SEC,
	MAX_SPEED_KMH,
	MAX_SPEED_STEP,
	SPEED_STEP_PER_BPM,
} from "./constants";
import type { Sample, Settings, Target } from "./types";

export function median(values: number[]): number {
	const sorted = [...values].sort((a, b) => a - b);
	const mid = Math.floor(sorted.length / 2);
	const upper = sorted[mid];
	if (upper === undefined) throw new Error("median requires a non-empty array");
	if (sorted.length % 2 === 1) return upper;
	const lower = sorted[mid - 1];
	return lower === undefined ? upper : (lower + upper) / 2;
}

/**
 * Filters brief optical sensor drops (e.g. smartwatch cadence lock) out of control history.
 * A sudden drop >= HR_GLITCH_DROP_BPM below the trailing 60 s clean median is held for up to
 * HR_GLITCH_MAX_HOLD_SEC; if the lower HR persists past that window, it is accepted as real.
 * `segmentStartT` is the time of the latest clean sample that jumped >= HR_GLITCH_DROP_BPM from the
 * previous clean one (an accepted drop or the rebound after it); trends must not span that jump.
 */
export function cleanHrHistory(history: Sample[]): {
	clean: Sample[];
	latestIsGlitch: boolean;
	segmentStartT: number;
} {
	const clean: Sample[] = [];
	let baseStart = 0;
	let latestIsGlitch = false;
	let segmentStartT = Number.NEGATIVE_INFINITY;
	let previousT: number | undefined;

	for (const s of history) {
		// edge case: a recording gap breaks the baseline; do not judge the next reading against stale HR
		if (previousT !== undefined && s.t - previousT > MAX_SAMPLE_GAP_SEC) {
			baseStart = clean.length;
		}
		const lastClean = clean.at(-1);
		// anchored on the last clean sample, so the baseline survives a hold longer than its window
		while (lastClean && baseStart < clean.length) {
			const head = clean[baseStart];
			if (!head || head.t >= lastClean.t - HR_GLITCH_BASELINE_WINDOW_SEC) break;
			baseStart++;
		}
		const baseline = clean.slice(baseStart);
		const isGlitch =
			lastClean !== undefined &&
			baseline.length >= 2 &&
			s.t - lastClean.t <= HR_GLITCH_MAX_HOLD_SEC &&
			median(baseline.map((b) => b.hr)) - s.hr >= HR_GLITCH_DROP_BPM;

		if (!isGlitch) {
			if (lastClean && Math.abs(s.hr - lastClean.hr) >= HR_GLITCH_DROP_BPM)
				segmentStartT = s.t;
			clean.push(s);
		}
		latestIsGlitch = isGlitch;
		previousT = s.t;
	}
	return { clean, latestIsGlitch, segmentStartT };
}

/** True when the latest sample looks like an abrupt optical drop and speed is being held. */
export function isHrGlitchActive(history: Sample[]): boolean {
	return cleanHrHistory(history).latestIsGlitch;
}

/** Least-squares slope in bpm per second; 0 when fewer than two samples fit the window. */
function hrSlope(window: Sample[]): number {
	if (window.length < 2) return 0;
	const meanT = window.reduce((sum, s) => sum + s.t, 0) / window.length;
	const meanHr = window.reduce((sum, s) => sum + s.hr, 0) / window.length;
	let covariance = 0;
	let variance = 0;
	for (const s of window) {
		covariance += (s.t - meanT) * (s.hr - meanHr);
		variance += (s.t - meanT) ** 2;
	}
	return covariance / variance;
}

/**
 * Steers predicted HR (smoothed HR plus slope * lead time) to the centre of zone 2:
 * raises speed when it is below, lowers it when above, holds inside a dead band. Incline is not auto-controlled.
 */
export function computeTarget(input: {
	history: Sample[];
	current: Target;
	thresholds: Settings["zoneThresholds"];
}): Target {
	const { history, current, thresholds } = input;
	const latest = history.at(-1);
	// invariant: the type system cannot express a non-empty array here
	if (!latest) throw new Error("computeTarget requires a non-empty history");

	const { clean, latestIsGlitch, segmentStartT } = cleanHrHistory(history);
	if (latestIsGlitch) return current;
	// a spike or rebound right after a jump is 1-2 samples: too few to act on
	const segmentAgeSec = latest.t - segmentStartT;
	if (segmentAgeSec < HR_SMOOTHING_WINDOW_SEC) return current;

	const windowed = (sec: number) =>
		clean.filter((s) => s.t >= Math.max(latest.t - sec, segmentStartT));
	const smoothing = windowed(HR_SMOOTHING_WINDOW_SEC);
	const hrSmoothed =
		smoothing.reduce((sum, s) => sum + s.hr, 0) / smoothing.length;
	// a short fit times the lead turns a few bpm of noise into a large predicted change
	const slope =
		segmentAgeSec >= HR_SLOPE_WINDOW_SEC / 2
			? hrSlope(windowed(HR_SLOPE_WINDOW_SEC))
			: 0;
	const hrPredicted = hrSmoothed + slope * HR_LEAD_SEC;

	const centre = (thresholds.z1z2 + thresholds.z2z3) / 2;
	const error = centre - hrPredicted;
	if (Math.abs(error) <= HR_CENTER_DEADBAND_BPM) return current;

	const excess = error - Math.sign(error) * HR_CENTER_DEADBAND_BPM;
	const step = Math.max(
		-MAX_SPEED_STEP,
		Math.min(excess * SPEED_STEP_PER_BPM, MAX_SPEED_STEP),
	);
	return {
		speed: Math.min(MAX_SPEED_KMH, Math.max(0, current.speed + step)),
		incline: current.incline,
	};
}
