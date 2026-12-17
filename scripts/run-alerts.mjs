// Runs the warranty alert job once on the RUNNING local emulators and prints the messages it would send.
// Usage: npm run alerts [-- --at 2027-01-05T07:30:00Z]
// Without --at it runs as if it were 07:30 UTC today, which is morning in Israel, because alerts go out only in the morning.
import { pathToFileURL } from "node:url";
import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { assertLocalEmulator } from "./demo-data.mjs";

const JOB_URL = "http://127.0.0.1:5001/demo-shelvx/us-east1/devRunAlerts";

/** The moment to run at, from the command line. Throws on a bad time. */
export function runTime(args, now = new Date()) {
  const i = args.indexOf("--at");
  const at = i === -1 ? new Date(`${now.toISOString().slice(0, 10)}T07:30:00Z`) : new Date(args[i + 1] ?? "");
  if (Number.isNaN(at.getTime())) throw new Error("Usage: npm run alerts [-- --at 2027-01-05T07:30:00Z]");
  return at;
}

async function main() {
  process.env.FIRESTORE_EMULATOR_HOST ??= "127.0.0.1:8080";
  process.env.FIREBASE_AUTH_EMULATOR_HOST ??= "127.0.0.1:9099";
  assertLocalEmulator(process.env);
  const at = runTime(process.argv.slice(2));
  initializeApp({ projectId: "demo-shelvx" });
  const messages = getFirestore().collection("devMessages");
  const before = new Set((await messages.get()).docs.map((d) => d.id));
  const res = await fetch(`${JOB_URL}?at=${encodeURIComponent(at.toISOString())}`);
  if (!res.ok) throw new Error(`The job failed with status ${res.status}. Is "npm run dev" running?`);
  console.log(`Ran as of ${at.toISOString()}:`, await res.json());
  for (const d of (await messages.get()).docs.filter((m) => !before.has(m.id))) {
    const m = d.data();
    console.log(`\n--- ${m.channel} to ${m.to}\n${m.subject ?? m.title}\n\n${m.text ?? m.body}`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().then(() => process.exit(0), (e) => { console.error(e.message); process.exit(1); });
}
