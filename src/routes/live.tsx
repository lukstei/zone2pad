import { createFileRoute } from "@tanstack/react-router";
import { useSelector } from "@tanstack/react-store";
import type { ReactNode } from "react";
import {
	useApp,
	useHrmState,
	useNow,
	usePadState,
} from "#/components/AppProvider";
import { ConnectionWarnings } from "#/components/ConnectionWarnings";
import { HrChart } from "#/components/HrChart";
import { SplitStrip } from "#/components/SplitStrip";
import { WorkoutPanel } from "#/components/WorkoutPanel";
import { warmupEndSec } from "#/domain/warmup";
import { zoneForHr } from "#/domain/zones";
import { formatDuration } from "#/lib/format";
import {
	averageHr,
	distanceKm,
	elapsedSec,
	steadySamples,
} from "#/stores/selectors";

export const Route = createFileRoute("/live")({ component: Live });

const STATUS_LABEL = {
	idle: "Standby",
	running: "Running",
	paused: "Paused",
	finished: "Finished",
} as const;

function Readout({
	label,
	value,
	unit,
}: {
	label: string;
	value: ReactNode;
	unit?: string;
}) {
	return (
		<div>
			<dt className="label-mono">{label}</dt>
			<dd className="num mt-2 text-[1.75rem] leading-none font-medium">
				{value}
				{unit && <span className="label-mono ml-2">{unit}</span>}
			</dd>
		</div>
	);
}

function Live() {
	const { session, settings } = useApp();
	const padState = usePadState();
	const hrmState = useHrmState();
	const now = useNow(1000);
	const sessionState = useSelector(session, (s) => s);
	const settingsState = useSelector(settings, (s) => s);
	const thresholds =
		settingsState.status === "configured"
			? settingsState.zoneThresholds
			: undefined;

	const reading = hrmState.reading;
	const speed = padState.belt.status === "running" ? padState.belt.speed : 0;

	const samples = sessionState.status === "idle" ? [] : sessionState.samples;
	const timing =
		sessionState.status === "idle"
			? undefined
			: {
					elapsed: elapsedSec(
						sessionState.startedAt,
						sessionState.status === "finished"
							? sessionState.endedAt
							: sessionState.status === "paused"
								? sessionState.pausedAt
								: now,
					),
					total: sessionState.workout.durationSec,
				};

	const warmupEnd =
		thresholds && sessionState.status !== "idle"
			? warmupEndSec({
					warmupSec: sessionState.workout.warmupSec,
					samples,
					thresholds,
				})
			: undefined;

	const warmupTotalSec =
		sessionState.status === "idle" ? undefined : sessionState.workout.warmupSec;
	const avgHrRaw =
		thresholds && sessionState.status !== "idle"
			? averageHr(
					steadySamples({
						samples,
						warmupSec: sessionState.workout.warmupSec,
						thresholds,
					}),
				)
			: undefined;
	const avgHr = avgHrRaw === undefined ? undefined : Math.round(avgHrRaw);

	const zone =
		reading.status === "ok" && thresholds
			? zoneForHr(reading.hr, thresholds)
			: undefined;
	const sessionLabel =
		sessionState.status === "idle"
			? "—"
			: sessionState.workout.id.slice(0, 4).toUpperCase();

	return (
		<div className="pb-10">
			<div className="flex items-center justify-between border-b border-border py-3">
				<span className="label-mono">Session {sessionLabel}</span>
				<span className="label-mono">{STATUS_LABEL[sessionState.status]}</span>
			</div>

			<ConnectionWarnings />

			<div className="grid gap-x-12 gap-y-8 pt-6 lg:grid-cols-[minmax(300px,380px)_1fr]">
				<div className="flex flex-col justify-between gap-10">
					<div>
						<p
							className={
								reading.status === "ok"
									? "num text-hi-vis leading-[0.78] tracking-[-0.045em]"
									: "num text-muted-foreground leading-[0.78] tracking-[-0.045em]"
							}
							style={{ fontSize: "clamp(96px, 13vw, 190px)" }}
						>
							{reading.status === "ok" ? Math.round(reading.hr) : "--"}
						</p>
						<div className="mt-3 flex items-center gap-4">
							<span className="status-mono text-muted-foreground">
								{reading.status === "ok" ? "BPM" : "Signal lost"}
							</span>
							{zone && (
								<span className="status-mono text-foreground">
									Zone {zone === 1 ? "1 · low" : zone === 2 ? "2" : "3 · high"}
								</span>
							)}
						</div>
						{thresholds && (
							<div className="mt-5 inline-flex items-center gap-3 border border-border px-3 py-[7px]">
								<span className="status-mono text-foreground">
									Zone {zone ?? "—"}
								</span>
								<span className="h-3.5 w-px bg-border" />
								<span className="status-mono text-muted-foreground">
									Target {thresholds.z1z2}–{thresholds.z2z3}
								</span>
							</div>
						)}
						{warmupEnd !== undefined && warmupEnd > 0 && timing && (
							<p className="status-mono mt-3 text-muted-foreground">
								{timing.elapsed < warmupEnd
									? `Warm-up ${formatDuration(warmupEnd - timing.elapsed)} left`
									: warmupTotalSec !== undefined &&
											timing.elapsed < warmupTotalSec
										? "Warm-up ended early"
										: "Warm-up complete"}
							</p>
						)}
					</div>

					<dl className="grid grid-cols-2 gap-x-8 gap-y-7">
						<Readout label="Speed" value={speed.toFixed(1)} unit="km/h" />
						<Readout
							label="Incline"
							value={padState.incline.toFixed(1)}
							unit="%"
						/>
						<Readout
							label="Distance"
							value={distanceKm(samples).toFixed(2)}
							unit="km"
						/>
						<Readout
							label="Avg HR"
							value={avgHr === undefined ? "—" : avgHr}
							unit="bpm"
						/>
					</dl>
				</div>

				<div className="min-w-0">
					{samples.length === 0 ? (
						<div className="flex h-full min-h-60 items-center justify-center border border-border">
							<p className="label-mono">
								Samples appear here every 10 seconds once a workout is running.
							</p>
						</div>
					) : (
						<HrChart
							samples={samples}
							thresholds={thresholds}
							warmupEndSec={warmupEnd}
						/>
					)}
				</div>
			</div>

			{timing && (
				<div className="mt-8">
					<SplitStrip
						elapsed={timing.elapsed}
						total={timing.total}
						samples={samples}
						warmupEnd={warmupEnd}
						thresholds={thresholds}
					/>
					<div className="status-mono mt-2 flex justify-between text-muted-foreground">
						<span>{formatDuration(timing.elapsed)} elapsed</span>
						<span>
							{formatDuration(timing.total - timing.elapsed)} remaining
						</span>
					</div>
				</div>
			)}

			<div className="mt-8">
				<WorkoutPanel />
			</div>
		</div>
	);
}
