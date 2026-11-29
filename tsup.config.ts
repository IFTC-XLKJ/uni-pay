import { defineConfig } from "tsup";

export default defineConfig({
    entry: ["src/index.ts"],
    outDir: "dist",
    format: ["esm", "cjs", "iife"],
    // globalName: "PayPilot",
    target: "es2017",
    minify: true,
    sourcemap: true,
    clean: true,
    dts: false,
});