import { expect, it } from "vitest";
import { zoneForHr } from "./zones";

it("classifies HR around the thresholds", () => {
	const thresholds = { z1z2: 110, z2z3: 130 };
	const table = [100, 109, 110, 120, 130, 131, 160].map(
		(hr) => [hr, zoneForHr(hr, thresholds)] as const,
	);
	expect(table).toMatchInlineSnapshot(`
		[
		  [
		    100,
		    1,
		  ],
		  [
		    109,
		    1,
		  ],
		  [
		    110,
		    2,
		  ],
		  [
		    120,
		    2,
		  ],
		  [
		    130,
		    2,
		  ],
		  [
		    131,
		    3,
		  ],
		  [
		    160,
		    3,
		  ],
		]
	`);
});
