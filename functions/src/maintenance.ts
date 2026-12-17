import { getFirestore } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";
import { logger } from "firebase-functions";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { alertDeps } from "./alerts";
import { purgeAlerts, runAlerts } from "./alerts/run";
import { purgeInvites } from "./invites";
import { purgeDeleted } from "./purge";

/** Hourly maintenance: the one scheduled job of the product. Each part runs even when another one fails. */
export const maintenance = onSchedule({ region: "us-east1", schedule: "every 60 minutes", timeoutSeconds: 540 }, async () => {
  const db = getFirestore();
  const now = new Date();
  const parts: Record<string, () => Promise<unknown>> = {
    alerts: () => runAlerts(db, alertDeps(), now),
    purge: async () => {
      const { failed } = await purgeDeleted(db, getStorage().bucket(), now);
      if (failed > 0) logger.warn(`purge: ${failed} item(s) kept because their files could not be deleted`);
    },
    purgeInvites: () => purgeInvites(db, now),
    purgeAlerts: () => purgeAlerts(db, now),
  };
  for (const [name, run] of Object.entries(parts)) {
    try { await run(); } catch (e) { logger.error(`maintenance: ${name} failed`, e); }
  }
});
