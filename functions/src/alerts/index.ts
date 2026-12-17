/** Connects the alert job to real services, or to local stand-ins under the emulators. */
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { getMessaging } from "firebase-admin/messaging";
import { onRequest } from "firebase-functions/v2/https";
import { runAlerts, type AlertDeps } from "./run";
import { fcmSender, localMail, localPush, unconfiguredMail } from "./senders";

const emulated = process.env.FUNCTIONS_EMULATOR === "true";

/** Verified addresses of accounts that are not disabled. */
async function verifiedEmails(uids: string[]): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  for (let i = 0; i < uids.length; i += 100) {
    const { users } = await getAuth().getUsers(uids.slice(i, i + 100).map((uid) => ({ uid })));
    for (const u of users) if (u.email && u.emailVerified && !u.disabled) found.set(u.uid, u.email);
  }
  return found;
}

/** Services for the current environment. */
export function alertDeps(): AlertDeps {
  const db = getFirestore();
  return {
    emails: verifiedEmails, appUrl: process.env.APP_URL ?? "http://localhost:5173",
    mail: emulated ? localMail(db) : unconfiguredMail, push: emulated ? localPush(db) : fcmSender(getMessaging()),
  };
}

/**
 * Local only (undefined, hence never deployed, outside the Functions emulator): runs the job now, or at `?at=<ISO time>`.
 * Used by `npm run alerts` and the end-to-end tests, because the emulator has no scheduler.
 */
export const devRunAlerts = emulated
  ? onRequest({ region: "us-east1" }, async (req, res) => {
    const at = typeof req.query.at === "string" ? new Date(req.query.at) : new Date();
    if (Number.isNaN(at.getTime())) { res.status(400).json({ error: "bad time" }); return; }
    res.json(await runAlerts(getFirestore(), alertDeps(), at));
  })
  : undefined;
