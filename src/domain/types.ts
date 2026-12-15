/** 1: below z1z2, 2: z1z2..z2z3 inclusive, 3: above z2z3 (zones 4/5 are unreachable on a pad) */
export type Zone = 1 | 2 | 3;

/** User-entered values every session is run (and later evaluated) with; snapshotted per session so history stays valid. */
export type Calibration = {
	/** bpm */
	zoneThresholds: { z1z2: number; z2z3: number };
	/** bpm; fixed reference for the net fitness index, not the daily watch value */
	restingHr: number;
};

export type Settings = Calibration & {
	/** km/h per second */
	maxSpeedAccel: number;
	/** % per second */
	maxInclineAccel: number;
};

/** The workout always targets zone 2. Invariant: 0 <= warmupSec < durationSec. */
export type Workout = {
	id: string;
	durationSec: number;
	startSpeed: number;
	/** % target incline, fixed for the whole workout */
	incline: number;
	/** speed holds at startSpeed this long (or until HR reaches the top of zone 2) */
	warmupSec: number;
};

/** Only exists when HR is available; HR loss is handled by the runner. */
export type Sample = {
	/** seconds */
	t: number;
	hr: number;
	speed: number;
	incline: number;
};

export type Target = { speed: number; incline: number };
