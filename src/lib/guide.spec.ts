import { describe, expect, it } from "vitest";
import readme from "../../README.md?raw";
import { extractGuide } from "./guide";

describe("extractGuide", () => {
	it("returns only the text between the markers", () => {
		expect(
			extractGuide(
				"# Title\n<!-- guide:start -->\n## Guide\nBody\n<!-- guide:end -->\n## Dev",
			),
		).toBe("## Guide\nBody");
	});

	it("throws when a marker is missing", () => {
		expect(() => extractGuide("# Title\n<!-- guide:start -->\n")).toThrow(
			"guide:end",
		);
	});

	it("finds the guide in the real README", () => {
		expect(extractGuide(readme)).toMatch(/^## What it does/);
	});
});
