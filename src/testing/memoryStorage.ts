import type { StorageLike } from "../stores/persistence";

export const memoryStorage = (
	initial: Record<string, string> = {},
): StorageLike => {
	const data = new Map(Object.entries(initial));
	return {
		getItem: (k) => data.get(k) ?? null,
		setItem: (k, v) => {
			data.set(k, v);
		},
		removeItem: (k) => {
			data.delete(k);
		},
	};
};
