import type { WalkingPadController } from "../controller/WalkingPadController";
import type { HeartRateMonitor, WalkingPad } from "../devices/types";
import { computeTarget, median } from "../domain/adjust";
import { MAX_SPEED_KMH } from "../domain/constants";
import type { Calibration, Sample, Workout } from "../domain/types";
import { isWarmup } from "../domain/warmup";
import type { createHistoryStore } from "./historyStore";
import type { createSessionStore } from "./sessionStore";
import type { createSettingsStore } from "./settingsStore";

/** Decision cadence: HR lags speed, so deciding faster only chases noise. */
const DECISION_INTERVAL_MS = 10_000;
/** Actuation cadence: small steps keep the accel-limited ramp smooth. */
const TICK_INTERVAL_MS = 1000;

type RunnerDeps = {
	pad: WalkingPad;
	hrm: HeartRateMonitor;
	controller: WalkingPadController;
	/** advances device simulation; a no-op for real devices */
	updateDevices: () => void;
	settings: ReturnType<typeof createSettingsStore>;
	session: ReturnType<typeof createSessionStore>;
	history: ReturnType<typeof createHistoryStore>;
	saveToHistory: () => boolean;
	/** ms since epoch */
	clock: () => number;
	/** schedules fn repeatedly; returns cancel */
	every: (fn: () => void, ms: number) => () => void;
	/** background loop failures (e.g. pad disconnected) cannot reject to a caller */
	onError: (error: unknown) => void;
};

export function createSessionRunner(deps: RunnerDeps) {
	const { pad, hrm, controller, session, history, clock } = deps;
	let cancelLoops: (() => void) | undefined;
	let starting = false;
	/** set while the belt is not running (pad stopped itself, remote pressed); cleared by re-adopting the pad's values */
	let beltStalled = false;
	let hrReadings: number[] = [];

	/**
	 * Control only steers a running belt: a pad that stopped must not receive speed commands, and when it
	 * runs again the controller continues from the measured speed instead of jumping to the old target.
	 */
	function beltRunning(): boolean {
		const { belt, incline } = pad.state;
		if (belt.status !== "running") {
			beltStalled = true;
			return false;
		}
		if (beltStalled) {
			beltStalled = false;
			// ramp from what the belt does now toward the decision made before it stopped
			const target = {
				speed: controller.state.targetSpeed,
				incline: controller.state.targetIncline,
			};
			controller.adopt({ speed: belt.speed, incline });
			controller.setTarget(target);
		}
		return true;
	}

	const guarded = (task: () => void | Promise<void>) => () => {
		Promise.resolve()
			.then(task)
			.catch((e: unknown) => deps.onError(e));
	};

	/** The controller acts only while both devices are connected; the workout clock keeps running regardless. */
	const devicesConnected = () =>
		pad.state.connection.status === "connected" &&
		hrm.state.connection.status === "connected";

	function decide() {
		deps.updateDevices();
		const s = session.state;
		if (s.status !== "running") {
			hrReadings = [];
			return;
		}
		// edge case: no sample while a device is gone; a speed of 0 recorded for a pad we cannot read would be false data
		if (!devicesConnected()) {
			hrReadings = [];
			return;
		}
		// the session's own snapshot, so later settings edits cannot affect a running workout
		const thresholds = s.calibration.zoneThresholds;
		const reading = hrm.state.reading;
		// edge case: HR lost -> no sample, no decision; the target (speed) is held
		if (reading.status === "lost") {
			hrReadings = [];
			return;
		}
		const hr = hrReadings.length > 0 ? median(hrReadings) : reading.hr;
		hrReadings = [];
		const padState = pad.state;
		const sample: Sample = {
			t: (clock() - s.startedAt) / 1000,
			hr,
			speed: padState.belt.status === "running" ? padState.belt.speed : 0,
			incline: padState.incline,
		};
		session.actions.addSample(sample);
		const history = [...s.samples, sample];
		// warm-up: samples are recorded but speed holds at startSpeed
		const warmingUp = isWarmup({
			elapsedSec: sample.t,
			warmupSec: s.workout.warmupSec,
			samples: history,
			thresholds,
		});
		if (warmingUp) return;
		if (!beltRunning()) return;
		const target = computeTarget({
			history,
			current: {
				speed: controller.state.targetSpeed,
				incline: controller.state.targetIncline,
			},
			thresholds,
		});
		controller.setTarget(target);
		session.actions.setTarget(target);
	}

	function configuredCalibration(): Calibration {
		const settings = deps.settings.state;
		if (settings.status !== "configured") {
			throw new Error("settings are not configured");
		}
		return {
			zoneThresholds: settings.zoneThresholds,
			restingHr: settings.restingHr,
		};
	}

	function startLoops() {
		cancelLoops?.();
		hrReadings = [];
		const stopHrm = hrm.subscribe((state) => {
			if (
				state.connection.status === "connected" &&
				state.reading.status === "ok"
			) {
				hrReadings.push(state.reading.hr);
			}
		});
		const stopDecisions = deps.every(guarded(decide), DECISION_INTERVAL_MS);
		const stopTicks = deps.every(guarded(actuate), TICK_INTERVAL_MS);
		cancelLoops = () => {
			stopDecisions();
			stopTicks();
			stopHrm();
			hrReadings = [];
		};
	}

	async function finish(endedAt: number, { stopPad }: { stopPad: boolean }) {
		cancelLoops?.();
		cancelLoops = undefined;
		// saved before the pad command so a failing stop cannot lose the workout
		const done = session.actions.finish(endedAt);
		if (deps.saveToHistory()) history.actions.add(done);
		if (stopPad) await controller.stop();
	}

	async function actuate() {
		const s = session.state;
		if (s.status !== "running") return;
		if ((clock() - s.startedAt) / 1000 >= s.workout.durationSec) {
			await finish(clock(), { stopPad: false });
			return;
		}
		if (!devicesConnected() || !beltRunning()) return;
		await controller.tick(TICK_INTERVAL_MS / 1000);
	}

	return {
		/** Rejects when settings are not configured or the pad rejects start. */
		async startSession(workout: Workout): Promise<void> {
			const calibration = configuredCalibration();
			if (workout.warmupSec < 0 || workout.warmupSec >= workout.durationSec) {
				throw new Error("warmupSec must be at least 0 and below durationSec");
			}
			if (workout.startSpeed > MAX_SPEED_KMH) {
				throw new Error(`startSpeed must not exceed ${MAX_SPEED_KMH} km/h`);
			}
			if (session.state.status === "running" || starting) {
				throw new Error("a session is already running or starting");
			}
			starting = true;
			try {
				if (
					pad.state.connection.status === "disconnected" ||
					pad.state.belt.status === "stopped"
				) {
					controller.adopt({ speed: 0, incline: pad.state.incline });
					controller.setTarget({
						speed: workout.startSpeed,
						incline: workout.incline,
					});
					await controller.start();
				}
				// the pad starts at its own speed (1.0 km/h measured), so ramp from that, not from 0
				const { belt, incline } = pad.state;
				controller.adopt({
					speed: belt.status === "running" ? belt.speed : 0,
					incline,
				});
				controller.setTarget({
					speed: workout.startSpeed,
					incline: workout.incline,
				});
				beltStalled = false;
				session.actions.start(workout, calibration, clock());
				startLoops();
			} finally {
				starting = false;
			}
		},
		/**
		 * Re-enters a running session restored from storage after a page reload.
		 * Rejects when no session is running.
		 */
		async resume(): Promise<void> {
			const s = session.state;
			if (s.status !== "running") throw new Error("no running session");
			const endsAt = s.startedAt + s.workout.durationSec * 1000;
			if (clock() >= endsAt) {
				// expired while closed: the workout ended at its planned end, not now
				await finish(endsAt, { stopPad: false });
				return;
			}
			cancelLoops?.();
			cancelLoops = undefined;
			// mock pads simulate the time spent closed here; real devices no-op
			deps.updateDevices();
			const { belt, incline } = pad.state;
			controller.adopt({
				speed: belt.status === "running" ? belt.speed : 0,
				incline,
			});
			// a stopped belt is not restarted here: it may have stopped for a safety reason, so the user restarts it
			controller.setTarget(s.target);
			beltStalled = false;
			startLoops();
		},
		/** Starts a belt that stopped mid-workout; control continues from the measured speed once it runs. */
		async restartBelt(): Promise<void> {
			if (session.state.status !== "running") {
				throw new Error("no running session");
			}
			if (pad.state.belt.status === "running") {
				throw new Error("the belt is already running");
			}
			await pad.start();
		},
		/** Freezes the timer and stops sampling and control; the belt keeps its current speed. */
		pauseSession(): void {
			if (session.state.status !== "running") {
				throw new Error("no running session");
			}
			cancelLoops?.();
			cancelLoops = undefined;
			session.actions.pause(clock());
		},
		/** Continues a paused session where it left off. */
		unpauseSession(): void {
			if (session.state.status !== "paused") {
				throw new Error("no paused session");
			}
			session.actions.resume(clock());
			startLoops();
		},
		/** Ends the active session early and saves what was recorded; a paused session ends at its pause. */
		async stopSession(): Promise<void> {
			const s = session.state;
			if (s.status === "running") await finish(clock(), { stopPad: true });
			else if (s.status === "paused")
				await finish(s.pausedAt, { stopPad: true });
			else throw new Error("no active session");
		},
	};
}
