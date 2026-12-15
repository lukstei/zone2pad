import type { HeartRateMonitor, HrmState, HrReading } from "../types";
import {
	formatHeartRatePacket,
	HEART_RATE_MEASUREMENT_UUID,
	HEART_RATE_SERVICE_UUID,
	parseHeartRateMeasurement,
} from "./heartRate";
import type {
	BleConnection,
	BleConnectMode,
	BleTransport,
} from "./webBluetooth";

export type HrmLogEntry = { atMs: number; text: string };

const DEFAULT_STALE_TIMEOUT_MS = 5000;
const LOG_CAPACITY = 500;

export class BleHrm implements HeartRateMonitor {
	readonly #transport: BleTransport;
	readonly #staleTimeoutMs: number;
	readonly #subscribers = new Set<(state: HrmState) => void>();

	#conn: BleConnection | undefined;
	#cleanups: Array<() => void | Promise<void>> = [];
	#connectPromise: Promise<void> | undefined;
	#connectGeneration = 0;

	#connected = false;
	#reading: HrReading = { status: "lost" };
	#staleTimer: ReturnType<typeof setTimeout> | undefined;
	#log: HrmLogEntry[] = [];

	constructor(
		transport: BleTransport,
		staleTimeoutMs = DEFAULT_STALE_TIMEOUT_MS,
	) {
		this.#transport = transport;
		this.#staleTimeoutMs = staleTimeoutMs;
	}

	/** Newest last: raw 0x2A37 packets, stale timeouts and disconnects for diagnosing optical drops. */
	get log(): readonly HrmLogEntry[] {
		return this.#log;
	}

	#record(text: string): void {
		this.#log.push({ atMs: Date.now(), text });
		if (this.#log.length > LOG_CAPACITY) this.#log.shift();
	}

	get state(): HrmState {
		return {
			connection: this.#connected
				? { status: "connected" }
				: { status: "disconnected" },
			reading: this.#connected ? this.#reading : { status: "lost" },
		};
	}

	connect(mode: BleConnectMode = "pick"): Promise<void> {
		if (this.#connected) return Promise.resolve();
		if (this.#connectPromise) return this.#connectPromise;

		const gen = ++this.#connectGeneration;
		const promise = this.#connectAttempt(gen, mode).finally(() => {
			if (this.#connectPromise === promise) {
				this.#connectPromise = undefined;
			}
		});
		this.#connectPromise = promise;
		return promise;
	}

	async #connectAttempt(gen: number, mode: BleConnectMode): Promise<void> {
		const conn = await this.#transport(mode);
		if (this.#connectGeneration !== gen) {
			conn.disconnect();
			throw new Error("heart-rate monitor connection aborted");
		}
		this.#conn = conn;
		this.#reading = { status: "lost" };
		const unsubDisconnect = conn.onDisconnect(() => {
			void this.#handleDisconnect();
		});
		this.#cleanups.push(unsubDisconnect);

		const assertActive = () => {
			if (this.#connectGeneration !== gen) {
				throw new Error("heart-rate monitor disconnected");
			}
		};

		try {
			const measurement = await conn.getCharacteristic(
				HEART_RATE_SERVICE_UUID,
				HEART_RATE_MEASUREMENT_UUID,
			);
			assertActive();

			this.#cleanups.push(
				await measurement.startNotifications((view) =>
					this.#onMeasurement(view),
				),
			);
			assertActive();

			this.#connected = true;
			this.#record("connected");
			this.#notify();
		} catch (e) {
			await this.#handleDisconnect();
			throw e;
		}
	}

	async disconnect(): Promise<void> {
		this.#connectGeneration++;
		const pendingConnect = this.#connectPromise;
		if (this.#conn || this.#connected) {
			await this.#handleDisconnect();
		}
		if (pendingConnect) {
			await pendingConnect.catch(() => {});
		}
	}

	subscribe(cb: (state: HrmState) => void): () => void {
		this.#subscribers.add(cb);
		return () => {
			this.#subscribers.delete(cb);
		};
	}

	#onMeasurement(view: DataView): void {
		if (!this.#conn) return;
		this.#record(formatHeartRatePacket(view));
		const parsed = parseHeartRateMeasurement(view);
		if (!parsed) return;
		const prev = this.#reading;
		if (parsed.status === "ok") {
			this.#resetStaleTimer();
			this.#reading = parsed;
			if (this.#connected && (prev.status !== "ok" || prev.hr !== parsed.hr)) {
				this.#notify();
			}
		} else {
			this.#clearStaleTimer();
			this.#reading = parsed;
			if (this.#connected && prev.status !== "lost") {
				this.#notify();
			}
		}
	}

	#resetStaleTimer(): void {
		this.#clearStaleTimer();
		// edge case: OS BLE supervision timeout can lag 10-20s after signal drops, so mark stale HR lost sooner
		this.#staleTimer = setTimeout(() => {
			this.#staleTimer = undefined;
			if (!this.#connected || this.#reading.status === "lost") return;
			this.#reading = { status: "lost" };
			this.#record(`stale timeout (${this.#staleTimeoutMs}ms)`);
			this.#notify();
		}, this.#staleTimeoutMs);
	}

	#clearStaleTimer(): void {
		if (this.#staleTimer === undefined) return;
		clearTimeout(this.#staleTimer);
		this.#staleTimer = undefined;
	}

	async #handleDisconnect(): Promise<void> {
		this.#connectGeneration++;
		this.#clearStaleTimer();
		const conn = this.#conn;
		this.#conn = undefined;
		const cleanups = this.#cleanups;
		this.#cleanups = [];

		const wasConnected = this.#connected;
		this.#connected = false;
		this.#reading = { status: "lost" };
		if (wasConnected) {
			this.#record("disconnected");
			this.#notify();
		}

		for (const cleanup of cleanups) {
			await Promise.resolve(cleanup()).catch(() => {});
		}
		conn?.disconnect();
	}

	#notify(): void {
		const state = this.state;
		for (const cb of this.#subscribers) cb(state);
	}
}
