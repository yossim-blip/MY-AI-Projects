// Builds a process environment with a Java 21+ runtime first on PATH (for the Firebase emulators).
// Java lookup order: $SHELVX_JAVA_HOME, $JAVA_HOME, ~/tools/jdk-21 (portable install).
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";

/** Returns a copy of process.env with JAVA_HOME and PATH set when a JDK is found. */
export function javaEnv() {
  const exe = process.platform === "win32" ? "java.exe" : "java";
  const candidates = [process.env.SHELVX_JAVA_HOME, process.env.JAVA_HOME, join(homedir(), "tools", "jdk-21")];
  const home = candidates.find((p) => p && existsSync(join(p, "bin", exe)));
  const env = { ...process.env };
  if (home) {
    env.JAVA_HOME = home;
    env.PATH = join(home, "bin") + delimiter + (env.PATH ?? "");
  }
  return env;
}

/** Quotes an argument for cmd.exe when it contains whitespace. */
export const quote = (a) => (/\s/.test(a) ? `"${a}"` : a);
