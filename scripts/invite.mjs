// Adds an email to the beta allowlist of the RUNNING local emulators (project demo-shelvx).
// Usage: npm run invite -- dana@example.com
import { createHash } from "node:crypto";
import { initializeApp } from "firebase-admin/app";
import { Timestamp, getFirestore } from "firebase-admin/firestore";

const email = process.argv[2]?.trim().toLowerCase();
if (!email?.includes("@")) {
  console.error("Usage: npm run invite -- <email>");
  process.exit(1);
}
process.env.FIRESTORE_EMULATOR_HOST ??= "127.0.0.1:8080";
initializeApp({ projectId: "demo-shelvx" });
const id = createHash("sha256").update(email).digest("hex");
await getFirestore().doc(`allowlist/${id}`).set({ email, addedBy: "local", addedAt: Timestamp.now() });
console.log(`Invited ${email} (local emulator only).`);
