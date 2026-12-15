import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		reporters: ["minimal"],
		include: ["src/**/*.spec.{ts,tsx}"],
		passWithNoTests: true,
	},
});
