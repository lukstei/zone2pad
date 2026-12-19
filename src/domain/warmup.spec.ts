import { describe, expect, it } from "vitest";
import type { Sample } from "./types";
import { bandEntrySec, isWarmup, warmupEndSec } from "./warmup";

const thresholds = { z1z2: 100, z2z3: 120 };
const samples = (hrs: number[]): Sample[] =>
	hrs.map((hr, i) => ({ t: (i + 1) * 10, hr, speed: 4, incline: 0 }));
const warmupSec = 300;

describe("isWarmup", () => {
	it("ends at warmupSec when HR stays below z2z3", () => {
		const s = samples([80, 85, 90]);
		const at = (elapsedSec: number) =>
			isWarmup({ elapsedSec, warmupSec, samples: s, thresholds });
		expect([0, 299, 300, 400].map(at)).toEqual([true, true, false, false]);
	});

	it("ends early when the mean of the last 3 samples reaches z2z3", () => {
		const s = samples([100, 118, 125, 130]); // t=40 mean(118,125,130)=124.3
		expect(warmupEndSec({ warmupSec, samples: s, thresholds })).toBe(40);
		expect(
			isWarmup({ elapsedSec: 40, warmupSec, samples: s, thresholds }),
		).toBe(false);
		expect(
			isWarmup({ elapsedSec: 39, warmupSec, samples: s, thresholds }),
		).toBe(true);
	});

	it("ignores a single noisy spike", () => {
		const s = samples([90, 90, 130]); // mean 103
		expect(
			isWarmup({ elapsedSec: 30, warmupSec, samples: s, thresholds }),
		).toBe(true);
	});

	it("latches off: HR dropping again does not restart warm-up", () => {
		const s = samples([125, 125, 125, 90, 90, 90]);
		expect(warmupEndSec({ warmupSec, samples: s, thresholds })).toBe(10);
		expect(
			isWarmup({ elapsedSec: 60, warmupSec, samples: s, thresholds }),
		).toBe(false);
	});

	it("uses the samples that exist when there are fewer than 3", () => {
		expect(
			isWarmup({
				elapsedSec: 10,
				warmupSec,
				samples: samples([121]),
				thresholds,
			}),
		).toBe(false);
		expect(
			isWarmup({ elapsedSec: 0, warmupSec, samples: [], thresholds }),
		).toBe(true);
	});

	it("warmupSec 0 means no warm-up", () => {
		expect(
			isWarmup({ elapsedSec: 0, warmupSec: 0, samples: [], thresholds }),
		).toBe(false);
	});

	it("does not average HR across a sample gap", () => {
		const withGap = [
			{ t: 0, hr: 105, speed: 4, incline: 0 },
			{ t: 10, hr: 125, speed: 4, incline: 0 },
			{ t: 20, hr: 125, speed: 4, incline: 0 },
			{ t: 100, hr: 119, speed: 4, incline: 0 },
			{ t: 110, hr: 119, speed: 4, incline: 0 },
		];
		expect(bandEntrySec(withGap, { z1z2: 120, z2z3: 140 })).toBeUndefined();
	});
});
