import { describe, expect, it } from "vitest";
import { WalkingPadController } from "../controller/WalkingPadController";
import { MockHrm } from "../devices/mock/mockHrm";
import { MockWalkingPad } from "../devices/mock/mockWalkingPad";
import { warmupEndSec } from "../domain/warmup";
import { memoryStorage } from "../testing/memoryStorage";
import { createHistoryStore } from "./historyStore";
import { createSessionRunner } from "./sessionRunner";
import { createSessionStore } from "./sessionStore";
import { createSettingsStore } from "./settingsStore";

/**
 * Closed-loop test: the real runner + controller + mock devices run 30 simulated minutes
 * on a manual clock. It validates the controller against OUR mock plant, not a real body.
 */

const thresholds = { z1z2: 110, z2z3: 125 };
const DURATION_SEC = 1800;
const WARMUP_SEC = 300;
/** Control gets this long after warm-up to converge before the zone-time assertion applies. */
const SETTLE_SEC = 480;
const SEEDS = [1, 2, 3, 4, 5];

function mulberry32(seed: number) {
	let a = seed;
	return () => {
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

async function simulate(input: {
	timeConstantSec: number;
	seed: number;
	startSpeed: number;
	incline: number;
	/** simulates closing the tab at `atSec` and reopening it `closedSec` later over the same storage */
	reload?: { atSec: number; closedSec: number };
	/** injects a sudden optical HR drop between fromSec and toSec inclusive */
	hrmGlitch?: { fromSec: number; toSec: number; hr: number };
}) {
	let nowMs = 0;
	const clock = () => nowMs;
	const store = memoryStorage();
	const errors: unknown[] = [];
	const tasks: { fn: () => void; ms: number; active: boolean }[] = [];
	const rng = mulberry32(input.seed);

	/** everything the page builds on load, so a reload is a second call */
	function build() {
		const pad = new MockWalkingPad(clock, store, "pad");
		const hrm = new MockHrm(
			pad,
			input.timeConstantSec,
			clock,
			rng,
			store,
			"hrm",
		);
		const controller = new WalkingPadController(pad, { speed: 0, incline: 0 });
		const settings = createSettingsStore(store);
		settings.actions.configure({ zoneThresholds: thresholds, restingHr: 57 });
		const session = createSessionStore(store);
		const history = createHistoryStore(store);
		const glitch = input.hrmGlitch;
		const runner = createSessionRunner({
			pad,
			hrm,
			controller,
			updateDevices: () => {
				pad.update();
				hrm.update();
				const sec = nowMs / 1000;
				if (glitch && sec >= glitch.fromSec && sec <= glitch.toSec) {
					Object.defineProperty(hrm, "state", {
						configurable: true,
						get: () => ({
							connection: { status: "connected" },
							reading: { status: "ok", hr: glitch.hr },
						}),
					});
				} else {
					Reflect.deleteProperty(hrm, "state");
				}
			},
			settings,
			session,
			history,
			saveToHistory: () => true,
			clock,
			every: (fn, ms) => {
				const task = { fn, ms, active: true };
				tasks.push(task);
				return () => {
					task.active = false;
				};
			},
			onError: (e) => errors.push(e),
		});
		return { session, runner };
	}

	let app = build();
	await app.runner.startSession({
		id: "w",
		durationSec: DURATION_SEC,
		startSpeed: input.startSpeed,
		incline: input.incline,
		warmupSec: WARMUP_SEC,
	});
	for (let sec = 1; sec <= DURATION_SEC; sec++) {
		nowMs = sec * 1000;
		if (input.reload?.atSec === sec) {
			for (const task of tasks) task.active = false;
		}
		if (input.reload && sec === input.reload.atSec + input.reload.closedSec) {
			app = build();
			await app.runner.resume();
		}
		for (const task of tasks) {
			if (task.active && nowMs % task.ms === 0) task.fn();
		}
		// let the runner's promise chains (guarded tasks) settle before the next second
		await new Promise((resolve) => setImmediate(resolve));
	}
	expect(errors).toEqual([]);
	const finished = app.session.state;
	if (finished.status !== "finished") throw new Error("session did not finish");
	const { samples } = finished;
	const controlStart = warmupEndSec({
		warmupSec: WARMUP_SEC,
		samples,
		thresholds,
	});
	const control = samples.filter((s) => s.t >= controlStart);
	const settled = control.filter((s) => s.t >= controlStart + SETTLE_SEC);
	const inZone = (hr: number) => hr >= thresholds.z1z2 && hr <= thresholds.z2z3;
	const lateSpeeds = samples
		.filter((s) => s.t >= DURATION_SEC - 600)
		.map((s) => s.speed);
	return {
		samples,
		controlStart,
		maxHr: Math.max(...control.map((s) => s.hr)),
		maxSpeed: Math.max(...control.map((s) => s.speed)),
		settledInZone: settled.filter((s) => inZone(s.hr)).length / settled.length,
		lateSpeedRange: Math.max(...lateSpeeds) - Math.min(...lateSpeeds),
	};
}

describe("closed loop: controller vs mock plant", () => {
	// startSpeed 2 gives a steady HR of 94, below zone 2, so the controller must raise speed
	const cases = [40, 60].flatMap((timeConstantSec) =>
		SEEDS.map((seed) => ({ timeConstantSec, seed })),
	);

	it.each(cases)(
		"tc=$timeConstantSec s seed=$seed stays in zone 2 without overshoot",
		async (c) => {
			const r = await simulate({ ...c, startSpeed: 2, incline: 0 });
			expect(r.controlStart).toBe(WARMUP_SEC);
			expect(r.maxHr).toBeLessThanOrEqual(thresholds.z2z3 + 5);
			expect(r.settledInZone).toBeGreaterThanOrEqual(0.8);
			expect(r.lateSpeedRange).toBeLessThanOrEqual(0.5);
		},
	);

	// 5 % adds 7.5 bpm to steady HR; the incline ramps at 0.2 %/s (25 s), inside the warm-up
	it.each(cases)(
		"incline 5 %: tc=$timeConstantSec s seed=$seed stays in zone 2 without overshoot",
		async (c) => {
			const r = await simulate({ ...c, startSpeed: 2, incline: 5 });
			expect(r.controlStart).toBe(WARMUP_SEC);
			expect(r.maxHr).toBeLessThanOrEqual(thresholds.z2z3 + 5);
			expect(r.settledInZone).toBeGreaterThanOrEqual(0.8);
			expect(r.lateSpeedRange).toBeLessThanOrEqual(0.5);
		},
	);

	it("a reload mid-session (minute 12, tab closed for 20 s) keeps the same HR bounds", async () => {
		const r = await simulate({
			timeConstantSec: 40,
			seed: 1,
			startSpeed: 2,
			incline: 0,
			reload: { atSec: 720, closedSec: 20 },
		});
		const ts = r.samples.map((s) => s.t);
		expect(ts).toContain(710);
		expect(ts).not.toContain(720);
		expect(ts).not.toContain(730);
		expect(ts).toContain(740);
		expect(r.maxHr).toBeLessThanOrEqual(thresholds.z2z3 + 5);
		expect(r.settledInZone).toBeGreaterThanOrEqual(0.8);
		expect(r.lateSpeedRange).toBeLessThanOrEqual(0.5);
	});

	it("hands control over early when HR reaches the top of zone 2 during warm-up", async () => {
		// startSpeed 5 -> steady HR 130 > z2z3, reached well before the 300 s warm-up ends
		const r = await simulate({
			timeConstantSec: 40,
			seed: 1,
			startSpeed: 5,
			incline: 0,
		});
		expect(r.controlStart).toBeLessThan(WARMUP_SEC);
		expect(r.maxHr).toBeLessThanOrEqual(thresholds.z2z3 + 10);
		expect(r.settledInZone).toBeGreaterThanOrEqual(0.8);
		expect(r.lateSpeedRange).toBeLessThanOrEqual(0.5);
	});

	it("matches the trajectory snapshot (every 60 s)", async () => {
		const r = await simulate({
			timeConstantSec: 40,
			seed: 1,
			startSpeed: 2,
			incline: 0,
		});
		const rows = r.samples
			.filter((s) => s.t % 60 === 0)
			.map((s) => `${s.t}s hr=${s.hr.toFixed(0)} speed=${s.speed.toFixed(2)}`);
		expect(rows).toMatchSnapshot();
	});

	it("ignores a 30 s optical HR drop without spiking belt speed", async () => {
		const clean = await simulate({
			timeConstantSec: 40,
			seed: 1,
			startSpeed: 2,
			incline: 0,
		});
		const glitched = await simulate({
			timeConstantSec: 40,
			seed: 1,
			startSpeed: 2,
			incline: 0,
			hrmGlitch: { fromSec: 900, toSec: 920, hr: 90 },
		});
		const speedAt = (samples: typeof clean.samples, t: number) =>
			samples.find((s) => s.t === t)?.speed;
		expect(speedAt(glitched.samples, 930)).toBe(speedAt(clean.samples, 930));
		expect(glitched.maxHr).toBeLessThanOrEqual(thresholds.z2z3 + 5);
	});

	// real smartwatch dropout seen 2026-11-30: ~2.5 min at ~90 bpm, then straight back
	it("rides out a 150 s optical HR dropout without changing belt speed", async () => {
		const glitched = await simulate({
			timeConstantSec: 40,
			seed: 1,
			startSpeed: 2,
			incline: 0,
			hrmGlitch: { fromSec: 900, toSec: 1050, hr: 90 },
		});
		const speedAt = (samples: typeof glitched.samples, t: number) =>
			samples.find((s) => s.t === t)?.speed;
		expect(speedAt(glitched.samples, 1050)).toBe(
			speedAt(glitched.samples, 890),
		);
		expect(speedAt(glitched.samples, 1060)).toBe(
			speedAt(glitched.samples, 890),
		);
		expect(glitched.maxHr).toBeLessThanOrEqual(thresholds.z2z3 + 5);
	});
});
