// Builds a process environment with a Java 21+ runtime first on PATH (for the Firebase emulators).
// Java lookup order: $SHELVX_JAVA_HOME, $JAVA_HOME, ~/tools/jdk-21 (portable install).
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";

/** Returns a copy of the environment with JAVA_HOME and PATH set when a JDK is found. */
export function javaEnv(source = process.env) {
  const exe = process.platform === "win32" ? "java.exe" : "java";
  const candidates = [source.SHELVX_JAVA_HOME, source.JAVA_HOME, join(homedir(), "tools", "jdk-21")];
  const home = candidates.find((p) => p && existsSync(join(p, "bin", exe)));
  const env = { ...source };
  if (home) {
    env.JAVA_HOME = home;
    // Windows names are case-insensitive, but this copy is not: reuse the existing "Path" or "PATH" key.
    const pathKey = Object.keys(env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
    env[pathKey] = join(home, "bin") + delimiter + (env[pathKey] ?? "");
  }
  return env;
}

/** Quotes an argument for cmd.exe when it contains whitespace. */
export const quote = (a) => (/\s/.test(a) ? `"${a}"` : a);
