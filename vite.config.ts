import tailwindcss from "@tailwindcss/vite";
import { devtools } from "@tanstack/devtools-vite";

import { tanstackStart } from "@tanstack/react-start/plugin/vite";

import viteReact from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const config = defineConfig({
	// GitHub Pages serves the app under /<repo>/; the Pages build sets BASE_PATH.
	base: process.env.BASE_PATH ?? "/",
	resolve: { tsconfigPaths: true },
	plugins: [
		devtools(),
		tailwindcss(),
		tanstackStart({
			spa: { enabled: true, prerender: { outputPath: "/index" } },
		}),
		viteReact(),
	],
});

export default config;
