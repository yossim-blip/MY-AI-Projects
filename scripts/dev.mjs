// `npm run dev`: builds the functions, then runs the Firebase emulators and the Vite dev server together.
// Ctrl+C stops both. Only the processes started here are stopped.
import { spawn, spawnSync } from "node:child_process";
import { javaEnv, quote } from "./java-env.mjs";

const shell = process.platform === "win32";
const build = spawnSync("npm", ["run", "build", "-w", "@shelvx/functions"], { stdio: "inherit", shell });
if (build.status !== 0) process.exit(build.status ?? 1);

const run = (cmd, args, env) => spawn(cmd, args.map(quote), { stdio: "inherit", env, shell });
const children = [
  run("firebase", ["emulators:start", "--only", "auth,firestore,functions", "--project", "demo-shelvx"], javaEnv()),
  run("npm", ["run", "dev", "-w", "app"], process.env),
];
const stop = () => children.forEach((c) => c.kill());
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
children.forEach((c) => c.on("exit", (code) => { stop(); process.exit(code ?? 0); }));
