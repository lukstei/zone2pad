import type { Sample, Settings, Zone } from "#/domain/types";
import { zoneForHr } from "#/domain/zones";
import { cn } from "#/lib/utils";

const SEGMENTS = 60;
const SEGMENT_IDS = Array.from({ length: SEGMENTS }, (_, i) => `s${i}`);

const ZONE_FILL: Record<Zone, string> = {
	1: "bg-cool",
	2: "bg-hi-vis",
	3: "bg-signal",
};

/**
 * Sixty-segment elapsed strip: one segment per minute of the session.
 * Hi-vis is rationed to filled segments; cool marks warm-up, signal marks a
 * segment spent above zone 2.
 */
export function SplitStrip({
	elapsed,
	total,
	samples,
	warmupEnd,
	thresholds,
}: {
	elapsed: number;
	total: number;
	samples: Sample[];
	warmupEnd: number | undefined;
	thresholds: Settings["zoneThresholds"] | undefined;
}) {
	const filled = Math.min(SEGMENTS, Math.floor((elapsed / total) * SEGMENTS));
	return (
		<div
			className="flex h-3 w-full gap-[2px]"
			role="img"
			aria-label={`${filled} of ${SEGMENTS} minutes elapsed`}
		>
			{SEGMENT_IDS.map((id, i) => {
				const minute = i + 0.5;
				const at = (minute / SEGMENTS) * total;
				const sample = samples.reduce<Sample | undefined>(
					(closest, s) =>
						closest === undefined ||
						Math.abs(s.t - at) < Math.abs(closest.t - at)
							? s
							: closest,
					undefined,
				);
				const zone =
					thresholds && sample ? zoneForHr(sample.hr, thresholds) : undefined;
				const isWarmup = warmupEnd !== undefined && at < warmupEnd;
				return (
					<span
						key={id}
						className={cn(
							"h-full flex-1",
							i < filled
								? isWarmup
									? ZONE_FILL[1]
									: zone
										? ZONE_FILL[zone]
										: "bg-hi-vis"
								: "bg-foreground/10",
						)}
					/>
				);
			})}
		</div>
	);
}
