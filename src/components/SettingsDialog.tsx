import { useSelector } from "@tanstack/react-store";
import { Settings as SettingsIcon } from "lucide-react";
import { useState } from "react";
import { useApp } from "./AppProvider";
import { Button } from "./ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "./ui/dialog";
import { Input } from "./ui/input";
import { Label } from "./ui/label";

function SettingsForm({ onSaved }: { onSaved: () => void }) {
	const { settings, session, history } = useApp();
	const current = useSelector(settings, (s) => s);
	// settings stay constant while a workout runs
	const sessionActive = useSelector(
		session,
		(s) => s.status === "running" || s.status === "paused",
	);
	const hasHistory = useSelector(history, (h) => h.length > 0);
	// editable drafts, initialised from the stored thresholds
	const [z1z2, setZ1z2] = useState(
		current.status !== "unconfigured"
			? String(current.zoneThresholds.z1z2)
			: "",
	);
	const [z2z3, setZ2z3] = useState(
		current.status !== "unconfigured"
			? String(current.zoneThresholds.z2z3)
			: "",
	);
	const [restingHr, setRestingHr] = useState(
		current.status === "configured" ? String(current.restingHr) : "",
	);
	const low = Number(z1z2);
	const high = Number(z2z3);
	const resting = Number(restingHr);
	const problem = sessionActive
		? "Settings cannot change during a workout."
		: z1z2 === "" || z2z3 === "" || restingHr === ""
			? "Enter both thresholds and the resting heart rate."
			: !(low > 0 && high > 0 && resting > 0)
				? "Values must be positive."
				: low >= high
					? "Zone 1/2 must be below zone 2/3."
					: resting >= low
						? "Resting heart rate must be below zone 1/2."
						: undefined;
	const changes =
		hasHistory &&
		current.status === "configured" &&
		(low !== current.zoneThresholds.z1z2 ||
			high !== current.zoneThresholds.z2z3 ||
			resting !== current.restingHr);

	return (
		<form
			className="space-y-4"
			onSubmit={(e) => {
				e.preventDefault();
				if (problem) return;
				settings.actions.configure({
					zoneThresholds: { z1z2: low, z2z3: high },
					restingHr: resting,
				});
				onSaved();
			}}
		>
			<div className="grid grid-cols-2 gap-4">
				<div className="space-y-2">
					<Label htmlFor="z1z2">Zone 1 / 2 (bpm)</Label>
					<Input
						id="z1z2"
						type="number"
						inputMode="numeric"
						value={z1z2}
						onChange={(e) => setZ1z2(e.target.value)}
					/>
				</div>
				<div className="space-y-2">
					<Label htmlFor="z2z3">Zone 2 / 3 (bpm)</Label>
					<Input
						id="z2z3"
						type="number"
						inputMode="numeric"
						value={z2z3}
						onChange={(e) => setZ2z3(e.target.value)}
					/>
				</div>
			</div>
			<div className="space-y-2">
				<Label htmlFor="restingHr">Resting heart rate (bpm)</Label>
				<Input
					id="restingHr"
					type="number"
					inputMode="numeric"
					value={restingHr}
					onChange={(e) => setRestingHr(e.target.value)}
				/>
				<p className="text-sm text-muted-foreground">
					Reference for the fitness index. Keep one fixed value; do not update
					it from your watch.
				</p>
			</div>
			{changes && (
				<p className="text-sm text-signal">
					Existing workouts keep their old values. New workouts will not be
					comparable with them: the progress chart starts a new series.
				</p>
			)}
			{problem && <p className="text-sm text-muted-foreground">{problem}</p>}
			<DialogFooter>
				<Button type="submit" disabled={problem !== undefined}>
					Save
				</Button>
			</DialogFooter>
		</form>
	);
}

export function SettingsDialog() {
	const [open, setOpen] = useState(false);
	return (
		<Dialog open={open} onOpenChange={setOpen}>
			<DialogTrigger asChild>
				<Button variant="outline" size="sm">
					<SettingsIcon /> Training settings
				</Button>
			</DialogTrigger>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>Training settings</DialogTitle>
					<DialogDescription>
						The workout keeps you in zone 2, between the two thresholds. Each
						workout stores the values it was run with.
					</DialogDescription>
				</DialogHeader>
				<SettingsForm onSaved={() => setOpen(false)} />
			</DialogContent>
		</Dialog>
	);
}
