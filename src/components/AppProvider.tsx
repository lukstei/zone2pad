import {
	createContext,
	type ReactNode,
	useContext,
	useEffect,
	useState,
} from "react";
import type { HrmState, WalkingPadState } from "#/devices/types";
import { getApp } from "#/stores/app";
import { PersistedDataError } from "#/stores/persistence";
import { Button } from "./ui/button";

type App = ReturnType<typeof getApp>;

type GateState =
	| { status: "loading" }
	| { status: "ready"; app: App }
	| { status: "error"; error: Error };

const AppContext = createContext<App | undefined>(undefined);

/** Client-only boundary: getApp() touches localStorage, so it runs in an effect, never during SSR. */
export function AppGate({ children }: { children: ReactNode }) {
	const [gate, setGate] = useState<GateState>({ status: "loading" });

	useEffect(() => {
		try {
			setGate({ status: "ready", app: getApp() });
		} catch (e) {
			setGate({
				status: "error",
				error: e instanceof Error ? e : new Error(String(e)),
			});
		}
	}, []);

	switch (gate.status) {
		case "loading":
			return null;
		case "ready":
			return <AppContext value={gate.app}>{children}</AppContext>;
		case "error": {
			const corruptKey =
				gate.error instanceof PersistedDataError ? gate.error.key : undefined;
			const downloadRaw = () => {
				const dump: Record<string, string | null> = {};
				for (let i = 0; i < window.localStorage.length; i++) {
					const k = window.localStorage.key(i);
					if (k !== null) dump[k] = window.localStorage.getItem(k);
				}
				const url = URL.createObjectURL(
					new Blob([JSON.stringify(dump, null, 2)], {
						type: "application/json",
					}),
				);
				const a = document.createElement("a");
				a.href = url;
				a.download = `walkingpad-raw-${new Date().toISOString().slice(0, 10)}.json`;
				a.click();
				URL.revokeObjectURL(url);
			};
			return (
				<div className="mx-auto mt-16 max-w-lg space-y-4 rounded-xl border border-destructive-foreground/40 p-6">
					<h2 className="text-lg font-semibold">Stored data is unreadable</h2>
					<p className="text-sm text-muted-foreground">
						{gate.error.message}
						{gate.error.cause instanceof Error
							? ` (${gate.error.cause.message})`
							: ""}
					</p>
					<div className="flex flex-wrap gap-2">
						<Button variant="outline" onClick={downloadRaw}>
							Download raw backup
						</Button>
						{corruptKey && (
							<Button
								variant="destructive"
								onClick={() => {
									window.localStorage.removeItem(corruptKey);
									window.location.reload();
								}}
							>
								Reset {corruptKey}
							</Button>
						)}
						<Button
							variant={corruptKey ? "outline" : "destructive"}
							onClick={() => {
								// the app owns this origin's storage, so clearing it removes only its own keys
								window.localStorage.clear();
								window.location.reload();
							}}
						>
							Reset all stored data
						</Button>
					</div>
				</div>
			);
		}
	}
}

export function useApp(): App {
	const app = useContext(AppContext);
	if (!app) throw new Error("useApp must be used inside <AppGate>");
	return app;
}

/** Subscribes to pad state updates (instant for BLE notifications, and updates when switching pad mode). */
export function usePadState(): WalkingPadState {
	const { pad } = useApp();
	const [state, setState] = useState(() => pad.state);
	useEffect(() => {
		setState(pad.state);
		return pad.subscribe(setState);
	}, [pad]);
	return state;
}

/** Subscribes to HRM state updates (instant for BLE notifications, and updates when switching HRM mode). */
export function useHrmState(): HrmState {
	const { hrm } = useApp();
	const [state, setState] = useState(() => hrm.state);
	useEffect(() => {
		setState(hrm.state);
		return hrm.subscribe(setState);
	}, [hrm]);
	return state;
}

/** Re-renders every `ms` and returns the current time; mocks have no timers, so device state is polled this way. */
export function useNow(ms: number): number {
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		const id = window.setInterval(() => setNow(Date.now()), ms);
		return () => window.clearInterval(id);
	}, [ms]);
	return now;
}
