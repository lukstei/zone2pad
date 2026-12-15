import { describe, expect, it } from "vitest";
import {
	averageHr,
	indexDriftPct,
	netIndex,
	progressByGroup,
	sessionProgressSamples,
	sessionSteadySamples,
	timeInZone2Sec,
} from "./selectors";
import type { FinishedSession } from "./sessionStore";

const at = (t: number, hr: number) => ({ t, hr, speed: 4, incline: 0 });

describe("timeInZone2Sec", () => {
	it("counts intervals ending in zone 2, bounds inclusive", () => {
		const thresholds = { z1z2: 110, z2z3: 130 };
		const samples = [
			at(0, 90),
			at(10, 110),
			at(20, 130),
			at(30, 131),
			at(45, 120),
		];
		expect(timeInZone2Sec(samples, thresholds)).toBe(10 + 10 + 15);
	});
});

const calibration = { zoneThresholds: { z1z2: 110, z2z3: 130 }, restingHr: 60 };

/** 20 min session, samples every 5 min; hr 120 and the given speed throughout */
function flatSession(
	startedAt: number,
	incline: number,
	speed: number,
	overrides: Partial<FinishedSession> = {},
): FinishedSession {
	return {
		workout: {
			id: "w",
			durationSec: 1200,
			startSpeed: 3,
			incline,
			warmupSec: 0,
		},
		calibration,
		startedAt,
		endedAt: startedAt + 1200_000,
		samples: [0, 300, 600, 900, 1200].map((t) => ({
			t,
			hr: 120,
			speed,
			incline,
		})),
		...overrides,
	};
}

describe("netIndex", () => {
	it("is speed over the HR rise above the session's resting HR, times 100", () => {
		expect(netIndex(flatSession(1, 0, 4))).toBeCloseTo((4 / 60) * 100);
		const other = { ...calibration, restingHr: 70 };
		expect(netIndex(flatSession(1, 0, 4, { calibration: other }))).toBeCloseTo(
			(4 / 50) * 100,
		);
	});

	it("is undefined with too little data or no HR rise", () => {
		const s = flatSession(1, 0, 4);
		expect(netIndex({ ...s, samples: s.samples.slice(0, 2) })).toBeUndefined();
		const high = { ...calibration, restingHr: 120 };
		expect(netIndex({ ...s, calibration: high })).toBeUndefined();
	});
});

describe("indexDriftPct", () => {
	const run = (
		speeds: number[],
		hrs: number[] = [120, 120, 120, 120, 120],
	) => ({
		...flatSession(1, 0, 4),
		workout: { ...flatSession(1, 0, 4).workout, warmupSec: 300 },
		samples: [0, 300, 600, 900, 1200].map((t, i) => ({
			t,
			hr: hrs[i] ?? 0,
			speed: speeds[i] ?? 0,
			incline: 0,
		})),
	});

	it("compares the net index of the halves after warm-up at constant HR", () => {
		// progress part 300..1200 -> halves 300..750 and 750..1200; 750 splits the 600..900 interval
		const drift = indexDriftPct(run([9, 9, 4, 3, 3]));
		const first = (300 * 4 + 150 * 3) / 450;
		expect(drift).toBeCloseTo(((first - 3) / first) * 100);
	});

	it("does not count a speed drop that is matched by a lower HR", () => {
		// speed 5 -> 4 while HR rises 60 -> 48 above rest: same speed per HR rise
		const hrs = [120, 120, 120, 108, 108];
		expect(indexDriftPct(run([5, 5, 5, 4, 4], hrs))).toBeCloseTo(0);
	});

	it("is 0 for constant speed and undefined with too little data", () => {
		expect(indexDriftPct(run([4, 4, 4, 4, 4]))).toBeCloseTo(0);
		expect(
			indexDriftPct({
				...run([4, 4, 4, 4, 4]),
				samples: run([4, 4, 4, 4, 4]).samples.slice(0, 2),
			}),
		).toBeUndefined();
	});

	it("starts only once HR reached zone 2, but leaves average HR and zone-2 time alone", () => {
		// z1z2 = 110: HR is 90 until t=600, so the lagging first part is excluded
		const s = run([4, 4, 4, 4, 4], [90, 90, 90, 120, 120]);
		const long = {
			...s,
			samples: [0, 300, 600, 900, 1200, 1500, 1800].map((t) => ({
				t,
				hr: t < 600 ? 90 : 120,
				speed: 4,
				incline: 0,
			})),
		};
		expect(sessionProgressSamples(long)[0]?.t).toBe(900);
		expect(sessionSteadySamples(long)[0]?.t).toBe(300);
		expect(netIndex(long)).toBeCloseTo((4 / 60) * 100);
		const never = {
			...long,
			samples: long.samples.map((x) => ({ ...x, hr: 90 })),
		};
		expect(netIndex(never)).toBeUndefined();
		expect(indexDriftPct(never)).toBeUndefined();
	});
});

describe("progressByGroup", () => {
	it("groups chronologically by incline and calibration, dropping short sessions", () => {
		const short = { ...flatSession(5, 2, 9) };
		short.samples = short.samples.slice(0, 2);
		const rebased = { ...calibration, restingHr: 70 };
		const groups = progressByGroup([
			flatSession(30, 2, 5),
			flatSession(10, 2, 4),
			flatSession(20, 0, 3),
			flatSession(40, 2, 5, { calibration: rebased }),
			short,
		]);
		expect(
			groups.map((g) => [g.incline, g.calibration.restingHr, g.points.length]),
		).toEqual([
			[2, 60, 2],
			[0, 60, 1],
			[2, 70, 1],
		]);
		expect(groups[0]?.points.map((p) => p.startedAt)).toEqual([10, 30]);
	});

	it("rolling is the mean index of the last 5 sessions", () => {
		const sessions = [1, 2, 3, 4, 5, 6].map((speed) =>
			flatSession(speed, 0, speed),
		);
		const points = progressByGroup(sessions)[0]?.points ?? [];
		const index = (speed: number) => (speed / 60) * 100;
		expect(points[0]?.rolling).toBeCloseTo(index(1));
		expect(points[5]?.rolling).toBeCloseTo(
			(index(2) + index(3) + index(4) + index(5) + index(6)) / 5,
		);
	});
});

describe("HR dropout handling", () => {
	// a 1-sample optical dropout to 91 at t=1500, as seen in the first real workout
	const session = (): FinishedSession => {
		const s = flatSession(1, 0, 4);
		return {
			...s,
			workout: { ...s.workout, durationSec: 3600, warmupSec: 300 },
			samples: Array.from({ length: 31 }, (_, i) => i * 120).map((t) => ({
				t,
				hr: t === 1500 ? 91 : 128,
				speed: 4,
				incline: 0,
			})),
		};
	};

	it("keeps the dropout out of time in zone, average HR and net index", () => {
		const s = session();
		const steady = sessionSteadySamples(s);
		expect(steady.some((x) => x.hr === 91)).toBe(false);
		expect(steady[0]?.t).toBe(360);
		expect(averageHr(steady)).toBe(128);
		expect(timeInZone2Sec(steady, calibration.zoneThresholds)).toBe(3600 - 360);
		expect(netIndex(s)).toBeCloseTo((4 / 68) * 100);
	});
});
