import { describe, expect, it } from "vitest";
import {
	averageHr,
	distanceKm,
	indexDriftPct,
	netIndex,
	progressByGroup,
	progressBySession,
	sessionProgressSamples,
	sessionSteadySamples,
	timeInZone2Sec,
} from "./selectors";
import type { FinishedSession } from "./sessionStore";

const at = (t: number, hr: number, speed = 4) => ({
	t,
	hr,
	speed,
	incline: 0,
});

/** Samples every 10 s, like the runner produces. */
const dense = (
	durationSec: number,
	value: (t: number) => { hr: number; speed?: number },
) =>
	Array.from({ length: durationSec / 10 + 1 }, (_, i) => {
		const t = i * 10;
		const sample = value(t);
		return { t, hr: sample.hr, speed: sample.speed ?? 4, incline: 0 };
	});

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

const calibration = {
	zoneThresholds: { z1z2: 110, z2z3: 130 },
	restingHr: 60,
};

/** 20 min session with 10 s samples; hr 120 and the given speed throughout */
function flatSession(
	startedAt: number,
	incline: number,
	speed: number,
	overrides: Partial<FinishedSession> = {},
): FinishedSession {
	const durationSec = 1200;
	return {
		workout: {
			id: "w",
			durationSec,
			startSpeed: 3,
			incline,
			warmupSec: 0,
		},
		calibration,
		startedAt,
		endedAt: startedAt + durationSec * 1000,
		samples: dense(durationSec, () => ({ hr: 120, speed })),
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
	const run = (value: (t: number) => { hr: number; speed: number }) => ({
		...flatSession(1, 0, 4),
		workout: { ...flatSession(1, 0, 4).workout, warmupSec: 300 },
		samples: dense(1200, value),
	});

	it("compares the net index of the halves after warm-up at constant HR", () => {
		// progress 300..1200 -> halves 300..750 and 750..1200
		const drift = indexDriftPct(
			run((t) => (t <= 750 ? { hr: 120, speed: 5 } : { hr: 120, speed: 3 })),
		);
		// first 5/60, second 3/60 -> 40 % lower
		expect(drift).toBeCloseTo(40);
	});

	it("does not count a speed drop that is matched by a lower HR", () => {
		// 5 km/h at 120 bpm and 4.5 km/h at 114 bpm have the same speed per HR rise
		const drift = indexDriftPct(
			run((t) => (t <= 750 ? { hr: 120, speed: 5 } : { hr: 114, speed: 4.5 })),
		);
		expect(drift).toBeCloseTo(0);
	});

	it("is 0 for constant speed and undefined with too little data", () => {
		const constant = run(() => ({ hr: 120, speed: 4 }));
		expect(indexDriftPct(constant)).toBeCloseTo(0);
		expect(
			indexDriftPct({ ...constant, samples: constant.samples.slice(0, 2) }),
		).toBeUndefined();
	});

	it("starts only once HR reached zone 2, but leaves average HR and zone-2 time alone", () => {
		// z1z2 = 110: HR is 90 until t=600, so the lagging first part is excluded
		const long: FinishedSession = {
			...flatSession(1, 0, 4),
			workout: {
				...flatSession(1, 0, 4).workout,
				durationSec: 1800,
				warmupSec: 300,
			},
			samples: dense(1800, (t) => ({
				hr: t < 600 ? 90 : 120,
				speed: 4,
			})),
		};
		expect(sessionProgressSamples(long)[0]?.t).toBe(610);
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

describe("progress exclusions", () => {
	it("excludes sessions under 70 % of the longest measured progress in their group", () => {
		const full = flatSession(0, 0, 4);
		const atThreshold = {
			...flatSession(10, 0, 4),
			samples: full.samples.slice(0, 86), // 850 s of 1200 s
		};
		const tooShort = {
			...flatSession(20, 0, 4),
			samples: full.samples.slice(0, 81), // 800 s, below 70 % of 1200 s
		};
		expect(
			progressByGroup([full, atThreshold, tooShort])[0]?.points.map(
				(p) => p.startedAt,
			),
		).toEqual([0, 10]);
		const results = progressBySession([full, atThreshold, tooShort]);
		expect(results.get(10)?.exclusions).toEqual([]);
		expect(results.get(20)?.exclusions).toEqual(["short"]);
		expect(results.get(20)?.index).toBeUndefined();
	});

	it("excludes a session with too many HR glitches", () => {
		const full = flatSession(1, 0, 4);
		const noisy = {
			...full,
			samples: full.samples.map((s, i) =>
				i > 0 && i % 12 === 0 ? { ...s, hr: 80 } : s,
			),
		};
		const result = progressBySession([noisy]).get(1);
		expect(result?.exclusions).toEqual(["hr-signal"]);
		expect(result?.index).toBeUndefined();
		expect(progressByGroup([noisy])).toEqual([]);
	});

	it("excludes a session with too many missing intervals", () => {
		const full = flatSession(1, 0, 4);
		const gapped = {
			...full,
			samples: full.samples.filter((s) => s.t <= 600 || s.t >= 900),
		};
		const result = progressBySession([gapped]).get(1);
		expect(result?.exclusions).toEqual(["gaps"]);
		expect(result?.measuredSec).toBe(900);
		expect(result?.index).toBeUndefined();
	});
});

describe("sample gaps", () => {
	it("does not weight distance, zone time or net index across a gap", () => {
		const samples = [
			...Array.from({ length: 61 }, (_, i) => at(i * 10, 120, 4)),
			...Array.from({ length: 51 }, (_, i) => at(700 + i * 10, 130, 5)),
		];
		const gapped: FinishedSession = {
			...flatSession(1, 0, 4),
			samples,
		};
		const avgSpeed = (4 * 600 + 5 * 500) / 1100;
		const avgHr = (120 * 600 + 130 * 500) / 1100;
		expect(distanceKm(samples)).toBeCloseTo((4 * 600 + 5 * 500) / 3600);
		expect(timeInZone2Sec(samples, calibration.zoneThresholds)).toBe(1100);
		expect(netIndex(gapped)).toBeCloseTo((avgSpeed / (avgHr - 60)) * 100);
	});
});

describe("HR dropout handling", () => {
	// a 1-sample optical dropout to 91 at t=1500, as seen in the first real workout
	const session = (): FinishedSession => ({
		...flatSession(1, 0, 4),
		workout: {
			...flatSession(1, 0, 4).workout,
			durationSec: 3600,
			warmupSec: 300,
		},
		samples: dense(3600, (t) => ({ hr: t === 1500 ? 91 : 128, speed: 4 })),
	});

	it("keeps the dropout out of time in zone, average HR and net index", () => {
		const s = session();
		const steady = sessionSteadySamples(s);
		expect(steady.some((x) => x.hr === 91)).toBe(false);
		expect(steady[0]?.t).toBe(300);
		expect(averageHr(steady)).toBe(128);
		expect(timeInZone2Sec(steady, calibration.zoneThresholds)).toBe(3300);
		expect(netIndex(s)).toBeCloseTo((4 / 68) * 100);
	});
});
