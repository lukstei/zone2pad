import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WalkingPadController } from "../controller/WalkingPadController";
import { MockHrm } from "../devices/mock/mockHrm";
import { MockWalkingPad } from "../devices/mock/mockWalkingPad";
import { MAX_INCLINE_ACCEL } from "../domain/constants";
import { memoryStorage } from "../testing/memoryStorage";
import { createHistoryStore } from "./historyStore";
import { createSessionRunner } from "./sessionRunner";
import { createSessionStore } from "./sessionStore";
import { createSettingsStore } from "./settingsStore";

const workout = {
	id: "w",
	durationSec: 25,
	startSpeed: 4,
	incline: 0,
	warmupSec: 0,
};

const ACTIVE_KEY = "walkingpad.activeSession";

/** `store` is shared to model a page reload: a second setup over the same store restores everything. */
function setup(
	configured: boolean,
	thresholds = { z1z2: 100, z2z3: 120 },
	store = memoryStorage(),
	saveToHistory = () => true,
) {
	const pad = new MockWalkingPad(Date.now, store, "pad");
	const hrm = new MockHrm(pad, 40, Date.now, () => 0.5, store, "hrm");
	const controller = new WalkingPadController(pad, { speed: 0, incline: 0 });
	const settings = createSettingsStore(store);
	if (configured) {
		settings.actions.configure({ zoneThresholds: thresholds, restingHr: 20 });
	}
	const session = createSessionStore(store);
	const history = createHistoryStore(store);
	const errors: unknown[] = [];
	const cancels: (() => void)[] = [];
	const runner = createSessionRunner({
		pad,
		hrm,
		controller,
		updateDevices: () => {
			pad.update();
			hrm.update();
		},
		settings,
		session,
		history,
		saveToHistory,
		clock: Date.now,
		every: (fn, ms) => {
			const id = setInterval(fn, ms);
			const cancel = () => clearInterval(id);
			cancels.push(cancel);
			return cancel;
		},
		onError: (e) => errors.push(e),
	});
	/** closes the "tab": its loops stop, the devices and storage live on */
	const close = () => {
		for (const cancel of cancels) cancel();
	};
	return {
		pad,
		hrm,
		controller,
		settings,
		session,
		history,
		runner,
		errors,
		store,
		close,
	};
}

beforeEach(() => {
	vi.useFakeTimers();
});
afterEach(() => {
	vi.useRealTimers();
});

it("blocks start while thresholds are unconfigured", async () => {
	const { runner, session, pad } = setup(false);
	await expect(runner.startSession(workout)).rejects.toThrow("not configured");
	expect(session.state).toEqual({ status: "idle" });
	expect(pad.state.belt).toEqual({ status: "stopped" });
});

it("samples every 10 s, raises the target when HR is below zone 2 and ramps every second", async () => {
	const { runner, session, controller } = setup(true);
	await runner.startSession(workout);
	expect(controller.state.targetSpeed).toBe(4);
	await vi.advanceTimersByTimeAsync(9000);
	expect(session.state).toMatchObject({ status: "running", samples: [] });
	// ramp: 0.1 km/h per second
	expect(controller.state.speed).toBeCloseTo(0.9);
	await vi.advanceTimersByTimeAsync(1000);
	expect(session.state).toMatchObject({
		status: "running",
		samples: [{ t: 10 }],
	});
	// HR (~70-80 bpm) is below z1z2=100, so the target rises by the max step
	expect(controller.state.targetSpeed).toBe(4.075);
});

it("holds the target when HR is lost and records no sample", async () => {
	const { runner, session, controller, hrm } = setup(true);
	await runner.startSession(workout);
	hrm.setDropout(true);
	await vi.advanceTimersByTimeAsync(20_000);
	expect(session.state).toMatchObject({ status: "running", samples: [] });
	expect(controller.state.targetSpeed).toBe(4);
	expect(controller.state.speed).toBeCloseTo(2);
});

it("finishes at the workout duration, saves to history and keeps the belt running", async () => {
	const { runner, session, history, pad, errors } = setup(true);
	await runner.startSession(workout);
	await vi.advanceTimersByTimeAsync(26_000);
	expect(session.state.status).toBe("finished");
	expect(pad.state.belt.status).toBe("running");
	expect(history.state).toHaveLength(1);
	expect(history.state[0]?.samples).toHaveLength(2);
	await vi.advanceTimersByTimeAsync(30_000);
	expect(history.state).toHaveLength(1);
	expect(errors).toEqual([]);
});

it("stopSession saves a partial session; a stop on a disconnected pad surfaces with cause", async () => {
	const { runner, history, pad } = setup(true);
	await runner.startSession(workout);
	await vi.advanceTimersByTimeAsync(3000);
	await pad.disconnect();
	await expect(runner.stopSession()).rejects.toThrow(
		"walking pad command failed",
	);
	expect(history.state).toHaveLength(1);
});

it("the controller does nothing while the pad or the HRM is disconnected", async () => {
	const long = { ...workout, durationSec: 3600 };
	const { runner, session, controller, pad, hrm, errors } = setup(true);
	await runner.startSession(long);
	await vi.advanceTimersByTimeAsync(20_000);
	const speed = controller.state.speed;
	const sampleCount = () =>
		session.state.status === "running" ? session.state.samples.length : -1;
	const samples = sampleCount();

	await hrm.disconnect();
	await vi.advanceTimersByTimeAsync(30_000);
	expect(controller.state.speed).toBe(speed);
	expect(sampleCount()).toBe(samples);

	await hrm.connect();
	await pad.disconnect();
	await vi.advanceTimersByTimeAsync(30_000);
	expect(controller.state.speed).toBe(speed);
	expect(sampleCount()).toBe(samples);
	expect(errors).toEqual([]);
});

it("rejects an invalid warm-up", async () => {
	const { runner } = setup(true);
	await expect(
		runner.startSession({ ...workout, warmupSec: 25 }),
	).rejects.toThrow("warmupSec");
	await expect(
		runner.startSession({ ...workout, warmupSec: -1 }),
	).rejects.toThrow("warmupSec");
});

it("records samples but holds the target during warm-up, then adjusts", async () => {
	const { runner, session, controller } = setup(true);
	await runner.startSession({ ...workout, warmupSec: 15 });
	await vi.advanceTimersByTimeAsync(10_000);
	expect(session.state).toMatchObject({ samples: [{ t: 10 }] });
	expect(controller.state.targetSpeed).toBe(4);
	await vi.advanceTimersByTimeAsync(10_000);
	expect(session.state).toMatchObject({ samples: [{ t: 10 }, { t: 20 }] });
	expect(controller.state.targetSpeed).toBe(4.075);
});

it("hands control over as soon as HR reaches the top of zone 2", async () => {
	// mock HR (~70-80 bpm) is above z2z3=60, so warm-up ends at the first sample
	const { runner, controller } = setup(true, { z1z2: 30, z2z3: 60 });
	await runner.startSession({ ...workout, warmupSec: 15 });
	await vi.advanceTimersByTimeAsync(10_000);
	expect(controller.state.targetSpeed).toBe(3.925);
});

it("holds the target when HR is lost during warm-up", async () => {
	const { runner, session, controller, hrm } = setup(true);
	await runner.startSession({ ...workout, warmupSec: 15 });
	hrm.setDropout(true);
	await vi.advanceTimersByTimeAsync(20_000);
	expect(session.state).toMatchObject({ samples: [] });
	expect(controller.state.targetSpeed).toBe(4);
});

it("targets the workout incline and the pad ramps to it at the incline accel limit", async () => {
	const { runner, controller, pad } = setup(true);
	await runner.startSession({ ...workout, durationSec: 600, incline: 12 });
	expect(controller.state.targetIncline).toBe(12);
	await vi.advanceTimersByTimeAsync(21_000);
	expect(pad.state.incline).toBeCloseTo(20 * MAX_INCLINE_ACCEL);
});

it("stop and finish clear the active session key", async () => {
	const a = setup(true);
	await a.runner.startSession(workout);
	await vi.advanceTimersByTimeAsync(10_000);
	expect(a.store.getItem(ACTIVE_KEY)).not.toBeNull();
	await a.runner.stopSession();
	expect(a.store.getItem(ACTIVE_KEY)).toBeNull();

	const b = setup(true);
	await b.runner.startSession(workout);
	await vi.advanceTimersByTimeAsync(26_000);
	expect(b.session.state.status).toBe("finished");
	expect(b.store.getItem(ACTIVE_KEY)).toBeNull();
});

it("resume rejects when no session is running", async () => {
	await expect(setup(true).runner.resume()).rejects.toThrow(
		"no running session",
	);
});

it("resumes a restored session: samples kept, loops continue, HR does not collapse", async () => {
	const long = { ...workout, durationSec: 3600 };
	const a = setup(true);
	await a.runner.startSession(long);
	await vi.advanceTimersByTimeAsync(300_000);
	const samples =
		a.session.state.status === "running" ? a.session.state.samples : [];
	expect(samples).toHaveLength(30);
	const lastT = samples[samples.length - 1]?.t ?? 0;
	a.close();
	await vi.advanceTimersByTimeAsync(20_000);

	const b = setup(true, undefined, a.store);
	expect(b.session.state).toMatchObject({ status: "running", samples });
	await b.runner.resume();
	expect(b.controller.state.targetIncline).toBe(long.incline);
	expect(b.controller.state.speed).toBe(
		b.pad.state.belt.status === "running" ? b.pad.state.belt.speed : -1,
	);
	await vi.advanceTimersByTimeAsync(10_000);
	const resumed =
		b.session.state.status === "running" ? b.session.state.samples : [];
	expect(resumed).toHaveLength(31);
	const next = resumed[30];
	expect(next?.t).toBeGreaterThan(lastT);
	// the restored HRM kept its state; a fresh one would read the resting 70 bpm
	expect(next?.hr).toBeGreaterThan(100);
	expect(b.errors).toEqual([]);
});

it("snapshots the calibration at start; later settings edits do not touch the session", async () => {
	const a = setup(true);
	await a.runner.startSession(workout);
	const snapshot = { zoneThresholds: { z1z2: 100, z2z3: 120 }, restingHr: 20 };
	expect(a.session.state).toMatchObject({ calibration: snapshot });
	a.settings.actions.configure({
		zoneThresholds: { z1z2: 90, z2z3: 110 },
		restingHr: 50,
	});
	a.runner.pauseSession();
	a.runner.unpauseSession();
	await a.runner.stopSession();
	expect(a.history.state[0]?.calibration).toEqual(snapshot);
});

it("a session that expired while closed finishes at its planned end", async () => {
	const short = { ...workout, durationSec: 600 };
	const a = setup(true);
	await a.runner.startSession(short);
	const startedAt = Date.now();
	await vi.advanceTimersByTimeAsync(100_000);
	a.close();
	await vi.advanceTimersByTimeAsync(1_000_000);

	const b = setup(true, undefined, a.store);
	await b.runner.resume();
	expect(b.session.state.status).toBe("finished");
	expect(b.history.state).toHaveLength(1);
	expect(b.history.state[0]?.endedAt).toBe(startedAt + 600_000);
	expect(b.store.getItem(ACTIVE_KEY)).toBeNull();
	expect(b.pad.state.belt.status).toBe("running");
	expect(createHistoryStore(b.store).state).toHaveLength(1);
});

it("adopts stopped pad incline on startSession so stale controller incline is not ramped", async () => {
	const { runner, controller, pad } = setup(true);
	controller.adopt({ speed: 0, incline: 6 });
	const sentInclines: number[] = [];
	const origSetIncline = pad.setTargetIncline.bind(pad);
	pad.setTargetIncline = async (pct) => {
		sentInclines.push(pct);
		return origSetIncline(pct);
	};
	await runner.startSession({ ...workout, incline: 0 });
	await vi.advanceTimersByTimeAsync(2000);
	expect(controller.state.incline).toBe(0);
	expect(sentInclines).toEqual([]);
});

it("resume does not restart a stopped belt and sends no pad commands until it runs", async () => {
	const { runner, pad, controller, errors } = setup(true);
	await runner.startSession({ ...workout, durationSec: 600 });
	await pad.stop();
	let started = false;
	const origStart = pad.start.bind(pad);
	pad.start = async () => {
		started = true;
		return origStart();
	};
	await runner.resume();
	await vi.advanceTimersByTimeAsync(30_000);
	expect(started).toBe(false);
	expect(pad.state.belt).toEqual({ status: "stopped" });
	expect(controller.state.speed).toBe(0);
	expect(errors).toEqual([]);
});

it("pause freezes timer, sampling and control; resume continues without a gap", async () => {
	const { runner, session, controller } = setup(true);
	await runner.startSession({ ...workout, durationSec: 600 });
	await vi.advanceTimersByTimeAsync(10_000);
	runner.pauseSession();
	const paused = session.state;
	const speed = controller.state.speed;
	await vi.advanceTimersByTimeAsync(60_000);
	expect(session.state).toEqual(paused);
	expect(controller.state.speed).toBe(speed);
	runner.unpauseSession();
	await vi.advanceTimersByTimeAsync(10_000);
	expect(session.state).toMatchObject({
		status: "running",
		samples: [{ t: 10 }, { t: 20 }],
	});
});

it("stopping while paused ends the session at the pause", async () => {
	const { runner, history } = setup(true);
	await runner.startSession({ ...workout, durationSec: 600 });
	await vi.advanceTimersByTimeAsync(10_000);
	runner.pauseSession();
	const pausedAt = Date.now();
	await vi.advanceTimersByTimeAsync(60_000);
	await runner.stopSession();
	expect(history.state[0]?.endedAt).toBe(pausedAt);
});

it("a paused session stays paused after a reload", async () => {
	const a = setup(true);
	await a.runner.startSession({ ...workout, durationSec: 600 });
	a.runner.pauseSession();
	a.close();
	const b = setup(true, undefined, a.store);
	expect(b.session.state).toMatchObject({ status: "paused" });
	await vi.advanceTimersByTimeAsync(30_000);
	expect(b.session.state).toMatchObject({ status: "paused", samples: [] });
});

it("rejects a second start while the first is still starting and a start speed above the ceiling", async () => {
	const { runner, pad } = setup(true);
	const first = runner.startSession(workout);
	await expect(runner.startSession(workout)).rejects.toThrow(
		"already running or starting",
	);
	await first;
	expect(pad.state.belt.status).toBe("running");
	await runner.stopSession();
	await expect(
		runner.startSession({ ...workout, startSpeed: 5.6 }),
	).rejects.toThrow("must not exceed");
});

it("holds control while the belt is stopped and ramps on from the measured speed when it runs again", async () => {
	const long = { ...workout, durationSec: 3600 };
	const { runner, session, controller, pad, errors } = setup(true);
	await runner.startSession(long);
	await vi.advanceTimersByTimeAsync(20_000);
	await pad.stop();
	const targetBefore = controller.state.targetSpeed;
	const speedBefore = controller.state.speed;
	await vi.advanceTimersByTimeAsync(60_000);
	// no ramp, no decisions, no pad commands, but samples keep being recorded with speed 0
	expect(controller.state.speed).toBe(speedBefore);
	expect(controller.state.targetSpeed).toBe(targetBefore);
	const samples =
		session.state.status === "running" ? session.state.samples : [];
	expect(samples.at(-1)?.speed).toBe(0);
	expect(errors).toEqual([]);

	await runner.restartBelt();
	await pad.setTargetSpeed(1);
	await vi.advanceTimersByTimeAsync(1000);
	// re-adopted: the controller ramps from what the belt does toward the decision made before the stop
	expect(controller.state.targetSpeed).toBe(targetBefore);
	expect(controller.state.speed).toBeLessThan(speedBefore);
	await expect(runner.restartBelt()).rejects.toThrow("already running");
});

it("ramps up from the speed the pad starts at instead of from 0", async () => {
	const { runner, pad, controller } = setup(true);
	const writes: number[] = [];
	const origSetSpeed = pad.setTargetSpeed.bind(pad);
	pad.setTargetSpeed = async (kmh) => {
		writes.push(kmh);
		return origSetSpeed(kmh);
	};
	const origStart = pad.start.bind(pad);
	pad.start = async () => {
		await origStart();
		// measured: a URTM pad starts at 1.0 km/h
		vi.spyOn(pad, "state", "get").mockReturnValue({
			connection: { status: "connected" },
			belt: { status: "running", speed: 1 },
			incline: 0,
		});
	};
	await runner.startSession(workout);
	expect(controller.state.speed).toBe(1);
	await vi.advanceTimersByTimeAsync(1000);
	expect(writes[0]).toBeCloseTo(1.1);
});

it("resume continues from the persisted target, not from the last measured speed", async () => {
	const long = { ...workout, durationSec: 3600 };
	const a = setup(true);
	await a.runner.startSession(long);
	await vi.advanceTimersByTimeAsync(30_000);
	const target =
		a.session.state.status === "running" ? a.session.state.target : undefined;
	expect(target?.speed).toBeGreaterThan(long.startSpeed);
	a.close();
	const b = setup(true, undefined, a.store);
	await b.runner.resume();
	expect(b.controller.state.targetSpeed).toBe(target?.speed);
});

it("records the 10 s median of incoming HR notifications", async () => {
	const { runner, session, hrm } = setup(true);
	const origSubscribe = hrm.subscribe.bind(hrm);
	let emitBurst: ((hr: number) => void) | undefined;
	hrm.subscribe = (cb) => {
		emitBurst = (hr) =>
			cb({
				connection: { status: "connected" },
				reading: { status: "ok", hr },
			});
		return origSubscribe(cb);
	};
	await runner.startSession(workout);
	await vi.advanceTimersByTimeAsync(5000);
	// plus 1 reading (~74 bpm) emitted by MockHrm.update() at t=10 s -> sorted [74, 90, 129, 130, 131, 132], median 129.5
	for (const hr of [130, 131, 90, 129, 132]) emitBurst?.(hr);
	await vi.advanceTimersByTimeAsync(5000);
	const first =
		session.state.status === "running" ? session.state.samples[0] : undefined;
	expect(first?.hr).toBe(129.5);
});

it("starts a new session on an already-running belt without calling pad.start()", async () => {
	const { runner, pad, controller } = setup(true);
	await runner.startSession(workout);
	await vi.advanceTimersByTimeAsync(26_000);
	expect(pad.state.belt.status).toBe("running");
	const runningSpeed =
		pad.state.belt.status === "running" ? pad.state.belt.speed : 0;

	let started = false;
	pad.start = async () => {
		started = true;
	};
	await runner.startSession({ ...workout, startSpeed: 3 });
	expect(started).toBe(false);
	expect(controller.state.speed).toBe(runningSpeed);
	expect(controller.state.targetSpeed).toBe(3);
});

it("skips saving to history when saveToHistory returns false", async () => {
	const a = setup(true, undefined, memoryStorage(), () => false);
	await a.runner.startSession(workout);
	await vi.advanceTimersByTimeAsync(26_000);
	expect(a.session.state.status).toBe("finished");
	expect(a.history.state).toEqual([]);

	const b = setup(true, undefined, memoryStorage(), () => false);
	await b.runner.startSession(workout);
	await b.runner.stopSession();
	expect(b.session.state.status).toBe("finished");
	expect(b.history.state).toEqual([]);
});
