// `npm run dev`: builds the functions, then runs the Firebase emulators and the Vite dev server together.
// Local accounts and data survive restarts: the emulators import from `.emulator-data/` when it exists and
// export to it on exit (git-ignored). Delete that folder to start from scratch.
// Ctrl+C: the console sends it to every process, so the emulators export their data before they exit.
// We wait for them (up to 90 s) instead of killing them. Only the processes started here are stopped.
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { javaEnv, quote } from "./java-env.mjs";

const shell = process.platform === "win32";
const DATA_DIR = ".emulator-data";
const build = spawnSync("npm", ["run", "build", "-w", "@shelvx/functions"], { stdio: "inherit", shell });
if (build.status !== 0) process.exit(build.status ?? 1);

const run = (cmd, args, env) => spawn(cmd, args.map(quote), { stdio: "inherit", env, shell });
const emulators = run("firebase", [
  "emulators:start", "--only", "auth,firestore,functions,storage", "--project", "demo-shelvx",
  ...(existsSync(DATA_DIR) ? ["--import", DATA_DIR] : []), "--export-on-exit", DATA_DIR,
], javaEnv());
const children = [emulators, run("npm", ["run", "dev", "-w", "app"], process.env)];

let stopping = false;
let exited = 0;
function stop() {
  if (stopping) return;
  stopping = true;
  // Without a shared console (kill sent to this process only), pass the signal on so the export still happens.
  if (!shell) children.forEach((c) => c.kill("SIGINT"));
  setTimeout(() => { children.forEach((c) => c.kill()); }, 90_000).unref();
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
let exitCode = 0;
children.forEach((c) => c.on("exit", (code) => {
  exitCode ||= code ?? 0;
  if (!stopping) { // one side stopped by itself: stop the other
    stopping = true;
    children.filter((o) => o !== c).forEach((o) => o.kill());
  } else if (c === emulators) children.filter((o) => o !== c).forEach((o) => o.kill()); // exported, now stop the app server
  if (++exited === children.length) process.exit(exitCode);
}));
