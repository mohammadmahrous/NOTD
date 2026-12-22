import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
import { hashPassword } from "./src/worker/auth/password";

export const TEST_PASSWORD = "correct horse battery staple";

export default defineConfig(async () => {
  const migrations = await readD1Migrations("./migrations");
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: {
          bindings: { TEST_MIGRATIONS: migrations, OWNER_PASSWORD_HASH: await hashPassword(TEST_PASSWORD) },
        },
      }),
    ],
    test: { setupFiles: ["./test/setup.ts"] },
  };
});
