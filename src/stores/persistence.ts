export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

export function asNumber(value: unknown, what: string): number {
	if (typeof value !== "number" || !Number.isFinite(value)) {
		throw new Error(`${what} must be a finite number`);
	}
	return value;
}

export function asBoolean(value: unknown, what: string): boolean {
	if (typeof value !== "boolean") throw new Error(`${what} must be a boolean`);
	return value;
}

export function asString(value: unknown, what: string): string {
	if (typeof value !== "string") throw new Error(`${what} must be a string`);
	return value;
}

export function asRecord(
	value: unknown,
	what: string,
): Record<string, unknown> {
	if (!isRecord(value)) throw new Error(`${what} must be an object`);
	return value;
}

export class PersistedDataError extends Error {
	readonly key: string;
	constructor(key: string, cause: unknown) {
		super(`persisted "${key}" is invalid`, { cause });
		this.key = key;
	}
}

/** Trust boundary: storage content is untyped, so it is parsed and narrowed by `parse`. Absent key -> undefined. */
export function readPersisted<T>(
	storage: StorageLike,
	key: string,
	parse: (raw: unknown) => T,
): T | undefined {
	const text = storage.getItem(key);
	if (text === null) return undefined;
	try {
		return parse(JSON.parse(text));
	} catch (e) {
		throw new PersistedDataError(key, e);
	}
}

export function writePersisted(
	storage: StorageLike,
	key: string,
	value: unknown,
): void {
	try {
		storage.setItem(key, JSON.stringify(value));
	} catch (e) {
		throw new Error(`failed to persist "${key}"`, { cause: e });
	}
}
