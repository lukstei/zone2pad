import { OctagonX } from "lucide-react";
import { useState } from "react";
import { useApp } from "./AppProvider";

/** Always reachable: works with or without a session, and for a belt we did not start. */
export function EmergencyStop() {
	const { controller, runner, session } = useApp();
	const [error, setError] = useState<string>();

	async function stop() {
		setError(undefined);
		try {
			if (
				session.state.status === "running" ||
				session.state.status === "paused"
			) {
				await runner.stopSession();
			} else {
				await controller.stop();
			}
		} catch (e) {
			setError(e instanceof Error ? e.message : String(e));
		}
	}

	return (
		<div className="flex items-center gap-3">
			{error && (
				<span role="alert" className="status-mono text-signal">
					{error}
				</span>
			)}
			<button
				type="button"
				onClick={stop}
				className="status-mono inline-flex items-center gap-2 bg-red-600 px-3 py-[7px] text-white transition-colors hover:bg-red-700"
			>
				<OctagonX className="size-4" /> Emergency stop
			</button>
		</div>
	);
}
