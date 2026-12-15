import { CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";
import {
	type ChartConfig,
	ChartContainer,
	ChartTooltip,
	ChartTooltipContent,
} from "./ui/chart";

const config = {
	index: { label: "Net index", color: "var(--color-cool)" },
	rolling: { label: "Last 5 sessions", color: "var(--color-hi-vis)" },
} satisfies ChartConfig;

const formatDate = (ms: number) =>
	new Date(ms).toLocaleDateString(undefined, {
		month: "short",
		day: "numeric",
	});

/** Net index per session (speed per HR rise) under constant calibration and incline: rising means fitter. */
export function ProgressChart({
	points,
}: {
	points: {
		startedAt: number;
		index: number;
		rolling: number;
	}[];
}) {
	return (
		<ChartContainer
			config={config}
			className="h-[clamp(200px,22vw,360px)] w-full"
		>
			<LineChart data={points} margin={{ left: 0, right: 8, top: 8 }}>
				<CartesianGrid
					vertical={false}
					stroke="var(--color-hairline)"
					strokeDasharray="2 4"
				/>
				<XAxis
					dataKey="startedAt"
					type="number"
					scale="time"
					domain={["dataMin", "dataMax"]}
					tickFormatter={formatDate}
					tickLine={false}
					axisLine={false}
					tick={{
						fill: "var(--color-muted-foreground)",
						fontSize: 12,
						fontFamily: "var(--font-mono)",
					}}
				/>
				<YAxis
					domain={([min, max]: readonly [number, number]) => [
						Math.floor((min - 0.2) * 10) / 10,
						Math.ceil((max + 0.2) * 10) / 10,
					]}
					width={42}
					tickLine={false}
					axisLine={false}
					tick={{
						fill: "var(--color-muted-foreground)",
						fontSize: 12,
						fontFamily: "var(--font-mono)",
					}}
				/>
				<ChartTooltip
					content={
						<ChartTooltipContent
							labelFormatter={(_, p) =>
								new Date(Number(p[0]?.payload.startedAt)).toLocaleString()
							}
						/>
					}
				/>
				<Line
					dataKey="index"
					stroke="var(--color-index)"
					strokeWidth={1.2}
					strokeOpacity={0.6}
					dot
					isAnimationActive={false}
				/>
				<Line
					dataKey="rolling"
					stroke="var(--color-rolling)"
					strokeWidth={2}
					dot={false}
					isAnimationActive={false}
				/>
			</LineChart>
		</ChartContainer>
	);
}
