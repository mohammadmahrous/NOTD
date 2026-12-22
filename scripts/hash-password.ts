// Usage: node scripts/hash-password.ts   (prompts for the password; prints the hash to store as OWNER_PASSWORD_HASH)
import { createInterface } from "node:readline/promises";
import { hashPassword } from "../src/worker/auth/password.ts";

const rl = createInterface({ input: process.stdin, output: process.stderr });
const password = await rl.question("New password: ");
rl.close();
if (password.length < 12) {
  console.error("Use at least 12 characters.");
  process.exit(1);
}
console.log(await hashPassword(password));
