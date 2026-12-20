import swc from "unplugin-swc";
import { defineConfig } from "vitest/config";

// SWC compiles the decorators with their type metadata, which Nest's
// dependency injection reads at runtime.
export default defineConfig({
  plugins: [
    swc.vite({
      jsc: {
        parser: { syntax: "typescript", decorators: true },
        transform: { legacyDecorator: true, decoratorMetadata: true },
        target: "es2022",
      },
    }),
  ],
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    env: { NODE_ENV: "test" },
    // A real Postgres server is shared, so files must take turns resetting it.
    fileParallelism: !process.env.TEST_DATABASE_URL,
    coverage: { provider: "v8", include: ["src/**"], reporter: ["text", "lcov"] },
  },
});
