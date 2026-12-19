import {
	createRootRoute,
	HeadContent,
	Link,
	Scripts,
} from "@tanstack/react-router";

import { useSelector } from "@tanstack/react-store";
import { Github } from "lucide-react";
import {
	AppGate,
	useApp,
	useHrmState,
	usePadState,
} from "#/components/AppProvider";
import { BrowserWarning } from "#/components/BrowserWarning";
import { EmergencyStop } from "#/components/EmergencyStop";
import { GuideDialog } from "#/components/GuideDialog";
import { zoneForHr } from "#/domain/zones";
import appCss from "../styles.css?url";

export const Route = createRootRoute({
	head: () => ({
		meta: [
			{
				charSet: "utf-8",
			},
			{
				name: "viewport",
				content: "width=device-width, initial-scale=1",
			},
			{
				title: "Zone2Pad",
			},
		],
		links: [
			{
				rel: "stylesheet",
				href: appCss,
			},
			{
				rel: "icon",
				type: "image/png",
				href: `${import.meta.env.BASE_URL}favicon.png`,
			},
			{
				rel: "apple-touch-icon",
				href: `${import.meta.env.BASE_URL}apple-touch-icon.png`,
			},
		],
	}),
	shellComponent: RootDocument,
});

const NAV = [
	{ to: "/live", label: "Live" },
	{ to: "/history", label: "History" },
	{ to: "/debug", label: "Debug" },
] as const;

const WALK_CYCLE_MS_AT_3_KMH = 1200;

function HeaderAvatar() {
	const { settings } = useApp();
	const { belt, connection } = usePadState();
	const { reading } = useHrmState();
	const thresholds = useSelector(settings, (state) =>
		state.status === "configured" ? state.zoneThresholds : undefined,
	);

	if (
		reading.status === "ok" &&
		thresholds &&
		zoneForHr(reading.hr, thresholds) === 3
	) {
		return (
			<span aria-hidden="true" className="header-avatar" data-pace="run" />
		);
	}

	if (connection.status === "disconnected" || belt.status === "stopped") {
		return <span aria-hidden="true" className="header-avatar" />;
	}

	const speed = Math.min(6, Math.max(3, belt.speed));
	const playbackRate = 1 + (0.7 * (speed - 3)) / 3;
	return (
		<span
			aria-hidden="true"
			className="header-avatar"
			data-pace="walk"
			style={{
				animationDuration: `${WALK_CYCLE_MS_AT_3_KMH / playbackRate}ms`,
			}}
		/>
	);
}

function DeviceBadge({
	label,
	title,
	mock,
}: {
	label: string;
	title: string;
	mock: boolean;
}) {
	return (
		<span
			className="label-mono inline-flex items-center gap-1.5 text-foreground"
			title={mock ? `${title} (Mock)` : title}
		>
			<span
				aria-hidden="true"
				className={`size-2 rounded-full ${mock ? "bg-blue-500" : "bg-green-500"}`}
			/>
			{mock ? `${label} (Mock)` : label}
		</span>
	);
}

function HeaderDevices() {
	const { padMode, hrmMode } = useApp();
	const pad = usePadState();
	const hrm = useHrmState();
	const padIsMock = useSelector(padMode, (m) => m === "mock");
	const hrmIsMock = useSelector(hrmMode, (m) => m === "mock");
	const padConnected = pad.connection.status === "connected";
	const hrmConnected = hrm.connection.status === "connected";
	if (!padConnected && !hrmConnected) return null;

	return (
		<div className="flex items-center gap-3">
			{hrmConnected && (
				<DeviceBadge
					label="HRM"
					title="Heart-rate monitor connected"
					mock={hrmIsMock}
				/>
			)}
			{padConnected && (
				<DeviceBadge
					label="Pad"
					title="Walking pad connected"
					mock={padIsMock}
				/>
			)}
		</div>
	);
}

function RootDocument({ children }: { children: React.ReactNode }) {
	return (
		<html lang="en" className="dark">
			<head>
				<HeadContent />
			</head>
			<body className="min-h-dvh">
				<AppGate>
					<header className="border-b border-border">
						<div className="mx-auto flex min-h-[60px] max-w-[1600px] flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-1 sm:px-6">
							<div className="flex items-center gap-5">
								<HeaderAvatar />
								<span className="status-mono text-foreground">Zone2Pad</span>
							</div>
							<div className="flex flex-wrap items-center gap-x-4 gap-y-1">
								<HeaderDevices />
								<nav className="flex items-center gap-1">
									{NAV.map(({ to, label }) => (
										<Link
											key={to}
											to={to}
											className="status-mono px-3 py-[7px] text-muted-foreground transition-colors hover:text-foreground"
											activeProps={{
												className:
													"status-mono bg-foreground px-3 py-[7px] text-background",
											}}
										>
											{label}
										</Link>
									))}
								</nav>
								<GuideDialog />
								<a
									href="https://github.com/lukstei/zone2pad"
									target="_blank"
									rel="noopener noreferrer"
									aria-label="Zone2Pad on GitHub"
									title="View source on GitHub"
									className="status-mono inline-flex items-center gap-2 px-3 py-[7px] text-muted-foreground transition-colors hover:text-foreground"
								>
									<Github className="size-4" aria-hidden="true" /> GitHub
								</a>
								<EmergencyStop />
							</div>
						</div>
					</header>
					<main className="mx-auto max-w-[1600px] px-6">{children}</main>
					<BrowserWarning />
				</AppGate>
				<Scripts />
			</body>
		</html>
	);
}
