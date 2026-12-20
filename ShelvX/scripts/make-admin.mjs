// Makes an existing LOCAL account an administrator, or withdraws it. The person must sign in again to see the screens.
// Usage (emulators running, account already created): npm run admin -- you@example.com [--remove]
import { pathToFileURL } from "node:url";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { Timestamp, getFirestore } from "firebase-admin/firestore";
import { assertLocalEmulator } from "./demo-data.mjs";

/** The address and whether to withdraw, from the command line. Throws without an address. */
export function parseArgs(args) {
  const remove = args.includes("--remove");
  const email = args.find((a) => !a.startsWith("--"))?.trim().toLowerCase();
  if (!email?.includes("@")) throw new Error("Usage: npm run admin -- <email> [--remove]");
  return { email, remove };
}

async function main() {
  const { email, remove } = parseArgs(process.argv.slice(2));
  process.env.FIRESTORE_EMULATOR_HOST ??= "127.0.0.1:8080";
  process.env.FIREBASE_AUTH_EMULATOR_HOST ??= "127.0.0.1:9099";
  assertLocalEmulator(process.env);
  initializeApp({ projectId: "demo-shelvx" });
  const user = await getAuth().getUserByEmail(email).catch(() => { throw new Error(`No account for ${email}. Sign up first.`); });
  const { admin: _, ...claims } = user.customClaims ?? {};
  await getAuth().setCustomUserClaims(user.uid, remove ? claims : { ...claims, admin: true });
  const ref = getFirestore().doc(`admins/${user.uid}`); // who gets the reminders about deletion requests
  await (remove ? ref.delete() : ref.set({ addedAt: Timestamp.now() }));
  console.log(`${email} is ${remove ? "no longer" : "now"} an administrator (local emulator only). Sign out and in again.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().then(() => process.exit(0), (e) => { console.error(e.message); process.exit(1); });
}
