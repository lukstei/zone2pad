import { describe, expect, it } from "vitest";
import { isChromeOrChromium } from "./browser";

const brands = (...names: string[]) => names.map((brand) => ({ brand }));

describe("isChromeOrChromium", () => {
	it.each([
		["Chrome", brands("Chromium", "Google Chrome", "Not_A Brand"), true],
		["Chromium", brands("Not/A)Brand", "Chromium"), true],
		[
			"headless Chrome",
			brands("HeadlessChrome", "Not/A)Brand", "Chromium"),
			true,
		],
		["Edge", brands("Chromium", "Microsoft Edge", "Not)A;Brand"), false],
		["Brave", brands("Brave", "Chromium", "Not A(Brand"), false],
		["Firefox/Safari (no userAgentData)", undefined, false],
	])("%s → %s", (_, input, expected) => {
		expect(isChromeOrChromium(input)).toBe(expected);
	});
});
