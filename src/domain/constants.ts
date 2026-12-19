/** 1 km/h per 10 s: keeps speed changes comfortable for the walker. */
export const MAX_SPEED_ACCEL = 0.1; // km/h per s

/** 2 % per 10 s: a 6 % workout incline is reached in 30 s. */
export const MAX_INCLINE_ACCEL = 0.2; // % per s

/** Speed ceiling the controller never exceeds; the pad itself would allow 6.0. */
export const MAX_SPEED_KMH = 5.5;

/** HR lags speed changes by 30-60 s; averaging this long ignores beat-to-beat noise. */
export const HR_SMOOTHING_WINDOW_SEC = 30;

/** Hold speed while predicted HR is within this of the zone centre, keeping margin to both zone edges. */
export const HR_CENTER_DEADBAND_BPM = 5;

/** HR slope is fitted over this window (12 samples) to be robust against +-5 bpm sensor noise. */
export const HR_SLOPE_WINDOW_SEC = 120;

/** HR lags speed by ~40-60 s, so decide on where HR is heading, not where it was. */
export const HR_LEAD_SEC = 30;

/** Proportional gain on excess past the deadband: trims gently at the edge while capping at MAX_SPEED_STEP by 10 bpm off centre. */
export const SPEED_STEP_PER_BPM = 0.015; // km/h per bpm

/** Early warm-up exit uses the mean of this many latest samples (30 s) so one noisy reading cannot end it. */
export const WARMUP_HR_WINDOW_SAMPLES = 3;

/** Caps one decision: 0.45 km/h per minute, so the 40-60 s HR lag cannot build up a big overshoot. */
export const MAX_SPEED_STEP = 0.075; // km/h

/** Trailing clean-HR window used as the baseline before flagging a sudden optical HR drop. */
export const HR_GLITCH_BASELINE_WINDOW_SEC = 60;

/** Drop below the recent baseline treated as an optical sensor glitch rather than physiology. */
export const HR_GLITCH_DROP_BPM = 12;

/**
 * Maximum time to hold speed on a sudden HR drop before accepting a sustained lower HR as real.
 * Smartwatch dropouts lasted 2.5 min (2026-11-30); holding is safe since it only postpones a speed increase.
 */
export const HR_GLITCH_MAX_HOLD_SEC = 180;

/** Sessions with less measured time than this after the skip are too noisy to compare. */
export const PROGRESS_MIN_MEASURED_SEC = 600;

/** Samples are recorded every 10 s; a longer spacing means missing data and must not be interpolated. */
export const MAX_SAMPLE_GAP_SEC = 25;

/** Sessions measuring less than this share of their group's longest progress window are too short to compare. */
export const PROGRESS_MIN_RELATIVE_FRACTION = 0.7;

/** More rejected glitch samples than this share of a session makes its HR data unreliable. */
export const PROGRESS_MAX_GLITCH_FRACTION = 0.08;

/** More missing interval time than this share of a progress window makes its metrics unreliable. */
export const PROGRESS_MAX_MISSING_FRACTION = 0.1;
