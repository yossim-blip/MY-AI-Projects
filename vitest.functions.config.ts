import { defineConfig } from "vitest/config";

export default defineConfig({ test: { include: ["functions/src/**/*.emulator.test.ts"], environment: "node", testTimeout: 20000, fileParallelism: false } });
