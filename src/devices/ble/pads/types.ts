export type PadStatus =
	| "idle"
	| "stopped"
	| "countdown"
	| "running"
	| "pausing"
	| "paused"
	| "unknown";

export type PadNotification =
	| {
			kind: "status";
			status: PadStatus;
			rawStatus: number;
			/** absent on frames that carry only the status */
			speedKmh: number | undefined;
			inclinePct: number | undefined;
	  }
	| { kind: "ack"; op: number }
	| { kind: "handshake-ack" };

/** a frame for the command characteristic and the op the pad echoes back to ack it */
export type PadCommand = { op: number; frame: Uint8Array<ArrayBuffer> };

/** Everything the driver and the probe need to know about one pad model. */
export type PadProfile = {
	/** advertised name prefix, for the browser's device chooser */
	readonly namePrefix: string;
	/** Device Information strings that identify the supported hardware */
	readonly manufacturer: string;
	readonly models: readonly string[];
	readonly serviceUuid: string;
	readonly notifyUuid: string;
	readonly commandUuid: string;
	/** further characteristics the probe logs */
	readonly probeNotify: readonly {
		serviceUuid: string;
		characteristicUuid: string;
	}[];
	readonly speedBounds: { readonly minKmh: number; readonly maxKmh: number };
	readonly inclineStepPct: number;
	/** written to the command characteristic after subscribing; without it the pad reports nothing */
	readonly handshake: readonly Uint8Array<ArrayBuffer>[];
	start(): PadCommand;
	/** continues a paused belt; the pad sends no ack, only its status shows that it took effect */
	resume(): Uint8Array<ArrayBuffer>;
	pause(): PadCommand;
	stop(): PadCommand;
	setSpeedIncline(kmh: number, inclinePct: number): PadCommand;
	parseNotification(view: DataView): PadNotification | undefined;
};
