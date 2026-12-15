import type { WalkingPad, WalkingPadState } from "../types";
import {
	FTMS_FEATURE_UUID,
	FTMS_SERVICE_UUID,
	FTMS_SPEED_RANGE_UUID,
	parseFtmsFeatures,
	parseSupportedSpeedRange,
} from "./ftms";
import { sendHandshake } from "./pads/handshake";
import { identifyPad } from "./pads/registry";
import type { PadCommand, PadProfile, PadStatus } from "./pads/types";
import type {
	BleCharacteristic,
	BleConnection,
	BleConnectMode,
	BleTransport,
} from "./webBluetooth";

const defaultSleep = (ms: number) =>
	new Promise<void>((resolve) => {
		setTimeout(resolve, ms);
	});

type PendingAck = {
	op: number;
	resolve: () => void;
	reject: (error: Error) => void;
	timer: ReturnType<typeof setTimeout>;
};

type StatusWaiter = {
	/** pad status that ends the wait, or "any" for the first status frame */
	status: PadStatus | "any";
	resolve: () => void;
	reject: (error: Error) => void;
	timer: ReturnType<typeof setTimeout>;
};

export type PadLogEntry = { atMs: number; text: string };

const LOG_CAPACITY = 500;
const hex = (n: number) => `0x${n.toString(16).padStart(2, "0")}`;

const DEFAULT_COMMAND_TIMEOUT_MS = 5000;
const START_COUNTDOWN_TIMEOUT_MS = 6000;
const IDLE_TIMEOUT_MS = 8000;
const FIRST_STATUS_TIMEOUT_MS = 3000;
const FRAME_LOG_INTERVAL_MS = 60_000;
/** a silent reconnect has no user watching a chooser, so it must not hang the Connect button */
const SILENT_CONNECT_TIMEOUT_MS = 15_000;
/** bound GATT setup after the user picks a device without timing out while the browser chooser is open */
const POST_GATT_CONNECT_TIMEOUT_MS = 15_000;
const HANDSHAKE_SETTLE_MS = 200;

export class BleWalkingPad implements WalkingPad {
	readonly #transport: BleTransport;
	readonly #sleep: (ms: number) => Promise<void>;
	readonly #commandTimeoutMs: number;
	readonly #subscribers = new Set<(state: WalkingPadState) => void>();

	#conn: BleConnection | undefined;
	/** set while connecting or connected */
	#pad: { profile: PadProfile; command: BleCharacteristic } | undefined;
	#cleanups: Array<() => void | Promise<void>> = [];
	#commandQueue: Promise<void> = Promise.resolve();
	#pendingAck: PendingAck | undefined;
	#statusWaiter: StatusWaiter | undefined;
	#connectPromise: Promise<void> | undefined;
	#connectGeneration = 0;
	#startGeneration = 0;

	#log: PadLogEntry[] = [];
	/** raw bytes of the last 19-byte status frame, kept so a status change can show what came just before it */
	#lastActiveFrame: string | undefined;
	#lastFrameLoggedMs = 0;

	#connected = false;
	#status: PadStatus = "idle";
	/** last status the pad itself reported; unlike #status, never set locally */
	#reported: { status: PadStatus; rawStatus: number } | undefined;
	#speed = 0;
	#incline = 0;
	#inclineSupported: boolean | undefined;
	/** the maximum the pad advertises over FTMS, if it does */
	#advertisedMaxKmh: number | undefined;

	constructor(
		transport: BleTransport,
		sleep: (ms: number) => Promise<void> = defaultSleep,
		commandTimeoutMs = DEFAULT_COMMAND_TIMEOUT_MS,
	) {
		this.#transport = transport;
		this.#sleep = sleep;
		this.#commandTimeoutMs = commandTimeoutMs;
	}

	get state(): WalkingPadState {
		const isRunning = this.#status === "running";
		return {
			connection: this.#connected
				? { status: "connected" }
				: { status: "disconnected" },
			belt: isRunning
				? { status: "running", speed: this.#speed }
				: { status: "stopped" },
			incline: this.#incline,
		};
	}

	/** Newest last: status changes, commands, acks and failures, for diagnosing what the pad did on its own. */
	get log(): readonly PadLogEntry[] {
		return this.#log;
	}

	#record(text: string): void {
		this.#log.push({ atMs: Date.now(), text });
		if (this.#log.length > LOG_CAPACITY) this.#log.shift();
	}

	get inclineSupported(): boolean | undefined {
		return this.#inclineSupported;
	}

	connect(mode: BleConnectMode = "pick"): Promise<void> {
		if (this.#connected) return Promise.resolve();
		if (this.#connectPromise) return this.#connectPromise;

		const gen = ++this.#connectGeneration;
		const attempt = this.#connectAttempt(gen, mode);
		const promise = (
			mode === "granted"
				? this.#withDeadline(
						gen,
						attempt,
						SILENT_CONNECT_TIMEOUT_MS,
						"walking pad reconnect timed out",
					)
				: attempt
		).finally(() => {
			if (this.#connectPromise === promise) {
				this.#connectPromise = undefined;
			}
		});
		this.#connectPromise = promise;
		return promise;
	}

	/** Rejects and tears the attempt down when it takes too long; the stuck attempt aborts itself when it resumes. */
	#withDeadline(
		gen: number,
		attempt: Promise<void>,
		timeoutMs: number,
		message: string,
	): Promise<void> {
		return new Promise<void>((resolve, reject) => {
			const timer = setTimeout(() => {
				const error = new Error(message);
				if (this.#connectGeneration === gen) {
					void this.#handleDisconnect(error);
				}
				reject(error);
			}, timeoutMs);
			attempt.then(resolve, reject).finally(() => clearTimeout(timer));
		});
	}

	async #connectAttempt(gen: number, mode: BleConnectMode): Promise<void> {
		this.#record(`connect start (${mode})`);
		const conn = await this.#transport(mode, (stage) => {
			if (this.#connectGeneration === gen) this.#record(stage);
		});
		if (this.#connectGeneration !== gen) {
			conn.disconnect();
			throw new Error("walking pad connection aborted");
		}
		this.#record(`gatt connected (${mode})`);
		this.#conn = conn;
		const unsubDisconnect = conn.onDisconnect(() => {
			void this.#handleDisconnect(new Error("walking pad disconnected"));
		});
		this.#cleanups.push(unsubDisconnect);

		const setup = this.#setupConnection(gen, mode, conn);
		try {
			await (mode === "pick"
				? this.#withDeadline(
						gen,
						setup,
						POST_GATT_CONNECT_TIMEOUT_MS,
						"walking pad setup timed out",
					)
				: setup);
		} catch (e) {
			if (this.#connectGeneration === gen) {
				await this.#handleDisconnect(
					e instanceof Error ? e : new Error(String(e)),
				);
			}
			throw e;
		}
	}

	async #setupConnection(
		gen: number,
		mode: BleConnectMode,
		conn: BleConnection,
	): Promise<void> {
		const assertActive = () => {
			if (this.#connectGeneration !== gen) {
				throw new Error("walking pad disconnected");
			}
		};

		const profile = await identifyPad(conn);
		assertActive();

		const featureChar = await conn.getOptionalCharacteristic(
			FTMS_SERVICE_UUID,
			FTMS_FEATURE_UUID,
		);
		assertActive();
		if (featureChar) {
			const features = parseFtmsFeatures(await featureChar.readValue());
			assertActive();
			this.#inclineSupported = features.inclineSupported;
		}

		const speedRangeChar = await conn.getOptionalCharacteristic(
			FTMS_SERVICE_UUID,
			FTMS_SPEED_RANGE_UUID,
		);
		assertActive();
		if (speedRangeChar) {
			const range = parseSupportedSpeedRange(await speedRangeChar.readValue());
			assertActive();
			// edge case: the pad advertises a 1.0 km/h minimum but takes 0.1, so only the maximum is trusted
			this.#advertisedMaxKmh = range.maxKmh;
		}

		const notify = await conn.getCharacteristic(
			profile.serviceUuid,
			profile.notifyUuid,
		);
		assertActive();
		const command = await conn.getCharacteristic(
			profile.serviceUuid,
			profile.commandUuid,
		);
		assertActive();

		this.#cleanups.push(
			await notify.startNotifications((view) =>
				this.#onPadNotify(profile, view),
			),
		);
		assertActive();
		this.#record("gatt ready");

		this.#pad = { profile, command };
		await sendHandshake(
			profile,
			async (frame) => {
				assertActive();
				await command.writeValueWithResponse(frame);
				assertActive();
			},
			this.#sleep,
		);
		await this.#sleep(HANDSHAKE_SETTLE_MS);
		assertActive();

		// connect only completes once the pad's real state is known, so callers never act on the "idle" default
		await this.#waitForStatus("any", FIRST_STATUS_TIMEOUT_MS);
		assertActive();

		this.#connected = true;
		this.#record(`connected (${mode})`);
		this.#notify();
	}

	async disconnect(): Promise<void> {
		this.#connectGeneration++;
		const pendingConnect = this.#connectPromise;
		if (this.#conn || this.#connected) {
			await this.#handleDisconnect(new Error("walking pad disconnected"));
		}
		if (pendingConnect) {
			await pendingConnect.catch(() => {});
		}
	}

	async start(): Promise<void> {
		const { profile } = this.#assertConnected();
		const gen = ++this.#startGeneration;
		if (this.#reported?.status === "paused") {
			// edge case: a paused pad does not return to idle for minutes; resume gets no ack and keeps the session's counters and time limit
			await this.#enqueue(() => this.#write("resume", profile.resume()));
		} else {
			// edge case: a URTM pad ignores a start until it is back in idle after a stop
			await this.#waitForStatus("idle", IDLE_TIMEOUT_MS);
			await this.#sendCommand(profile.start());
		}
		if (this.#startGeneration !== gen) {
			throw new Error("walking pad stopped before entering running state");
		}
		// edge case: UREVO pads count down ~3s before accepting speed commands
		await this.#waitForStatus("running", START_COUNTDOWN_TIMEOUT_MS);
		this.#notify();
	}

	async stop(): Promise<void> {
		const { profile } = this.#assertConnected();
		this.#startGeneration++;
		this.#rejectStatusWaiter(
			new Error("walking pad stopped before entering running state"),
		);
		await this.#sendCommand(profile.stop());
		this.#speed = 0;
		this.#status = "idle";
		this.#notify();
	}

	async setTargetSpeed(kmh: number): Promise<void> {
		const { profile } = this.#assertRunning();
		const maxKmh = this.#advertisedMaxKmh ?? profile.speedBounds.maxKmh;
		// edge case: controller ramps from 0 in 0.1 km/h steps, below the pad's minimum
		const clamped = Math.min(Math.max(kmh, profile.speedBounds.minKmh), maxKmh);
		await this.#sendCommand(profile.setSpeedIncline(clamped, this.#incline));
	}

	async setTargetIncline(pct: number): Promise<void> {
		const { profile } = this.#assertRunning();
		if (this.#inclineSupported === false) {
			throw new Error("walking pad does not support incline");
		}
		const target =
			Math.round(pct / profile.inclineStepPct) * profile.inclineStepPct;
		// the controller ramps in sub-step increments, so most ticks round to the incline the pad already has
		if (target === this.#incline) return;
		await this.#sendCommand(profile.setSpeedIncline(this.#speed, target));
		this.#incline = target;
		this.#notify();
	}

	subscribe(cb: (state: WalkingPadState) => void): () => void {
		this.#subscribers.add(cb);
		return () => {
			this.#subscribers.delete(cb);
		};
	}

	#assertConnected(): { profile: PadProfile } {
		if (!this.#connected || !this.#pad) {
			throw new Error("walking pad is disconnected");
		}
		return this.#pad;
	}

	/** edge case: a speed or incline frame sent to a paused or idle pad can wake it, so only a running belt is steered */
	#assertRunning(): { profile: PadProfile } {
		const pad = this.#assertConnected();
		if (this.#status !== "running") {
			throw new Error("walking pad is not running");
		}
		return pad;
	}

	/** a command frame, settled by the pad's ack on its notify characteristic */
	#sendCommand({ op, frame }: PadCommand): Promise<void> {
		return this.#enqueue(async () => {
			const ack = new Promise<void>((resolve, reject) => {
				const timer = setTimeout(() => {
					if (this.#pendingAck?.op === op) this.#pendingAck = undefined;
					this.#record(`op ${hex(op)} timed out, no ack`);
					reject(
						new Error(`walking pad command timeout for opcode ${hex(op)}`),
					);
				}, this.#commandTimeoutMs);
				this.#pendingAck = { op, resolve, reject, timer };
			});
			// attach handler immediately so a rejection before the write settles cannot trigger unhandledRejection
			void ack.catch(() => {});

			try {
				await this.#write(`op ${hex(op)}`, frame);
			} catch (e) {
				if (this.#pendingAck) {
					clearTimeout(this.#pendingAck.timer);
					this.#pendingAck = undefined;
				}
				throw e;
			}
			await ack;
		});
	}

	/** one command at a time */
	#enqueue(task: () => Promise<void>): Promise<void> {
		const next = this.#commandQueue.then(task, task);
		this.#commandQueue = next.catch(() => {});
		return next;
	}

	async #write(what: string, frame: Uint8Array<ArrayBuffer>): Promise<void> {
		this.#record(`send ${what} [${Array.from(frame, hex).join(" ")}]`);
		if (!this.#pad) throw new Error("walking pad is disconnected");
		await this.#pad.command.writeValueWithResponse(frame);
	}

	#onPadNotify(profile: PadProfile, view: DataView): void {
		const frame = profile.parseNotification(view);
		if (!frame) return;
		if (frame.kind === "ack") {
			this.#record(`ack op ${hex(frame.op)}`);
			const pending = this.#pendingAck;
			if (pending?.op === frame.op) {
				clearTimeout(pending.timer);
				this.#pendingAck = undefined;
				pending.resolve();
			}
			return;
		}
		if (frame.kind !== "status") return;
		let changed = this.#status !== frame.status;
		const frameHex = Array.from(
			new Uint8Array(view.buffer, view.byteOffset, view.byteLength),
			(b) => b.toString(16).padStart(2, "0"),
		).join(" ");
		if (this.#reported?.rawStatus !== frame.rawStatus) {
			this.#record(
				`status ${hex(frame.rawStatus)} (${frame.status}) speed=${frame.speedKmh ?? "-"} incline=${frame.inclinePct ?? "-"} frame=[${frameHex}] lastActive=[${this.#lastActiveFrame ?? "-"}]`,
			);
		} else if (
			frame.speedKmh !== undefined &&
			Date.now() - this.#lastFrameLoggedMs >= FRAME_LOG_INTERVAL_MS
		) {
			// the pad's own counters (elapsed, distance) live in these bytes; a periodic copy shows what they were at a later stop
			this.#record(`frame [${frameHex}]`);
		}
		if (frame.speedKmh !== undefined) {
			this.#lastActiveFrame = frameHex;
			if (Date.now() - this.#lastFrameLoggedMs >= FRAME_LOG_INTERVAL_MS) {
				this.#lastFrameLoggedMs = Date.now();
			}
		}
		this.#status = frame.status;
		this.#reported = frame;
		// measured: this pad sends no usable 2ACD, so speed and incline come from its status frames
		if (frame.speedKmh !== undefined && frame.speedKmh !== this.#speed) {
			this.#speed = frame.speedKmh;
			changed = true;
		}
		if (frame.inclinePct !== undefined && frame.inclinePct !== this.#incline) {
			this.#incline = frame.inclinePct;
			changed = true;
		}
		const waiter = this.#statusWaiter;
		if (waiter && (waiter.status === "any" || waiter.status === frame.status)) {
			clearTimeout(waiter.timer);
			this.#statusWaiter = undefined;
			waiter.resolve();
		}
		if (changed) this.#notify();
	}

	#waitForStatus(status: PadStatus | "any", timeoutMs: number): Promise<void> {
		if (
			status === "any"
				? this.#reported !== undefined
				: this.#reported?.status === status
		) {
			return Promise.resolve();
		}
		this.#rejectStatusWaiter(new Error("start superseded by a newer start"));
		return new Promise<void>((resolve, reject) => {
			const waiter: StatusWaiter = {
				status,
				resolve,
				reject,
				timer: setTimeout(() => {
					if (this.#statusWaiter === waiter) {
						this.#statusWaiter = undefined;
					}
					reject(
						new Error(
							this.#reported === undefined
								? "walking pad is not reporting status: close other apps holding it or power-cycle it"
								: `walking pad did not reach status ${status} in time`,
						),
					);
				}, timeoutMs),
			};
			this.#statusWaiter = waiter;
		});
	}

	#rejectStatusWaiter(reason: Error): void {
		const waiter = this.#statusWaiter;
		if (!waiter) return;
		clearTimeout(waiter.timer);
		this.#statusWaiter = undefined;
		waiter.reject(reason);
	}

	async #handleDisconnect(reason: Error): Promise<void> {
		this.#connectGeneration++;
		this.#startGeneration++;
		const conn = this.#conn;
		this.#conn = undefined;
		this.#pad = undefined;
		const cleanups = this.#cleanups;
		this.#cleanups = [];

		this.#record(`disconnected: ${reason.message}`);
		const wasConnected = this.#connected;
		this.#connected = false;
		this.#status = "idle";
		this.#reported = undefined;
		this.#speed = 0;
		this.#inclineSupported = undefined;
		this.#advertisedMaxKmh = undefined;
		if (wasConnected) this.#notify();

		if (this.#pendingAck) {
			clearTimeout(this.#pendingAck.timer);
			const pending = this.#pendingAck;
			this.#pendingAck = undefined;
			pending.reject(reason);
		}
		this.#rejectStatusWaiter(reason);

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
