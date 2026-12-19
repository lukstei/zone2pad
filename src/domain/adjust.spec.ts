import { expect, it } from "vitest";
import { computeTarget, isHrGlitchActive } from "./adjust";
import type { Sample } from "./types";

// zone centre is 120, dead band +-5
const thresholds = { z1z2: 110, z2z3: 130 };
const current = { speed: 4, incline: 2 };
const samples = (hrs: number[], dt = 10): Sample[] =>
	hrs.map((hr, i) => ({ t: i * dt, hr, speed: 4, incline: 2 }));
const run = (hrs: number[], dt = 10) =>
	computeTarget({ history: samples(hrs, dt), current, thresholds });

it("steers flat HR to the centre of zone 2 and holds inside the dead band", () => {
	expect({
		farBelow: run([60, 60, 60]),
		below: run([105, 105, 105]),
		insideBelowBand: run([112, 112, 112]),
		centre: run([120, 120, 120]),
		bandEdge: run([124, 124, 124]),
		insideAboveBand: run([128, 128, 128]),
		above: run([150, 150, 150]),
	}).toMatchInlineSnapshot(`
		{
		  "above": {
		    "incline": 2,
		    "speed": 3.925,
		  },
		  "bandEdge": {
		    "incline": 2,
		    "speed": 4,
		  },
		  "below": {
		    "incline": 2,
		    "speed": 4.075,
		  },
		  "centre": {
		    "incline": 2,
		    "speed": 4,
		  },
		  "farBelow": {
		    "incline": 2,
		    "speed": 4.075,
		  },
		  "insideAboveBand": {
		    "incline": 2,
		    "speed": 3.955,
		  },
		  "insideBelowBand": {
		    "incline": 2,
		    "speed": 4.045,
		  },
		}
	`);
});

it("trims gently at the deadband edge instead of jumping", () => {
	// 0.5 bpm past the +-5 bpm deadband -> +-0.0075 km/h (not a +-0.044 km/h cliff)
	expect(run([114.5, 114.5, 114.5]).speed).toBeCloseTo(4.0075);
	expect(run([125.5, 125.5, 125.5]).speed).toBeCloseTo(3.9925);
});

it("uses the HR trend: rising HR below the zone is not chased, falling HR is anticipated", () => {
	// 100 -> 115 over 60 s = 0.25 bpm/s, predicted ~ 109 + 11 = 120: hold although HR is below zone 2
	expect(run([100, 103, 105, 108, 110, 112, 115])).toEqual(current);
	// mirror image: HR above zone is falling toward it, so speed is not lowered further
	expect(run([140, 137, 135, 132, 130, 128, 125]).speed).toBeGreaterThan(3.9);
	// falling HR inside the zone lowers nothing but raises speed early
	expect(run([125, 122, 119, 116, 113, 110, 107]).speed).toBeGreaterThan(4);
});

it("smooths over the recent window only", () => {
	// old spike at t=0 falls outside the windows; recent samples are at the centre
	expect(
		run(
			[180, 120, 120, 120, 120, 120, 120, 120, 120, 120, 120, 120, 120, 120],
			15,
		),
	).toEqual(current);
});

it("never returns negative speed and passes incline through", () => {
	expect(
		computeTarget({
			history: samples([200, 200]),
			current: { speed: 0.05, incline: 3.5 },
			thresholds,
		}),
	).toEqual({ speed: 0, incline: 3.5 });
});

it("rejects an empty history", () => {
	expect(() => computeTarget({ history: [], current, thresholds })).toThrow(
		"non-empty",
	);
});

it("holds speed on a sudden optical HR drop and excludes the glitch from slope on rebound", () => {
	// steady at zone centre (120), then sudden 25 bpm cadence-lock drop for 30 s, then rebound
	const pre = [120, 121, 119, 120, 120];
	const drop1 = [...pre, 95];
	const drop2 = [...drop1, 96];
	const drop3 = [...drop2, 95];
	expect(isHrGlitchActive(samples(drop1))).toBe(true);
	expect(isHrGlitchActive(samples(drop3))).toBe(true);
	expect(run(drop1)).toEqual(current);
	expect(run(drop3)).toEqual(current);

	// rebound back to 120: the glitch samples do not pull the mean down or skew the slope
	const recovered = [...drop3, 120, 121];
	expect(isHrGlitchActive(samples(recovered))).toBe(false);
	expect(run(recovered)).toEqual(current);
});

it("holds through a 2 min optical dropout and accepts a sustained lower HR after 180 s", () => {
	// last clean sample at t=20; the drop is held while t - 20 <= 180, accepted at t=210
	const sustained = [120, 120, 120, ...Array<number>(22).fill(100)];
	expect(isHrGlitchActive(samples(sustained.slice(0, 15)))).toBe(true);
	expect(isHrGlitchActive(samples(sustained.slice(0, 21)))).toBe(true);
	expect(run(sustained.slice(0, 21))).toEqual(current);
	expect(isHrGlitchActive(samples(sustained.slice(0, 22)))).toBe(false);
	// the accepted level is acted on once 30 s of it exist
	expect(run(sustained.slice(0, 24))).toEqual(current);
	expect(run(sustained).speed).toBeGreaterThan(current.speed);
});

it("does not read a noisy rebound after an accepted drop as rising HR", () => {
	// drop accepted as real after the hold, then the sensor recovers with 2-3 bpm noise
	const accepted = [
		...Array<number>(6).fill(120),
		...Array<number>(20).fill(95),
	];
	expect(run([...accepted, 118, 121])).toEqual(current);
	expect(run([...accepted, 118, 121, 119, 122])).toEqual(current);
});

it("ignores a single upward spike and its fall-back", () => {
	const steady = Array<number>(8).fill(120);
	expect(run([...steady, 136])).toEqual(current);
	expect(run([...steady, 136, 120])).toEqual(current);
});

it("does not judge a reading after a recording gap against the stale pre-gap baseline", () => {
	const withGap: Sample[] = [
		{ t: 0, hr: 120, speed: 4, incline: 2 },
		{ t: 10, hr: 120, speed: 4, incline: 2 },
		{ t: 20, hr: 120, speed: 4, incline: 2 },
		{ t: 100, hr: 90, speed: 4, incline: 2 },
	];
	expect(isHrGlitchActive(withGap)).toBe(false);
});
