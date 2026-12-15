import { createFileRoute, Link } from "@tanstack/react-router";
import { useSelector } from "@tanstack/react-store";
import { useState } from "react";
import {
	useApp,
	useHrmState,
	useNow,
	usePadState,
} from "#/components/AppProvider";
import { DebugJson, DebugSection } from "#/components/DebugState";
import { Button } from "#/components/ui/button";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "#/components/ui/table";
import type { DeviceMode } from "#/stores/app";
import { currentZone, elapsedSec } from "#/stores/selectors";

export const Route = createFileRoute("/debug")({ component: Debug });

const LAST_SAMPLES = 10;
const LOG_LINES = 60;

function Debug() {
	const {
		padMode,
		hrmMode,
		inclineSupported,
		controller,
		settings,
		session,
		history,
		setHrmDropout,
		padLog,
		hrmLog,
		padConnecting,
		hrmConnecting,
		setPadMode,
		setHrmMode,
	} = useApp();
	const mode = useSelector(padMode, (m) => m);
	const currentHrmMode = useSelector(hrmMode, (m) => m);
	const padState = usePadState();
	const hrmState = useHrmState();
	const now = useNow(1000);
	const sessionState = useSelector(session, (s) => s);
	const settingsState = useSelector(settings, (s) => s);
	const historyState = useSelector(history, (h) => h);
	const padIsConnecting = useSelector(padConnecting, (c) => c);
	const hrmIsConnecting = useSelector(hrmConnecting, (c) => c);
	const [modeError, setModeError] = useState<string>();
	const workoutActive =
		sessionState.status === "running" || sessionState.status === "paused";
	function switchMode(set: () => void) {
		setModeError(undefined);
		try {
			set();
		} catch (e) {
			setModeError(e instanceof Error ? e.message : String(e));
		}
	}

	const dropout =
		currentHrmMode === "mock" &&
		hrmState.connection.status === "connected" &&
		hrmState.reading.status === "lost";
	const samples = sessionState.status === "idle" ? [] : sessionState.samples;
	const zone =
		settingsState.status === "configured"
			? currentZone(samples, settingsState.zoneThresholds)
			: undefined;
	const elapsed =
		sessionState.status === "idle"
			? undefined
			: elapsedSec(
					sessionState.startedAt,
					sessionState.status === "finished"
						? sessionState.endedAt
						: sessionState.status === "paused"
							? sessionState.pausedAt
							: now,
				);

	return (
		<div className="grid gap-4 lg:grid-cols-2">
			<DebugSection title="Device mode">
				<p className="text-muted-foreground">
					Mock devices simulate a walking pad and a heart-rate sensor without
					hardware.
				</p>
				<ModeToggle
					label="Pad"
					mode={mode}
					disabled={workoutActive || padIsConnecting}
					onSetMode={(m) => switchMode(() => setPadMode(m))}
				/>
				<ModeToggle
					label="HRM"
					mode={currentHrmMode}
					disabled={workoutActive || hrmIsConnecting}
					onSetMode={(m) => switchMode(() => setHrmMode(m))}
				/>
				{modeError && <p className="text-sm text-signal">{modeError}</p>}
			</DebugSection>
			<DebugSection title="Pad probe">
				<p className="text-muted-foreground">
					Runs every pad command against the real pad and saves a JSON report.
				</p>
				<Button asChild variant="outline" size="sm">
					<Link to="/probe">Open probe</Link>
				</Button>
			</DebugSection>
			<DebugSection title="Walking pad">
				<DebugJson
					value={{ mode, inclineSupported: inclineSupported(), ...padState }}
				/>
			</DebugSection>
			<EventLogSection
				title="Pad event log (BLE, this page load only)"
				prefix="pad-log"
				entries={padLog()}
			/>
			<EventLogSection
				title="HRM event log (BLE, this page load only)"
				prefix="hrm-log"
				entries={hrmLog()}
			/>
			<DebugSection title="Controller (current vs target)">
				<DebugJson value={controller.state} />
			</DebugSection>
			<DebugSection title="Heart-rate monitor">
				<DebugJson value={{ mode: currentHrmMode, ...hrmState }} />
				{currentHrmMode === "mock" && (
					<Button
						variant="outline"
						size="sm"
						onClick={() => setHrmDropout(!dropout)}
					>
						{dropout ? "End HRM dropout" : "Simulate HRM dropout"}
					</Button>
				)}
			</DebugSection>
			<DebugSection title="Session & derived values">
				<p>status: {sessionState.status}</p>
				<p>
					elapsed: {elapsed === undefined ? "—" : `${elapsed.toFixed(1)} s`}
				</p>
				<p>current zone (latest sample): {zone ?? "—"}</p>
				<p>samples: {samples.length}</p>
				<p className="text-muted-foreground">
					Runner exposes only startSession / stopSession; its 10 s decision and
					1 s tick loops have no readable state.
				</p>
			</DebugSection>
			<DebugSection title={`Last ${LAST_SAMPLES} samples`}>
				<Table>
					<TableHeader>
						<TableRow>
							<TableHead>t (s)</TableHead>
							<TableHead>HR</TableHead>
							<TableHead>Speed</TableHead>
							<TableHead>Incline</TableHead>
						</TableRow>
					</TableHeader>
					<TableBody>
						{samples
							.slice(-LAST_SAMPLES)
							.reverse()
							.map((s) => (
								<TableRow key={s.t}>
									<TableCell>{s.t.toFixed(1)}</TableCell>
									<TableCell>{s.hr.toFixed(0)}</TableCell>
									<TableCell>{s.speed.toFixed(2)}</TableCell>
									<TableCell>{s.incline.toFixed(1)}</TableCell>
								</TableRow>
							))}
					</TableBody>
				</Table>
			</DebugSection>
			<DebugSection title="Settings">
				<DebugJson value={settingsState} />
			</DebugSection>
			<DebugSection title="Raw session store">
				<DebugJson value={sessionState} />
			</DebugSection>
			<DebugSection title="Raw history store">
				<DebugJson value={historyState} />
			</DebugSection>
		</div>
	);
}

function ModeToggle({
	label,
	mode,
	disabled,
	onSetMode,
}: {
	label: string;
	mode: DeviceMode;
	disabled: boolean;
	onSetMode: (mode: DeviceMode) => void;
}) {
	return (
		<div className="flex items-center gap-2">
			<span className="label-mono w-12">{label}</span>
			{(["ble", "mock"] as const).map((m) => (
				<Button
					key={m}
					type="button"
					variant={mode === m ? "default" : "outline"}
					size="sm"
					disabled={disabled}
					onClick={() => onSetMode(m)}
				>
					{m === "ble" ? "BLE" : "Mock"}
				</Button>
			))}
		</div>
	);
}

function EventLogSection({
	title,
	prefix,
	entries,
}: {
	title: string;
	prefix: string;
	entries: readonly { atMs: number; text: string }[];
}) {
	return (
		<DebugSection title={title}>
			<Button
				variant="outline"
				size="sm"
				onClick={() => {
					const url = URL.createObjectURL(
						new Blob([JSON.stringify(entries, null, 2)], {
							type: "application/json",
						}),
					);
					const a = document.createElement("a");
					a.href = url;
					a.download = `${prefix}-${new Date().toISOString()}.json`;
					a.click();
					URL.revokeObjectURL(url);
				}}
			>
				Download full log
			</Button>
			<pre className="max-h-64 overflow-auto bg-secondary/50 p-3 text-muted-foreground">
				{entries
					.slice(-LOG_LINES)
					.reverse()
					.map(
						(e) => `${new Date(e.atMs).toISOString().slice(11, 23)} ${e.text}`,
					)
					.join("\n") || "no events yet"}
			</pre>
		</DebugSection>
	);
}
