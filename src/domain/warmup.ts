import { MAX_SAMPLE_GAP_SEC, WARMUP_HR_WINDOW_SAMPLES } from "./constants";
import type { Sample, Settings, Workout } from "./types";

/** First sample whose trailing mean HR (WARMUP_HR_WINDOW_SAMPLES) reaches `threshold`. */
function firstTrailingMeanAtLeast(
	samples: Sample[],
	threshold: number,
): Sample | undefined {
	let window: Sample[] = [];
	for (const sample of samples) {
		const previous = window.at(-1);
		// edge case: missing samples reset the trailing mean instead of averaging across the gap
		if (!previous || sample.t - previous.t > MAX_SAMPLE_GAP_SEC) window = [];
		window.push(sample);
		if (window.length > WARMUP_HR_WINDOW_SAMPLES) window.shift();
		// edge case: fewer samples than the window early in the session -> use what exists
		const mean = window.reduce((sum, s) => sum + s.hr, 0) / window.length;
		if (mean >= threshold) return sample;
	}
	return undefined;
}

/**
 * Seconds into the session at which warm-up ends: the first sample whose trailing mean HR
 * reached z2z3 (early exit), otherwise `warmupSec`. Derived from samples, so it never un-ends.
 */
export function warmupEndSec(input: {
	warmupSec: Workout["warmupSec"];
	samples: Sample[];
	thresholds: Settings["zoneThresholds"];
}): number {
	const { warmupSec, samples, thresholds } = input;
	const reached = firstTrailingMeanAtLeast(samples, thresholds.z2z3);
	return reached ? Math.min(reached.t, warmupSec) : warmupSec;
}

/**
 * Time at which HR first reached the lower zone-2 edge (trailing mean); undefined if it never did.
 * Before that, HR still lags speed, which inflates speed-per-HR figures.
 */
export function bandEntrySec(
	samples: Sample[],
	thresholds: Settings["zoneThresholds"],
): number | undefined {
	return firstTrailingMeanAtLeast(samples, thresholds.z1z2)?.t;
}

/** Single source of truth for the runner (hold start speed) and the UI badge/shading. */
export function isWarmup(input: {
	elapsedSec: number;
	warmupSec: Workout["warmupSec"];
	samples: Sample[];
	thresholds: Settings["zoneThresholds"];
}): boolean {
	return input.elapsedSec < warmupEndSec(input);
}
