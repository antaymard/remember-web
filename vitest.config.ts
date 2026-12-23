import { defineConfig } from "vitest/config";

// Tests du backend Convex, exécutés contre une base simulée (convex-test).
export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "edge-runtime",
    server: { deps: { inline: ["convex-test"] } },
    env: {
      R2_ACCOUNT_ID: "test",
      R2_ACCESS_KEY_ID: "test",
      R2_SECRET_ACCESS_KEY: "test",
      R2_BUCKET_NAME: "test",
      R2_PUBLIC_URL: "https://pub.example.dev",
    },
  },
});
