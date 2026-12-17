// Runs a command with Java on PATH for this process only.
// Usage: node scripts/with-java.mjs <command> [args...]
import { spawn } from "node:child_process";
import { javaEnv, quote } from "./java-env.mjs";

const [cmd, ...args] = process.argv.slice(2);
const child = spawn(cmd, args.map(quote), { stdio: "inherit", env: javaEnv(), shell: process.platform === "win32" });
child.on("exit", (code) => process.exit(code ?? 1));
