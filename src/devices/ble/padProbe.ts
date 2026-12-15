import {
	FTMS_FEATURE_UUID,
	FTMS_MACHINE_STATUS_UUID,
	FTMS_SERVICE_UUID,
	FTMS_SPEED_RANGE_UUID,
	FTMS_TRAINING_STATUS_UUID,
	FTMS_TREADMILL_DATA_UUID,
	parseFtmsFeatures,
	parseSupportedSpeedRange,
} from "./ftms";
import { sendHandshake } from "./pads/handshake";
import { identifyPad } from "./pads/registry";
import type { PadCommand, PadProfile, PadStatus } from "./pads/types";
import type { BleCharacteristic, BleTransport } from "./webBluetooth";

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

export type ProbeStep = {
	id: string;
	title: string;
	status: "pass" | "fail" | "skip";
	notes: string[];
	data: { [key: string]: Json };
};

type ProbeFrame = {
	tMs: number;
	dir: "tx" | "rx";
	/** short characteristic id, e.g. fff2 */
	char: string;
	hex: string;
};

export type ProbeReport = {
	startedAt: string;
	steps: ProbeStep[];
	frames: ProbeFrame[];
	aborted: boolean;
	error: string | null;
	/** set when the pad ignored a stop while the belt was still moving: a person must stop it */
	alert: string | null;
};

export type ProbeTiming = {
	/** how long a command waits for the pad's ack */
	replyMs: number;
	/** how long the belt gets to reach a commanded speed, incline or state */
	settleMs: number;
	/** how long the pad gets to ack the handshake */
	ackMs: number;
	/** how long an app-sent start gets to produce a countdown */
	idleStartMs: number;
	/** minimum spacing between two writes; faster writes fail with a GATT error */
	gapMs: number;
};

export const PROBE_TIMING: ProbeTiming = {
	replyMs: 1500,
	settleMs: 8000,
	ackMs: 2000,
	idleStartMs: 3500,
	gapMs: 250,
};

export type ProbeOptions = {
	transport: BleTransport;
	timing: ProbeTiming;
	sleep: (ms: number) => Promise<void>;
	now: () => number;
	onStepStart: (title: string) => void;
	onAlert: (message: string) => void;
	onStep: (step: ProbeStep) => void;
};

type CommandOutcome =
	| { kind: "reply"; ms: number }
	| { kind: "no-reply"; ms: number }
	/** written, for a command the pad never acks */
	| { kind: "sent" }
	| { kind: "write-error"; message: string };

const FTMS_INCLINE_RANGE_UUID = "00002ad5-0000-1000-8000-00805f9b34fb";
const BASE_KMH = 1.0;
const LOW_EDGE_KMH = [0.2, 0.1];
const INCLINE_EDGES_PCT = [0.5, 5];
const BYTE_BASE = 16;
const TENTH = 10;
/** the 16-bit id inside a full UUID, as reports name characteristics */
const shortId = (uuid: string) => uuid.slice(4, 8);
const STOP_ALERT =
	"The pad ignored STOP and the belt is still moving: stop it with the remote now";
const SPEED_TOLERANCE_KMH = 0.06;

const hex = (bytes: ArrayLike<number>) =>
	Array.from(bytes, (b) => b.toString(BYTE_BASE).padStart(2, "0")).join(" ");

export type ProbeHandle = {
	done: Promise<ProbeReport>;
	/** writes stop immediately and ends the run */
	abort(): void;
};

/** Drives every command the app relies on against a real pad and records the raw answers. */
export function runPadProbe(options: ProbeOptions): ProbeHandle {
	const { timing, sleep, now } = options;
	const report: ProbeReport = {
		startedAt: new Date().toISOString(),
		steps: [],
		frames: [],
		aborted: false,
		error: null,
		alert: null,
	};
	const t0 = now();
	const checks = new Set<() => void>();
	const ackOps: number[] = [];
	const live = {
		status: undefined as PadStatus | undefined,
		statusFrameLen: 0,
		speedKmh: 0,
		inclinePct: 0,
		handshakeAck: false,
		beltMayRun: false,
		lastWriteAt: Number.NEGATIVE_INFINITY,
		pad: undefined as
			| {
					profile: PadProfile;
					char: string;
					write: (v: Uint8Array<ArrayBuffer>) => Promise<void>;
			  }
			| undefined,
	};
	const pad = () => {
		if (!live.pad) throw new Error("pad has no command characteristic");
		return live.pad;
	};

	const log = (dir: "tx" | "rx", char: ProbeFrame["char"], bytes: number[]) => {
		report.frames.push({
			tMs: Math.round(now() - t0),
			dir,
			char,
			hex: hex(bytes),
		});
	};
	const bytesOf = (view: DataView) =>
		Array.from(new Uint8Array(view.buffer, view.byteOffset, view.byteLength));
	const runChecks = () => {
		for (const check of [...checks]) check();
	};

	const waitUntil = (
		pred: () => boolean,
		timeoutMs: number,
	): Promise<number | null> =>
		new Promise((resolve, reject) => {
			const start = now();
			let timer: ReturnType<typeof setTimeout> | undefined;
			const check = () => {
				if (report.aborted) {
					finish();
					reject(new Error("probe aborted"));
				} else if (pred()) {
					finish();
					resolve(Math.round(now() - start));
				}
			};
			const finish = () => {
				checks.delete(check);
				clearTimeout(timer);
			};
			timer = setTimeout(() => {
				finish();
				resolve(null);
			}, timeoutMs);
			checks.add(check);
			check();
		});

	// one write at a time, spaced by gapMs: the pad answers in 0.1-0.3 s and overlapping writes fail
	let queue: Promise<unknown> = Promise.resolve();
	const send = (
		frame: Uint8Array<ArrayBuffer>,
		ackOp: number | undefined,
	): Promise<CommandOutcome> => {
		const run = async (): Promise<CommandOutcome> => {
			const { char, write } = pad();
			const wait = live.lastWriteAt + timing.gapMs - now();
			if (wait > 0) await sleep(wait);
			const from = ackOps.length;
			const sent = now();
			live.lastWriteAt = sent;
			log("tx", char, [...frame]);
			try {
				await write(frame);
			} catch (e) {
				return {
					kind: "write-error",
					message: e instanceof Error ? e.message : String(e),
				};
			}
			if (ackOp === undefined) return { kind: "sent" };
			const gotMs = await waitUntil(
				() => ackOps.includes(ackOp, from),
				timing.replyMs,
			);
			return {
				kind: gotMs === null ? "no-reply" : "reply",
				ms: Math.round(now() - sent),
			};
		};
		const next = queue.then(run, run);
		queue = next.catch(() => {});
		return next;
	};
	const command = ({ op, frame }: PadCommand) => send(frame, op);

	const raiseAlert = () => {
		report.alert = STOP_ALERT;
		options.onAlert(STOP_ALERT);
	};

	const emergencyStop = async () => {
		const target = live.pad;
		if (!target) return;
		const { frame } = target.profile.stop();
		log("tx", target.char, [...frame]);
		await target.write(frame).catch(() => {});
		live.beltMayRun = false;
	};

	const setSpeed = async (target: number) => {
		const outcome = await command(
			pad().profile.setSpeedIncline(target, live.inclinePct),
		);
		const reachedMs =
			outcome.kind === "reply"
				? await waitUntil(
						() => Math.abs(live.speedKmh - target) < SPEED_TOLERANCE_KMH,
						timing.settleMs,
					)
				: null;
		return {
			requestedKmh: target,
			outcome,
			reachedMs,
			finalKmh: live.speedKmh,
		};
	};

	const setIncline = async (pct: number) => {
		const outcome = await command(
			pad().profile.setSpeedIncline(live.speedKmh, pct),
		);
		const reachedMs =
			outcome.kind === "reply"
				? await waitUntil(
						() => Math.abs(live.inclinePct - pct) < SPEED_TOLERANCE_KMH,
						timing.settleMs,
					)
				: null;
		return { requestedPct: pct, outcome, reachedMs, finalPct: live.inclinePct };
	};

	type StepBody = () => Promise<Pick<ProbeStep, "status" | "notes" | "data">>;
	const runStep = async (id: string, title: string, body: StepBody) => {
		options.onStepStart(title);
		const step: ProbeStep = await body().then(
			(r) => ({ id, title, ...r }),
			(e: unknown) => {
				if (report.aborted) throw e;
				return {
					id,
					title,
					status: "fail" as const,
					notes: [e instanceof Error ? e.message : String(e)],
					data: {},
				};
			},
		);
		report.steps.push(step);
		options.onStep(step);
	};
	const skip = (id: string, title: string, why: string) => {
		const step: ProbeStep = {
			id,
			title,
			status: "skip",
			notes: [why],
			data: {},
		};
		report.steps.push(step);
		options.onStep(step);
	};

	const cleanups: Array<() => void | Promise<void>> = [];
	let disconnect: () => void = () => {};

	const run = async () => {
		const conn = await options.transport("pick");
		disconnect = () => conn.disconnect();
		const profile = await identifyPad(conn);
		const notifyId = shortId(profile.notifyUuid);
		cleanups.push(
			conn.onDisconnect(() => {
				report.aborted = true;
				report.error = "pad disconnected";
				runChecks();
			}),
		);

		const read = async (service: string, uuid: string) => {
			const char = await conn.getOptionalCharacteristic(service, uuid);
			return char ? await char.readValue() : undefined;
		};

		let inclineMaxPct = INCLINE_EDGES_PCT[1] ?? 0;
		await runStep(
			"discovery",
			"Discovery: features, speed and incline range",
			async () => {
				const notes: string[] = [];
				const featuresView = await read(FTMS_SERVICE_UUID, FTMS_FEATURE_UUID);
				const rangeView = await read(FTMS_SERVICE_UUID, FTMS_SPEED_RANGE_UUID);
				const inclineView = await read(
					FTMS_SERVICE_UUID,
					FTMS_INCLINE_RANGE_UUID,
				);
				const features = featuresView ? parseFtmsFeatures(featuresView) : null;
				const range = rangeView ? parseSupportedSpeedRange(rangeView) : null;
				// 2AD5: min i16, max i16, step u16, all in 0.1 %
				const inclineRange =
					inclineView && inclineView.byteLength >= 6
						? {
								minPct: inclineView.getInt16(0, true) / TENTH,
								maxPct: inclineView.getInt16(2, true) / TENTH,
								stepPct: inclineView.getUint16(4, true) / TENTH,
							}
						: null;
				if (inclineRange) inclineMaxPct = inclineRange.maxPct;
				if (!features) notes.push("no 2ACC features characteristic");
				if (!range) notes.push("no 2AD4 speed range characteristic");
				return {
					status: features && range ? "pass" : "fail",
					notes,
					data: { features, speedRange: range, inclineRange },
				};
			},
		);

		const treadmill = await conn.getCharacteristic(
			FTMS_SERVICE_UUID,
			FTMS_TREADMILL_DATA_UUID,
		);
		const notify = await conn.getOptionalCharacteristic(
			profile.serviceUuid,
			profile.notifyUuid,
		);
		const commandChar = await conn.getOptionalCharacteristic(
			profile.serviceUuid,
			profile.commandUuid,
		);
		if (commandChar) {
			live.pad = {
				profile,
				char: shortId(profile.commandUuid),
				write: (v) => commandChar.writeValueWithResponse(v),
			};
		}

		// logged only: the probe reads speed from the pad's status frames
		cleanups.push(
			await treadmill.startNotifications((view) => {
				log("rx", "2ACD", bytesOf(view));
			}),
		);
		if (notify) {
			cleanups.push(
				await notify.startNotifications((view) => {
					log("rx", notifyId, bytesOf(view));
					const frame = profile.parseNotification(view);
					if (frame?.kind === "status") {
						live.status = frame.status;
						live.statusFrameLen = view.byteLength;
						if (frame.speedKmh !== undefined) live.speedKmh = frame.speedKmh;
						if (frame.inclinePct !== undefined) {
							live.inclinePct = frame.inclinePct;
						}
					}
					if (frame?.kind === "ack") {
						ackOps.push(frame.op);
					}
					if (frame?.kind === "handshake-ack") live.handshakeAck = true;
					runChecks();
				}),
			);
		}

		// logged only: Underfoot subscribes to these too, and the pad may gate control on them
		const extras: Array<[string, BleCharacteristic | undefined]> = [
			[
				"2ADA",
				await conn.getOptionalCharacteristic(
					FTMS_SERVICE_UUID,
					FTMS_MACHINE_STATUS_UUID,
				),
			],
			[
				"2AD3",
				await conn.getOptionalCharacteristic(
					FTMS_SERVICE_UUID,
					FTMS_TRAINING_STATUS_UUID,
				),
			],
		];
		for (const n of profile.probeNotify) {
			extras.push([
				shortId(n.characteristicUuid),
				await conn.getOptionalCharacteristic(
					n.serviceUuid,
					n.characteristicUuid,
				),
			]);
		}
		for (const [name, extra] of extras) {
			if (!extra) continue;
			cleanups.push(
				await extra.startNotifications((view) => {
					log("rx", name, bytesOf(view));
				}),
			);
		}

		const handshake = async (
			write: (v: Uint8Array<ArrayBuffer>) => Promise<void>,
		) => {
			live.handshakeAck = false;
			await sendHandshake(
				profile,
				async (frame) => {
					log("tx", shortId(profile.commandUuid), [...frame]);
					await write(frame);
				},
				sleep,
			);
			return waitUntil(() => live.handshakeAck, timing.ackMs);
		};

		await runStep(
			"handshake",
			"Pad handshake",
			async (): ReturnType<StepBody> => {
				if (!live.pad) {
					return {
						status: "skip",
						notes: ["pad has no command characteristic"],
						data: {},
					};
				}
				const ackMs = await handshake(live.pad.write);
				return {
					status: ackMs === null ? "fail" : "pass",
					notes: ackMs === null ? [`no handshake reply on ${notifyId}`] : [],
					data: { ackMs },
				};
			},
		);

		await runStep("status-stream", "Pad reports its status", async () => {
			const firstMs = await waitUntil(
				() => live.status !== undefined,
				timing.replyMs * 2,
			);
			return {
				status: firstMs !== null ? "pass" : "fail",
				notes:
					firstMs !== null
						? []
						: [
								"no status frame: close other apps and tabs holding the pad, or power-cycle it",
							],
				data: { firstMs },
			};
		});
		if (live.status === undefined) {
			report.error = `pad is not reporting status on ${notifyId}`;
			return;
		}

		let beltRunning = false;
		await runStep("start", "Start", async () => {
			const alreadyRunning = live.status === "running";
			const statusAtSend = live.status ?? null;
			live.beltMayRun = true;
			const outcome = await command(pad().profile.start());
			const countdownMs = await waitUntil(
				() => live.status === "countdown",
				timing.idleStartMs,
			);
			const runningMs = await waitUntil(
				() => live.status === "running" && live.speedKmh > 0,
				timing.settleMs,
			);
			beltRunning = runningMs !== null;
			live.beltMayRun = beltRunning;
			return {
				status: beltRunning ? "pass" : "fail",
				notes: beltRunning ? [] : ["belt did not start after the start frame"],
				data: {
					alreadyRunning,
					statusAtSend,
					outcome,
					countdownMs,
					runningMs,
					runningFrameLen: live.statusFrameLen,
					speedKmh: live.speedKmh,
				},
			};
		});

		if (beltRunning) {
			await runStep("edges", "Speed and incline edges", async () => {
				const speeds: Json[] = [];
				for (const target of LOW_EDGE_KMH) speeds.push(await setSpeed(target));
				await setSpeed(BASE_KMH);
				const inclines: Json[] = [];
				for (const pct of [
					...INCLINE_EDGES_PCT.map((p) => Math.min(p, inclineMaxPct)),
					0,
				]) {
					inclines.push(await setIncline(pct));
				}
				return { status: "pass", notes: [], data: { speeds, inclines } };
			});

			await runStep("pause-resume", "Pause and resume", async () => {
				const pauseOutcome = await command(pad().profile.pause());
				const pausedMs = await waitUntil(
					() => live.status === "paused" && live.speedKmh === 0,
					timing.settleMs,
				);
				const resumeOutcome = await send(pad().profile.resume(), undefined);
				const runningMs = await waitUntil(
					() => live.status === "running",
					timing.settleMs,
				);
				return {
					status: pausedMs !== null && runningMs !== null ? "pass" : "fail",
					notes: [],
					data: {
						pauseOutcome,
						pausedMs,
						resumeOutcome,
						runningMs,
						speedAfterResumeKmh: live.speedKmh,
					},
				};
			});
		} else {
			skip("edges", "Speed and incline edges", "belt did not start");
			skip("pause-resume", "Pause and resume", "belt did not start");
		}

		await runStep("stop", "Stop", async () => {
			const outcome = await command(pad().profile.stop());
			const idleMs = await waitUntil(
				() =>
					(live.status === "idle" || live.status === "stopped") &&
					live.speedKmh === 0,
				timing.settleMs,
			);
			live.beltMayRun = idleMs === null;
			const ignored = outcome.kind !== "reply" && live.speedKmh > 0;
			if (ignored) raiseAlert();
			return {
				status: idleMs !== null ? "pass" : "fail",
				notes: ignored ? [STOP_ALERT] : [],
				data: { outcome, idleMs, finalStatus: live.status ?? null },
			};
		});

		// whether the start frame works right after a stop (status stopped) or only once the pad has settled to idle (00)
		const variants: Array<{
			name: string;
			prepare: () => Promise<unknown>;
			run: () => Promise<Json[]>;
		}> = [
			{
				name: "start frame right after stop (status stopped)",
				prepare: async () => {},
				run: async () => [await command(pad().profile.start())],
			},
			{
				name: "start frame once idle (status idle)",
				prepare: () => waitUntil(() => live.status === "idle", timing.settleMs),
				run: async () => [await command(pad().profile.start())],
			},
		];
		await runStep(
			"start-gating",
			"Start after a stop: does it need the pad to be idle",
			async () => {
				const tried: Json[] = [];
				for (const variant of variants) {
					await variant.prepare();
					const statusAtSend = live.status ?? null;
					live.beltMayRun = true;
					const outcomes = await variant.run();
					const countdownMs = await waitUntil(
						() => live.status === "countdown" || live.status === "running",
						timing.idleStartMs,
					);
					tried.push({
						variant: variant.name,
						statusAtSend,
						outcomes,
						countdownMs,
					});
					if (countdownMs === null) {
						live.beltMayRun = false;
						continue;
					}
					await waitUntil(() => live.status === "running", timing.settleMs);
					await command(pad().profile.stop());
					await waitUntil(
						() =>
							(live.status === "idle" || live.status === "stopped") &&
							live.speedKmh === 0,
						timing.settleMs,
					);
					live.beltMayRun = false;
				}
				const worked = tried.filter(
					(t) =>
						typeof t === "object" &&
						t !== null &&
						!Array.isArray(t) &&
						t.countdownMs !== null,
				);
				return {
					status: worked.length > 0 ? "pass" : "fail",
					notes: [
						`${worked.length} of ${variants.length} variants started the belt`,
					],
					data: { tried },
				};
			},
		);
	};

	const done = run()
		.catch((e: unknown) => {
			if (report.error === null) {
				report.error = e instanceof Error ? e.message : String(e);
			}
		})
		.then(async () => {
			if (live.beltMayRun) await emergencyStop();
			for (const cleanup of cleanups) {
				await Promise.resolve(cleanup()).catch(() => {});
			}
			disconnect();
			return report;
		});

	return {
		done,
		abort() {
			report.aborted = true;
			void emergencyStop();
			runChecks();
		},
	};
}
