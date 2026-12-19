import { createFileRoute } from "@tanstack/react-router";
import { useSelector } from "@tanstack/react-store";
import { Download, HardDrive, RefreshCw, Trash2, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { useApp } from "#/components/AppProvider";
import { HrChart } from "#/components/HrChart";
import { ProgressChart } from "#/components/ProgressChart";
import { Button } from "#/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "#/components/ui/card";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "#/components/ui/dialog";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "#/components/ui/table";
import { warmupEndSec } from "#/domain/warmup";
import { formatDuration } from "#/lib/format";
import { cn } from "#/lib/utils";
import {
	averageHr,
	distanceKm,
	elapsedSec,
	type ProgressExclusion,
	progressByGroup,
	progressBySession,
	sessionProgressSamples,
	sessionSteadySamples,
	timeInZone2Sec,
} from "#/stores/selectors";
import type { FinishedSession } from "#/stores/sessionStore";

/** Index drift beyond this means the zone was too high (or the room too warm) that day; calibration doc: 5-8 %. */
const DRIFT_WARN_PCT = 5;

const EXCLUSION_LABELS: Record<ProgressExclusion, string> = {
	short: "too short",
	"hr-signal": "HR glitches",
	gaps: "missing samples",
};

export const Route = createFileRoute("/history")({ component: History });

function History() {
	const { history, session, fileBackup, exportData, importData } = useApp();
	const backup = useSelector(fileBackup.state, (s) => s);
	const sessionActive = useSelector(
		session,
		(s) => s.status === "running" || s.status === "paused",
	);
	const fileInput = useRef<HTMLInputElement>(null);
	const [importError, setImportError] = useState<string>();

	function download() {
		const url = URL.createObjectURL(
			new Blob([exportData()], { type: "application/json" }),
		);
		const a = document.createElement("a");
		a.href = url;
		a.download = `walkingpad-${new Date().toISOString().slice(0, 10)}.json`;
		a.click();
		URL.revokeObjectURL(url);
	}

	async function upload(file: File) {
		setImportError(undefined);
		try {
			importData(await file.text());
		} catch (e) {
			setImportError(e instanceof Error ? e.message : String(e));
		}
	}
	const finished = useSelector(history, (h) => h);
	const [selectedStart, setSelectedStart] = useState<number>();
	const [pendingDelete, setPendingDelete] = useState<FinishedSession>();
	const [chosenGroup, setChosenGroup] = useState<string>();
	const groups = progressByGroup(finished);
	const progressResults = progressBySession(finished);
	// default: the group of the most recent plotted session
	const latestGroup = groups
		.map((g) => ({ g, last: g.points.at(-1)?.startedAt ?? 0 }))
		.sort((a, b) => b.last - a.last)[0]?.g;
	const progressGroup = groups.find((g) => g.id === chosenGroup) ?? latestGroup;

	const sessions = [...finished].sort((a, b) => b.startedAt - a.startedAt);
	const selected = sessions.find((s) => s.startedAt === selectedStart);
	const selectedThresholds = selected?.calibration?.zoneThresholds;

	return (
		<div className="space-y-4">
			<div className="flex flex-wrap items-center gap-2 pt-4">
				<Button variant="outline" size="sm" onClick={download}>
					<Download /> Export
				</Button>
				<Button
					variant="outline"
					size="sm"
					disabled={sessionActive}
					onClick={() => fileInput.current?.click()}
				>
					<Upload /> Import (replaces history)
				</Button>
				<input
					ref={fileInput}
					type="file"
					accept="application/json,.json"
					className="hidden"
					onChange={(e) => {
						const file = e.target.files?.[0];
						e.target.value = "";
						if (file) void upload(file);
					}}
				/>
				{backup.status === "unlinked" && (
					<>
						<Button
							variant="outline"
							size="sm"
							onClick={() => void fileBackup.linkNewFile()}
						>
							<HardDrive /> Auto-save to file…
						</Button>
						<Button
							variant="outline"
							size="sm"
							onClick={() => void fileBackup.linkExistingFile()}
						>
							Open & link file…
						</Button>
					</>
				)}
				{backup.status === "needs-permission" && (
					<>
						<Button
							variant="outline"
							size="sm"
							onClick={() => void fileBackup.reconnect()}
						>
							<RefreshCw /> Reconnect {backup.fileName}
						</Button>
						<span
							className={cn(
								"status-mono",
								backup.unsynced ? "text-signal" : "text-muted-foreground",
							)}
						>
							{backup.unsynced
								? "Unsaved changes — click to sync"
								: "Reconnect file after reload"}
						</span>
						<Button
							variant="ghost"
							size="sm"
							onClick={() => void fileBackup.unlink()}
						>
							Unlink
						</Button>
					</>
				)}
				{backup.status === "synced" && (
					<>
						<span className="status-mono text-muted-foreground">
							Auto-saved to {backup.fileName} ·{" "}
							{new Date(backup.lastSyncedAt).toLocaleTimeString()}
						</span>
						<Button
							variant="ghost"
							size="sm"
							onClick={() => void fileBackup.unlink()}
						>
							Unlink
						</Button>
					</>
				)}
				{backup.status === "error" && (
					<>
						<Button
							variant="outline"
							size="sm"
							onClick={() => void fileBackup.syncNow()}
						>
							<RefreshCw /> Retry {backup.fileName ?? "file"}
						</Button>
						<span className="text-sm text-signal">{backup.message}</span>
						<Button
							variant="ghost"
							size="sm"
							onClick={() => void fileBackup.unlink()}
						>
							Unlink
						</Button>
					</>
				)}
				{backup.status === "unsupported" && (
					<span className="status-mono text-muted-foreground">
						Auto-save file requires Google Chrome
					</span>
				)}
				{importError && <p className="text-sm text-signal">{importError}</p>}
			</div>
			{progressGroup && (
				<Card>
					<CardHeader>
						<CardTitle>Fitness progress: net index (after warm-up)</CardTitle>
						<select
							className="status-mono w-fit rounded-sm border border-border bg-transparent px-2.5 py-1.5 text-foreground"
							value={progressGroup.id}
							onChange={(e) => setChosenGroup(e.target.value)}
						>
							{groups.map((g) => (
								<option key={g.id} value={g.id}>
									{`Incline ${g.incline} % · zone ${g.calibration.zoneThresholds.z1z2}–${g.calibration.zoneThresholds.z2z3} · resting ${g.calibration.restingHr}`}
								</option>
							))}
						</select>
					</CardHeader>
					<CardContent>
						<ProgressChart points={progressGroup.points} />
					</CardContent>
				</Card>
			)}
			<Card>
				<CardHeader>
					<CardTitle>Finished workouts</CardTitle>
				</CardHeader>
				<CardContent>
					{sessions.length === 0 ? (
						<p className="label-mono py-8">No finished workouts yet.</p>
					) : (
						<Table>
							<TableHeader>
								<TableRow>
									<TableHead>Date</TableHead>
									<TableHead>Duration</TableHead>
									<TableHead>Avg HR (from entry)</TableHead>
									<TableHead>Distance</TableHead>
									<TableHead>Time in zone 2</TableHead>
									<TableHead>Net index</TableHead>
									<TableHead>Index drift</TableHead>
									<TableHead className="w-10">
										<span className="sr-only">Actions</span>
									</TableHead>
								</TableRow>
							</TableHeader>
							<TableBody>
								{sessions.map((s) => {
									const steady = sessionSteadySamples(s);
									const avg = averageHr(sessionProgressSamples(s));
									const progress = progressResults.get(s.startedAt);
									const index = progress?.index;
									const drift = progress?.drift;
									const exclusion =
										progress && progress.exclusions.length > 0
											? `Excluded: ${progress.exclusions
													.map((reason) => EXCLUSION_LABELS[reason])
													.join(", ")}`
											: undefined;
									return (
										<TableRow
											key={s.startedAt}
											data-state={s === selected ? "selected" : undefined}
											className="cursor-pointer"
											tabIndex={0}
											onClick={() => setSelectedStart(s.startedAt)}
											onKeyDown={(e) => {
												if (e.key === "Enter") setSelectedStart(s.startedAt);
											}}
										>
											<TableCell>
												<div>{new Date(s.startedAt).toLocaleString()}</div>
												{exclusion && (
													<div className="text-xs text-muted-foreground">
														{exclusion}
													</div>
												)}
											</TableCell>
											<TableCell className="tabular-nums">
												{formatDuration(elapsedSec(s.startedAt, s.endedAt))}
											</TableCell>
											<TableCell className="tabular-nums">
												{avg === undefined ? "—" : `${Math.round(avg)} bpm`}
											</TableCell>
											<TableCell className="tabular-nums">
												{distanceKm(s.samples).toFixed(2)} km
											</TableCell>
											<TableCell className="tabular-nums">
												{s.calibration
													? formatDuration(
															timeInZone2Sec(
																steady,
																s.calibration.zoneThresholds,
															),
														)
													: "—"}
											</TableCell>
											<TableCell className="tabular-nums">
												{s.calibration === null
													? "Calibration unavailable"
													: index === undefined
														? "—"
														: index.toFixed(2)}
											</TableCell>
											<TableCell
												className={cn(
													"tabular-nums",
													drift !== undefined &&
														drift > DRIFT_WARN_PCT &&
														"text-signal",
												)}
											>
												{drift === undefined ? "—" : `${drift.toFixed(1)} %`}
											</TableCell>
											<TableCell className="text-right">
												<Button
													type="button"
													variant="ghost"
													size="icon-xs"
													className="text-muted-foreground hover:text-signal"
													aria-label={`Delete workout from ${new Date(s.startedAt).toLocaleString()}`}
													onClick={(e) => {
														e.stopPropagation();
														setPendingDelete(s);
													}}
													onKeyDown={(e) => {
														e.stopPropagation();
													}}
												>
													<Trash2 />
												</Button>
											</TableCell>
										</TableRow>
									);
								})}
							</TableBody>
						</Table>
					)}
				</CardContent>
			</Card>
			{selected && (
				<Card>
					<CardHeader>
						<CardTitle>
							{new Date(selected.startedAt).toLocaleString()}
						</CardTitle>
					</CardHeader>
					<CardContent>
						<HrChart
							samples={selected.samples}
							thresholds={selectedThresholds}
							warmupEndSec={
								selectedThresholds &&
								warmupEndSec({
									warmupSec: selected.workout.warmupSec,
									samples: selected.samples,
									thresholds: selectedThresholds,
								})
							}
						/>
					</CardContent>
				</Card>
			)}
			<Dialog
				open={pendingDelete !== undefined}
				onOpenChange={(open) => {
					if (!open) setPendingDelete(undefined);
				}}
			>
				<DialogContent>
					<DialogHeader>
						<DialogTitle>Delete workout?</DialogTitle>
						<DialogDescription>
							{pendingDelete &&
								`This permanently removes the workout from ${new Date(pendingDelete.startedAt).toLocaleString()} (${formatDuration(elapsedSec(pendingDelete.startedAt, pendingDelete.endedAt))}).`}
						</DialogDescription>
					</DialogHeader>
					<DialogFooter>
						<Button
							type="button"
							variant="outline"
							onClick={() => setPendingDelete(undefined)}
						>
							Cancel
						</Button>
						<Button
							type="button"
							variant="destructive"
							onClick={() => {
								if (!pendingDelete) return;
								history.actions.remove(pendingDelete.startedAt);
								if (selectedStart === pendingDelete.startedAt) {
									setSelectedStart(undefined);
								}
								setPendingDelete(undefined);
							}}
						>
							Delete
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</div>
	);
}
