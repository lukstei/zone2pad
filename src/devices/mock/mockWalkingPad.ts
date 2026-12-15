import {
	asBoolean,
	asNumber,
	asRecord,
	readPersisted,
	type StorageLike,
	writePersisted,
} from "../../stores/persistence";
import type { WalkingPad, WalkingPadState } from "../types";

/** Pad firmware ramps faster than the controller's comfort limit, which is what the controller enforces. */
const PAD_SPEED_ACCEL = 0.5; // km/h per s
const PAD_INCLINE_ACCEL = 1; // % per s
/** Built-in pad limits; the controller deliberately does not clamp. */
const PAD_MAX_SPEED = 6; // km/h
const PAD_MAX_INCLINE = 15; // %

const moveToward = (value: number, target: number, maxStep: number) =>
	value < target
		? Math.min(value + maxStep, target)
		: Math.max(value - maxStep, target);

function parseSnapshot(raw: unknown) {
	const r = asRecord(raw, "pad snapshot");
	return {
		running: asBoolean(r.running, "running"),
		speed: asNumber(r.speed, "speed"),
		incline: asNumber(r.incline, "incline"),
		targetSpeed: asNumber(r.targetSpeed, "targetSpeed"),
		targetIncline: asNumber(r.targetIncline, "targetIncline"),
		lastMs: asNumber(r.lastMs, "lastMs"),
	};
}

export class MockWalkingPad implements WalkingPad {
	#connected = true;
	#running = false;
	#speed = 0;
	#incline = 0;
	#targetSpeed = 0;
	#targetIncline = 0;
	#lastMs: number;
	readonly #subscribers = new Set<(state: WalkingPadState) => void>();

	readonly #clock: () => number;

	readonly #storage: StorageLike;
	readonly #key: string;

	/**
	 * Mock-only persistence: real hardware keeps its own state across a page reload, so the
	 * mock must too. The next update() simulates the time spent closed.
	 * @param clock milliseconds
	 */
	constructor(clock: () => number, storage: StorageLike, key: string) {
		this.#clock = clock;
		this.#storage = storage;
		this.#key = key;
		const restored = readPersisted(storage, key, parseSnapshot);
		this.#lastMs = restored?.lastMs ?? clock();
		if (restored) {
			this.#running = restored.running;
			this.#speed = restored.speed;
			this.#incline = restored.incline;
			this.#targetSpeed = restored.targetSpeed;
			this.#targetIncline = restored.targetIncline;
		}
	}

	get state(): WalkingPadState {
		return {
			connection: this.#connected
				? { status: "connected" }
				: { status: "disconnected" },
			belt: this.#running
				? { status: "running", speed: this.#speed }
				: { status: "stopped" },
			incline: this.#incline,
		};
	}

	/** Advances the physical simulation to the clock's now and notifies subscribers. */
	update(): void {
		const now = this.#clock();
		const dtSec = Math.max(0, (now - this.#lastMs) / 1000);
		this.#lastMs = now;
		if (this.#running) {
			this.#speed = moveToward(
				this.#speed,
				this.#targetSpeed,
				PAD_SPEED_ACCEL * dtSec,
			);
		}
		this.#incline = moveToward(
			this.#incline,
			this.#targetIncline,
			PAD_INCLINE_ACCEL * dtSec,
		);
		this.#notify();
	}

	async connect(): Promise<void> {
		this.update();
		this.#connected = true;
		this.#notify();
	}

	async disconnect(): Promise<void> {
		this.update();
		this.#connected = false;
		this.#notify();
	}

	async setTargetSpeed(kmh: number): Promise<void> {
		this.#command();
		this.#targetSpeed = Math.min(Math.max(kmh, 0), PAD_MAX_SPEED);
		this.#persist();
	}

	async setTargetIncline(pct: number): Promise<void> {
		this.#command();
		this.#targetIncline = Math.min(Math.max(pct, 0), PAD_MAX_INCLINE);
		this.#persist();
	}

	async start(): Promise<void> {
		this.#command();
		this.#running = true;
		this.#notify();
	}

	async stop(): Promise<void> {
		this.#command();
		this.#running = false;
		this.#speed = 0;
		this.#targetSpeed = 0;
		this.#notify();
	}

	subscribe(cb: (state: WalkingPadState) => void): () => void {
		this.#subscribers.add(cb);
		return () => {
			this.#subscribers.delete(cb);
		};
	}

	#command(): void {
		if (!this.#connected) {
			throw new Error("walking pad is disconnected");
		}
		this.update();
	}

	#persist(): void {
		writePersisted(this.#storage, this.#key, {
			running: this.#running,
			speed: this.#speed,
			incline: this.#incline,
			targetSpeed: this.#targetSpeed,
			targetIncline: this.#targetIncline,
			lastMs: this.#lastMs,
		});
	}

	#notify(): void {
		this.#persist();
		const state = this.state;
		for (const cb of this.#subscribers) cb(state);
	}
}
