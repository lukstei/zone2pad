import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Button } from "#/components/ui/button";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "#/components/ui/table";
import {
	PROBE_TIMING,
	type ProbeHandle,
	type ProbeReport,
	type ProbeStep,
	runPadProbe,
} from "#/devices/ble/padProbe";
import { walkingPadBleTransport } from "#/devices/ble/webBluetooth";
import { getApp } from "#/stores/app";

export const Route = createFileRoute("/probe")({ component: Probe });

type RunState =
	| { status: "idle" }
	| { status: "running"; current: string; alert: string | null }
	| { status: "done"; report: ProbeReport };

function download(report: ProbeReport) {
	const url = URL.createObjectURL(
		new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }),
	);
	const a = document.createElement("a");
	a.href = url;
	a.download = `pad-probe-${report.startedAt.replaceAll(":", "-")}.json`;
	a.click();
	URL.revokeObjectURL(url);
}

function Probe() {
	const [clear, setClear] = useState(false);
	const [run, setRun] = useState<RunState>({ status: "idle" });
	const [steps, setSteps] = useState<ProbeStep[]>([]);
	const handle = useRef<ProbeHandle | undefined>(undefined);

	// closing the tab mid-run must still stop the belt
	useEffect(() => {
		const stop = () => handle.current?.abort();
		window.addEventListener("beforeunload", stop);
		return () => {
			window.removeEventListener("beforeunload", stop);
			stop();
		};
	}, []);

	const start = () => {
		setSteps([]);
		setRun({ status: "running", current: "connecting", alert: null });
		const h = runPadProbe({
			transport: walkingPadBleTransport(getApp().rememberedPad),
			timing: PROBE_TIMING,
			sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
			now: () => performance.now(),
			onStepStart: (current) =>
				setRun((prev) => ({
					status: "running",
					current,
					alert: prev.status === "running" ? prev.alert : null,
				})),
			onAlert: (alert) =>
				setRun((prev) =>
					prev.status === "running" ? { ...prev, alert } : prev,
				),
			onStep: (step) => setSteps((prev) => [...prev, step]),
		});
		handle.current = h;
		void h.done.then((report) => {
			handle.current = undefined;
			setRun({ status: "done", report });
		});
	};

	return (
		<div className="space-y-6 py-8">
			<h1 className="text-lg font-semibold">Pad probe</h1>
			<p className="max-w-2xl text-sm text-muted-foreground">
				Sends every command the app uses to the real pad and records the
				answers, accepted speed range, ramp rate and command interval. The belt
				moves: keep it clear of people, stand next to it.
			</p>

			<div className="flex flex-wrap items-end gap-4">
				<label className="flex items-center gap-2 text-sm">
					<input
						type="checkbox"
						checked={clear}
						onChange={(e) => setClear(e.target.checked)}
					/>
					Belt is clear, I am next to the pad
				</label>
				<Button disabled={!clear || run.status === "running"} onClick={start}>
					Choose pad and run
				</Button>
				<Button
					variant="destructive"
					size="lg"
					disabled={run.status !== "running"}
					onClick={() => handle.current?.abort()}
				>
					STOP
				</Button>
				{run.status === "done" && (
					<Button variant="outline" onClick={() => download(run.report)}>
						Download report (JSON)
					</Button>
				)}
			</div>

			{run.status === "running" && (
				<p className="status-mono">Running: {run.current}</p>
			)}
			{run.status === "running" && run.alert && (
				<p
					role="alert"
					className="rounded-md bg-destructive p-6 text-2xl font-bold text-destructive-foreground"
				>
					{run.alert}
				</p>
			)}
			{run.status === "done" && run.report.alert && (
				<p
					role="alert"
					className="rounded-md bg-destructive p-6 text-2xl font-bold text-destructive-foreground"
				>
					{run.report.alert}
				</p>
			)}
			{run.status === "done" && run.report.error && (
				<p className="text-sm text-destructive-foreground">
					Ended early: {run.report.error}
				</p>
			)}

			<Table>
				<TableHeader>
					<TableRow>
						<TableHead>Step</TableHead>
						<TableHead>Result</TableHead>
						<TableHead>Notes</TableHead>
					</TableRow>
				</TableHeader>
				<TableBody>
					{steps.map((s) => (
						<TableRow key={s.id}>
							<TableCell>{s.title}</TableCell>
							<TableCell className="status-mono">{s.status}</TableCell>
							<TableCell className="text-sm text-muted-foreground">
								{s.notes.join("; ")}
							</TableCell>
						</TableRow>
					))}
				</TableBody>
			</Table>
		</div>
	);
}
