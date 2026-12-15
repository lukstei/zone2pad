import { useSelector } from "@tanstack/react-store";
import { Bluetooth, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { isHrGlitchActive } from "#/domain/adjust";
import { isWarmup } from "#/domain/warmup";
import { useApp, useHrmState, usePadState } from "./AppProvider";
import { Alert, AlertDescription, AlertTitle } from "./ui/alert";
import { Button } from "./ui/button";

function DisconnectedAlert({
	title,
	message,
	ble,
	onDismiss,
	action,
}: {
	title: string;
	message: string;
	onDismiss?: () => void;
	action?: { label: string; run: () => Promise<void> };
	ble?: {
		label: string;
		connecting: boolean;
		onConnect: () => Promise<void>;
	};
}) {
	const [connectError, setConnectError] = useState<string>();

	const attempt = async (run: () => Promise<void>) => {
		setConnectError(undefined);
		try {
			await run();
		} catch (e) {
			setConnectError(e instanceof Error ? e.message : String(e));
		}
	};
	const handleConnect = () => (ble ? attempt(ble.onConnect) : undefined);

	return (
		<Alert variant="destructive">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<div className="flex items-center gap-3">
					<TriangleAlert className="size-4 shrink-0" />
					<div>
						<AlertTitle>{title}</AlertTitle>
						<AlertDescription>{message}</AlertDescription>
					</div>
				</div>
				{action && (
					<Button
						size="sm"
						variant="outline"
						onClick={() => attempt(action.run)}
					>
						{action.label}
					</Button>
				)}
				{onDismiss && (
					<Button size="sm" variant="outline" onClick={onDismiss}>
						Dismiss
					</Button>
				)}
				{ble && (
					<Button
						size="sm"
						variant="outline"
						disabled={ble.connecting}
						onClick={handleConnect}
					>
						<Bluetooth />
						{ble.connecting ? "Connecting…" : ble.label}
					</Button>
				)}
			</div>
			{connectError && (
				<AlertDescription className="text-sm">{connectError}</AlertDescription>
			)}
		</Alert>
	);
}

export function ConnectionWarnings() {
	const {
		padMode,
		padConnecting,
		hrmMode,
		hrmConnecting,
		session,
		settings,
		fileBackup,
		runner,
		loopError,
		connectPad,
		connectHrm,
	} = useApp();
	const mode = useSelector(padMode, (m) => m);
	const connecting = useSelector(padConnecting, (c) => c);
	const currentHrmMode = useSelector(hrmMode, (m) => m);
	const hrmIsConnecting = useSelector(hrmConnecting, (c) => c);
	const sessionState = useSelector(session, (s) => s);
	const sessionStatus = sessionState.status;
	const settingsState = useSelector(settings, (s) => s);
	const loopErrorMessage = useSelector(loopError, (e) => e);
	const backup = useSelector(fileBackup.state, (s) => s);
	const padState = usePadState();
	const hrmState = useHrmState();

	const padDisconnected = padState.connection.status === "disconnected";
	const hrmDisconnected = hrmState.connection.status === "disconnected";
	const workoutActive =
		sessionStatus === "running" || sessionStatus === "paused";
	// while a workout runs the app steers only a running belt, so a stopped belt means nothing controls the pad
	const beltStopped =
		sessionStatus === "running" &&
		!padDisconnected &&
		padState.belt.status === "stopped";
	const lastSample =
		sessionState.status === "running" ? sessionState.samples.at(-1) : undefined;
	const hrGlitchHeld =
		sessionState.status === "running" &&
		!padDisconnected &&
		!hrmDisconnected &&
		settingsState.status === "configured" &&
		lastSample !== undefined &&
		// edge case: a real HR drop while the belt is stopped is not a held glitch; nothing is being held
		lastSample.speed > 0 &&
		!isWarmup({
			elapsedSec: lastSample.t,
			warmupSec: sessionState.workout.warmupSec,
			samples: sessionState.samples,
			thresholds: settingsState.zoneThresholds,
		}) &&
		isHrGlitchActive(sessionState.samples);

	return (
		<div className="max-w-2xl">
			{padDisconnected && (
				<DisconnectedAlert
					key={`pad-${mode}`}
					title="Walking pad disconnected"
					message={
						mode === "ble" && workoutActive
							? "The workout is not being controlled and the belt may still be moving. Reconnect now, or stop the belt with the remote."
							: mode === "ble"
								? "Connect your Bluetooth walking pad before starting."
								: "Commands are rejected until it reconnects."
					}
					ble={
						mode === "ble"
							? {
									label: "Connect pad",
									connecting,
									onConnect: connectPad,
								}
							: undefined
					}
				/>
			)}
			{beltStopped && (
				<DisconnectedAlert
					title="Walking pad stopped"
					message="The belt is not running, so the workout sends no commands. Restart it to continue from its current speed, or stop the workout."
					action={{ label: "Restart belt", run: () => runner.restartBelt() }}
				/>
			)}
			{loopErrorMessage !== undefined && workoutActive && (
				<DisconnectedAlert
					title="Workout control error"
					message={loopErrorMessage}
					onDismiss={() => loopError.setState(() => undefined)}
				/>
			)}
			{hrmDisconnected && (
				<DisconnectedAlert
					key={`hrm-${currentHrmMode}`}
					title="Heart-rate monitor disconnected"
					message={
						currentHrmMode === "ble" &&
						sessionStatus !== "idle" &&
						sessionStatus !== "finished"
							? "Speed is held constant. Reconnect your heart-rate monitor to resume HR tracking."
							: currentHrmMode === "ble"
								? "Connect your Bluetooth heart-rate monitor before starting."
								: "Speed is held constant until it reconnects."
					}
					ble={
						currentHrmMode === "ble"
							? {
									label: "Connect HRM",
									connecting: hrmIsConnecting,
									onConnect: connectHrm,
								}
							: undefined
					}
				/>
			)}
			{backup.status === "needs-permission" && backup.unsynced && (
				<DisconnectedAlert
					title="Backup file needs reconnect"
					message={`New changes are in browser storage only until ${backup.fileName} is reconnected.`}
					action={{
						label: `Reconnect ${backup.fileName}`,
						run: () => fileBackup.reconnect(),
					}}
				/>
			)}
			{backup.status === "error" && (
				<DisconnectedAlert
					title="Backup file sync failed"
					message={backup.message}
					action={{
						label: "Retry sync",
						run: () => fileBackup.syncNow(),
					}}
				/>
			)}
			{hrGlitchHeld && (
				<Alert>
					<AlertTitle>Sudden HR drop ignored</AlertTitle>
					<AlertDescription>
						Speed is held steady while heart rate recovers. Check watch strap
						fit if this repeats.
					</AlertDescription>
				</Alert>
			)}
		</div>
	);
}
