/** Connects the alert job to real services, or to local stand-ins under the emulators. */
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { getMessaging } from "firebase-admin/messaging";
import { onRequest } from "firebase-functions/v2/https";
import { runAlerts, type AlertAccount, type AlertDeps } from "./run";
import { fcmSender, localMail, localPush, unconfiguredMail } from "./senders";

const emulated = process.env.FUNCTIONS_EMULATOR === "true";

/** Accounts that are not disabled, by uid. */
async function activeAccounts(uids: string[]): Promise<Map<string, AlertAccount>> {
  const found = new Map<string, AlertAccount>();
  for (let i = 0; i < uids.length; i += 100) {
    const { users } = await getAuth().getUsers(uids.slice(i, i + 100).map((uid) => ({ uid })));
    for (const u of users) {
      if (!u.disabled) found.set(u.uid, { email: u.email && u.emailVerified ? u.email : null, validAfter: Date.parse(u.tokensValidAfterTime ?? "") || 0 });
    }
  }
  return found;
}

/** Services for the current environment. */
export function alertDeps(): AlertDeps {
  const db = getFirestore();
  const appUrl = process.env.APP_URL ?? (emulated ? "http://localhost:5173" : null);
  if (!appUrl) throw new Error("APP_URL is not set: alerts would link nowhere.");
  return {
    accounts: activeAccounts, appUrl,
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
