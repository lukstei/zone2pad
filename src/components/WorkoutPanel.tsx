import { useSelector } from "@tanstack/react-store";
import { Pause, Play, Square } from "lucide-react";
import { useState } from "react";
import { isValidWorkoutSetup, type WorkoutSetup } from "#/stores/setupStore";
import { useApp, useHrmState, usePadState } from "./AppProvider";
import { SettingsDialog } from "./SettingsDialog";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";

function parseDraftSetup(
	minutes: string,
	startSpeed: string,
	incline: string,
	warmupMinutes: string,
): WorkoutSetup | undefined {
	if (
		minutes === "" ||
		startSpeed === "" ||
		incline === "" ||
		warmupMinutes === ""
	) {
		return undefined;
	}
	const candidate: WorkoutSetup = {
		durationMin: Number(minutes),
		startSpeed: Number(startSpeed),
		incline: Number(incline),
		warmupMin: Number(warmupMinutes),
	};
	return isValidWorkoutSetup(candidate) ? candidate : undefined;
}

export function WorkoutPanel() {
	const {
		pad,
		padMode,
		padConnecting,
		hrm,
		hrmMode,
		hrmConnecting,
		inclineSupported,
		controller,
		runner,
		session,
		settings,
		setup,
	} = useApp();
	const mode = useSelector(padMode, (m) => m);
	const connecting = useSelector(padConnecting, (c) => c);
	const currentHrmMode = useSelector(hrmMode, (m) => m);
	const hrmIsConnecting = useSelector(hrmConnecting, (c) => c);
	const padState = usePadState();
	const hrmState = useHrmState();
	const sessionStatus = useSelector(session, (s) => s.status);
	const settingsStatus = useSelector(settings, (s) => s.status);
	const configured = settingsStatus === "configured";
	const [minutes, setMinutes] = useState(() => String(setup.state.durationMin));
	const [startSpeed, setStartSpeed] = useState(() =>
		String(setup.state.startSpeed),
	);
	const [incline, setIncline] = useState(() => String(setup.state.incline));
	const [warmupMinutes, setWarmupMinutes] = useState(() =>
		String(setup.state.warmupMin),
	);
	const [expanded, setExpanded] = useState(false);
	const [error, setError] = useState<string>();
	// the pad takes several seconds to count down, during which the session is not yet running
	const [starting, setStarting] = useState(false);

	function updateDraft(
		patch: Partial<
			Record<"minutes" | "startSpeed" | "incline" | "warmupMinutes", string>
		>,
	) {
		const nextMinutes = patch.minutes ?? minutes;
		const nextSpeed = patch.startSpeed ?? startSpeed;
		const nextIncline = patch.incline ?? incline;
		const nextWarmup = patch.warmupMinutes ?? warmupMinutes;
		if (patch.minutes !== undefined) setMinutes(patch.minutes);
		if (patch.startSpeed !== undefined) setStartSpeed(patch.startSpeed);
		if (patch.incline !== undefined) setIncline(patch.incline);
		if (patch.warmupMinutes !== undefined)
			setWarmupMinutes(patch.warmupMinutes);
		const next = parseDraftSetup(
			nextMinutes,
			nextSpeed,
			nextIncline,
			nextWarmup,
		);
		if (next) setup.actions.update(next);
	}

	const parsedSetup = parseDraftSetup(
		minutes,
		startSpeed,
		incline,
		warmupMinutes,
	);
	const inclinePct = Number(incline);
	const valid = parsedSetup !== undefined;
	const paused = sessionStatus === "paused";
	const running = sessionStatus === "running" || paused;
	const idle = sessionStatus === "idle" || sessionStatus === "finished";
	const padConnected = padState.connection.status === "connected";
	const beltRunningAfterFinish =
		sessionStatus === "finished" &&
		padConnected &&
		padState.belt.status === "running";
	const hrmConnected = hrmState.connection.status === "connected";
	const padInclineSupported = inclineSupported();
	const inclineBlocked =
		mode === "ble" &&
		padConnected &&
		padInclineSupported === false &&
		inclinePct !== 0;
	// setup only opens while nothing is running
	const showSetup = expanded && idle;

	async function run(action: () => Promise<void>) {
		setError(undefined);
		try {
			await action();
		} catch (e) {
			setError(e instanceof Error ? e.message : String(e));
		}
	}

	return (
		<section className="border-t border-border pt-4">
			<div className="flex flex-wrap items-center gap-x-5 gap-y-3">
				<span className="label-mono">Setup</span>
				<span className="status-mono text-foreground">
					{minutes || "—"} min · {startSpeed || "—"} km/h · {incline || "—"} % ·{" "}
					{warmupMinutes || "—"} min warm-up
				</span>
				<div className="ml-auto flex items-center gap-2">
					{idle && (
						<Button
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => setExpanded((v) => !v)}
						>
							{showSetup ? "Hide" : "Edit"}
						</Button>
					)}
					{running ? (
						<>
							<Button
								variant="outline"
								size="sm"
								onClick={() =>
									run(async () =>
										paused ? runner.unpauseSession() : runner.pauseSession(),
									)
								}
							>
								{paused ? (
									<>
										<Play /> Resume
									</>
								) : (
									<>
										<Pause /> Pause
									</>
								)}
							</Button>
							<Button
								variant="destructive"
								size="sm"
								onClick={() => run(() => runner.stopSession())}
							>
								<Square /> Stop
							</Button>
						</>
					) : (
						<>
							{beltRunningAfterFinish && (
								<Button
									variant="destructive"
									size="sm"
									onClick={() => run(() => controller.stop())}
								>
									<Square /> Stop belt
								</Button>
							)}
							<Button
								size="sm"
								disabled={
									starting ||
									!configured ||
									!valid ||
									!padConnected ||
									!hrmConnected ||
									inclineBlocked
								}
								onClick={() => {
									if (!parsedSetup) return;
									setStarting(true);
									void run(() =>
										runner.startSession({
											id: crypto.randomUUID(),
											durationSec: parsedSetup.durationMin * 60,
											startSpeed: parsedSetup.startSpeed,
											incline: parsedSetup.incline,
											warmupSec: parsedSetup.warmupMin * 60,
										}),
									).finally(() => setStarting(false));
								}}
							>
								<Play /> {starting ? "Starting…" : "Start"}
							</Button>
						</>
					)}
				</div>
			</div>

			{showSetup && (
				<div className="mt-5 grid grid-cols-2 gap-4 md:grid-cols-4">
					<div className="space-y-2">
						<Label htmlFor="duration">Duration (min)</Label>
						<Input
							id="duration"
							type="number"
							inputMode="decimal"
							placeholder="e.g. 30"
							value={minutes}
							onChange={(e) => updateDraft({ minutes: e.target.value })}
						/>
					</div>
					<div className="space-y-2">
						<Label htmlFor="startSpeed">Start speed (km/h)</Label>
						<Input
							id="startSpeed"
							type="number"
							inputMode="decimal"
							step="0.1"
							value={startSpeed}
							onChange={(e) => updateDraft({ startSpeed: e.target.value })}
						/>
					</div>
					<div className="space-y-2">
						<Label htmlFor="incline">Incline (%)</Label>
						<Input
							id="incline"
							type="number"
							inputMode="decimal"
							step="0.5"
							value={incline}
							onChange={(e) => updateDraft({ incline: e.target.value })}
						/>
					</div>
					<div className="space-y-2">
						<Label htmlFor="warmup">Warm-up (min)</Label>
						<Input
							id="warmup"
							type="number"
							inputMode="decimal"
							step="0.5"
							value={warmupMinutes}
							onChange={(e) => updateDraft({ warmupMinutes: e.target.value })}
						/>
					</div>
				</div>
			)}

			{beltRunningAfterFinish && (
				<p className="status-mono mt-4 text-muted-foreground">
					{mode === "mock" || currentHrmMode === "mock"
						? "Workout finished (mock, not saved) — belt is still running."
						: "Workout finished & saved — belt is still running."}
				</p>
			)}
			{!configured && (
				<p className="status-mono mt-4 text-muted-foreground">
					{settingsStatus === "incomplete"
						? "Enter your resting heart rate in Training settings before starting."
						: "Set your heart-rate zone thresholds and resting heart rate before starting."}
				</p>
			)}
			{error && <p className="mt-3 text-sm text-signal">{error}</p>}
			{inclineBlocked && (
				<p className="mt-3 text-sm text-signal">
					Connected walking pad does not support incline (set to 0 %).
				</p>
			)}

			<div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-border pt-4">
				{mode === "ble" && padConnected && (
					<Button
						type="button"
						variant="outline"
						size="sm"
						disabled={running || connecting}
						onClick={() => run(() => pad.disconnect())}
					>
						Disconnect pad
					</Button>
				)}
				{currentHrmMode === "ble" && hrmConnected && (
					<Button
						type="button"
						variant="outline"
						size="sm"
						disabled={running || hrmIsConnecting}
						onClick={() => run(() => hrm.disconnect())}
					>
						Disconnect HRM
					</Button>
				)}
				<div className="ml-auto">
					<SettingsDialog />
				</div>
			</div>
		</section>
	);
}
