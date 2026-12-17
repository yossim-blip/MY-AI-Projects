// Runs a command with a Java 21+ runtime on PATH, for this process only.
// Java lookup order: $SHELVX_JAVA_HOME, $JAVA_HOME, ~/tools/jdk-21 (portable install).
// Usage: node scripts/with-java.mjs <command> [args...]
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";

const candidates = [process.env.SHELVX_JAVA_HOME, process.env.JAVA_HOME, join(homedir(), "tools", "jdk-21")];
const home = candidates.find((p) => p && existsSync(join(p, "bin", process.platform === "win32" ? "java.exe" : "java")));
const env = { ...process.env };
if (home) {
  env.JAVA_HOME = home;
  env.PATH = join(home, "bin") + delimiter + (env.PATH ?? "");
}
const [cmd, ...args] = process.argv.slice(2);
const q = (a) => (/\s/.test(a) ? `"${a}"` : a);
const child = spawn(cmd, args.map(q), { stdio: "inherit", env, shell: process.platform === "win32" });
child.on("exit", (code) => process.exit(code ?? 1));
