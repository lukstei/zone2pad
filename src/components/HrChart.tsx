import {
	CartesianGrid,
	Line,
	LineChart,
	ReferenceArea,
	ReferenceLine,
	XAxis,
	YAxis,
} from "recharts";
import type { Sample, Settings } from "#/domain/types";
import { formatDuration } from "#/lib/format";
import {
	type ChartConfig,
	ChartContainer,
	ChartTooltip,
	ChartTooltipContent,
} from "./ui/chart";

const config = {
	hr: { label: "Heart rate (bpm)", color: "var(--color-ink)" },
	speed: { label: "Speed (km/h)", color: "var(--color-cool)" },
} satisfies ChartConfig;

/** Both axes use the same tick count so the gridlines line up. */
const TICK_COUNT = 6;
const HR_PADDING_BPM = 10;
/** regular ticks this close to a zone limit are hidden so they do not collide with its label */
const LIMIT_LABEL_CLEARANCE_BPM = 4;

/** a sample is expected every 10 s; a longer pause means the page was closed or the pad disconnected */
const GAP_SEC = 25;

type ChartRow = { t: number; hr: number | null; speed: number | null };

/** Inserts an empty row after each gap so the lines break instead of drawing a false straight segment. */
function withGaps(samples: Sample[]): ChartRow[] {
	return samples.flatMap((s, i): ChartRow[] => {
		const prev = samples[i - 1];
		return prev && s.t - prev.t > GAP_SEC
			? [{ t: prev.t + 1, hr: null, speed: null }, s]
			: [s];
	});
}

/** HR + speed over time; the zone-2 band is only drawn when thresholds are known. */
export function HrChart({
	samples,
	thresholds,
	warmupEndSec,
}: {
	samples: Sample[];
	thresholds: Settings["zoneThresholds"] | undefined;
	/** end of the warm-up period to shade; undefined when it cannot be derived (no thresholds) */
	warmupEndSec: number | undefined;
}) {
	// the zone band must stay visible even when HR is far from it
	const hrDomain = ([min, max]: readonly [number, number]): [
		number,
		number,
	] => [
		Math.floor(Math.min(min, thresholds?.z1z2 ?? min) - HR_PADDING_BPM),
		Math.ceil(Math.max(max, thresholds?.z2z3 ?? max) + HR_PADDING_BPM),
	];
	const speedDomain = ([, max]: readonly [number, number]): [
		number,
		number,
	] => [0, Math.ceil(max + 1)];
	const lastT = samples.at(-1)?.t ?? 0;
	return (
		<ChartContainer config={config} className="h-full min-h-[280px] w-full">
			<LineChart
				data={withGaps(samples)}
				margin={{ left: 0, right: 4, top: 8 }}
			>
				<CartesianGrid
					vertical={false}
					stroke="var(--color-hairline)"
					strokeDasharray="2 4"
				/>
				<XAxis
					dataKey="t"
					type="number"
					domain={[0, "dataMax"]}
					tickFormatter={formatDuration}
					tickLine={false}
					axisLine={false}
					tick={{
						fill: "var(--color-muted-foreground)",
						fontSize: 12,
						fontFamily: "var(--font-mono)",
					}}
					tickCount={5}
				/>
				<YAxis
					yAxisId="hr"
					domain={hrDomain}
					allowDecimals={false}
					tickCount={TICK_COUNT}
					width={46}
					tickFormatter={(bpm: number) =>
						thresholds &&
						[thresholds.z1z2, thresholds.z2z3].some(
							(limit) => Math.abs(bpm - limit) < LIMIT_LABEL_CLEARANCE_BPM,
						)
							? ""
							: String(bpm)
					}
					tickLine={false}
					axisLine={false}
					tick={{
						fill: "var(--color-muted-foreground)",
						fontSize: 12,
						fontFamily: "var(--font-mono)",
					}}
				/>
				<YAxis
					yAxisId="speed"
					orientation="right"
					domain={speedDomain}
					allowDecimals={false}
					tickCount={TICK_COUNT}
					width={34}
					tickLine={false}
					axisLine={false}
					tick={{
						fill: "var(--color-muted-foreground)",
						fontSize: 12,
						fontFamily: "var(--font-mono)",
					}}
				/>
				{warmupEndSec !== undefined && warmupEndSec > 0 && (
					<ReferenceArea
						yAxisId="hr"
						x1={0}
						x2={Math.min(warmupEndSec, lastT)}
						fill="var(--color-cool)"
						fillOpacity={0.07}
						label={{
							value: "Warm-up",
							position: "insideTop",
							fill: "var(--color-muted-foreground)",
							fontSize: 12,
							fontFamily: "var(--font-mono)",
						}}
					/>
				)}
				{thresholds && (
					<ReferenceArea
						yAxisId="hr"
						y1={thresholds.z1z2}
						y2={thresholds.z2z3}
						fill="var(--color-ink)"
						fillOpacity={0.04}
						stroke="none"
					/>
				)}
				{thresholds &&
					[thresholds.z1z2, thresholds.z2z3].map((limit) => (
						<ReferenceLine
							key={limit}
							yAxisId="hr"
							y={limit}
							stroke="var(--color-muted-foreground)"
							strokeOpacity={0.5}
							strokeDasharray="3 3"
							label={{
								value: String(limit),
								position: "left",
								fill: "var(--color-ink)",
								fontSize: 12,
								fontWeight: 700,
								fontFamily: "var(--font-mono)",
							}}
						/>
					))}
				<ChartTooltip
					content={
						<ChartTooltipContent
							labelFormatter={(_, p) => formatDuration(Number(p[0]?.payload.t))}
						/>
					}
				/>
				<Line
					yAxisId="hr"
					dataKey="hr"
					stroke="var(--color-hr)"
					strokeWidth={1.6}
					dot={false}
					isAnimationActive={false}
				/>
				<Line
					yAxisId="speed"
					dataKey="speed"
					stroke="var(--color-speed)"
					strokeWidth={1}
					dot={false}
					isAnimationActive={false}
				/>
			</LineChart>
		</ChartContainer>
	);
}
