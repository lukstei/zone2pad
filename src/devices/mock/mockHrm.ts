import {
	asNumber,
	asRecord,
	readPersisted,
	type StorageLike,
	writePersisted,
} from "../../stores/persistence";
import type { HeartRateMonitor, HrmState, WalkingPad } from "../types";

const RESTING_HR = 70; // bpm
const HR_PER_KMH = 12; // bpm per km/h of belt speed
const HR_PER_INCLINE_PCT = 1.5; // bpm per % of measured incline
const NOISE_BPM = 5;
/** Cardiac drift: HR creeps up at constant effort (~+2 bpm per 10 min), so the controller must trim later. */
const DRIFT_BPM_PER_SEC = 2 / 600;
/** Cap drift so reopening the tab days later with a running pad in storage cannot send HR into four digits. */
const MAX_DRIFT_BPM = 15;
/** Drift recovers toward 0 while stopped (~99% gone after 10 min of rest). */
const DRIFT_RECOVERY_SEC = 120;

function parseSnapshot(raw: unknown) {
	const r = asRecord(raw, "hrm snapshot");
	return {
		baseHr: asNumber(r.baseHr, "baseHr"),
		drift: asNumber(r.drift, "drift"),
		lastMs: asNumber(r.lastMs, "lastMs"),
	};
}

export class MockHrm implements HeartRateMonitor {
	#connected = true;
	#dropout = false;
	#baseHr = RESTING_HR;
	#noise = 0;
	#drift = 0;
	#lastMs: number;
	readonly #pad: Pick<WalkingPad, "state">;
	readonly #timeConstantSec: number;
	readonly #clock: () => number;
	readonly #rng: () => number;
	readonly #subscribers = new Set<(state: HrmState) => void>();
	readonly #storage: StorageLike;
	readonly #key: string;

	/**
	 * Mock-only persistence: a real strap keeps its own state across a page reload, so the
	 * mock must too. The next update() simulates the time spent closed. Noise and dropout are not persisted.
	 * @param
	 * @param timeConstantSec first-order lag of HR behind speed; real HR lags 30-60 s
	 * @param clock milliseconds
	 * @param rng uniform in [0, 1)
	 */
	constructor(
		pad: Pick<WalkingPad, "state">,
		timeConstantSec: number,
		clock: () => number,
		rng: () => number,
		storage: StorageLike,
		key: string,
	) {
		this.#pad = pad;
		this.#timeConstantSec = timeConstantSec;
		this.#clock = clock;
		this.#rng = rng;
		this.#storage = storage;
		this.#key = key;
		const restored = readPersisted(storage, key, parseSnapshot);
		this.#lastMs = restored?.lastMs ?? clock();
		if (restored) {
			this.#baseHr = restored.baseHr;
			this.#drift = Math.max(0, Math.min(MAX_DRIFT_BPM, restored.drift));
		}
	}

	get state(): HrmState {
		if (!this.#connected) {
			return {
				connection: { status: "disconnected" },
				reading: { status: "lost" },
			};
		}
		return {
			connection: { status: "connected" },
			reading: this.#dropout
				? { status: "lost" }
				: { status: "ok", hr: this.#baseHr + this.#drift + this.#noise },
		};
	}

	/** Advances HR toward the speed-driven steady state, accumulates drift while walking, draws new noise and notifies subscribers. */
	update(): void {
		const now = this.#clock();
		const dtSec = Math.max(0, (now - this.#lastMs) / 1000);
		this.#lastMs = now;
		const speed =
			this.#pad.state.belt.status === "running"
				? this.#pad.state.belt.speed
				: 0;
		this.#drift =
			speed > 0
				? Math.min(MAX_DRIFT_BPM, this.#drift + DRIFT_BPM_PER_SEC * dtSec)
				: this.#drift * Math.exp(-dtSec / DRIFT_RECOVERY_SEC);
		const steadyHr =
			RESTING_HR +
			HR_PER_KMH * speed +
			HR_PER_INCLINE_PCT * this.#pad.state.incline;
		this.#baseHr +=
			(steadyHr - this.#baseHr) *
			(1 - Math.exp(-dtSec / this.#timeConstantSec));
		this.#noise = (this.#rng() * 2 - 1) * NOISE_BPM;
		writePersisted(this.#storage, this.#key, {
			baseHr: this.#baseHr,
			drift: this.#drift,
			lastMs: this.#lastMs,
		});
		this.#notify();
	}

	setDropout(dropout: boolean): void {
		this.#dropout = dropout;
		this.#notify();
	}

	async connect(): Promise<void> {
		this.#connected = true;
		this.#notify();
	}

	async disconnect(): Promise<void> {
		this.#connected = false;
		this.#notify();
	}

	subscribe(cb: (state: HrmState) => void): () => void {
		this.#subscribers.add(cb);
		return () => {
			this.#subscribers.delete(cb);
		};
	}

	#notify(): void {
		const state = this.state;
		for (const cb of this.#subscribers) cb(state);
	}
}
