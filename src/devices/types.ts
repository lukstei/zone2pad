type Connection = { status: "connected" } | { status: "disconnected" };

export type HrReading = { status: "ok"; hr: number } | { status: "lost" };

export type WalkingPadState = {
	connection: Connection;
	/** speed is the measured belt speed, not the commanded target */
	belt: { status: "stopped" } | { status: "running"; speed: number };
	/** % */
	incline: number;
};

export type HrmState = { connection: Connection; reading: HrReading };

/** Mirrors FTMS treadmill (0x1826): Set Target Speed, Set Target Inclination, Start/Stop. Commands reject when disconnected. */
export interface WalkingPad {
	readonly state: WalkingPadState;
	connect(): Promise<void>;
	disconnect(): Promise<void>;
	/** km/h */
	setTargetSpeed(kmh: number): Promise<void>;
	/** % */
	setTargetIncline(pct: number): Promise<void>;
	start(): Promise<void>;
	stop(): Promise<void>;
	/** returns unsubscribe */
	subscribe(cb: (state: WalkingPadState) => void): () => void;
}

/** Mirrors Heart Rate Service (0x180D) notifications. */
export interface HeartRateMonitor {
	readonly state: HrmState;
	connect(): Promise<void>;
	disconnect(): Promise<void>;
	/** returns unsubscribe */
	subscribe(cb: (state: HrmState) => void): () => void;
}
