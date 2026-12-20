/** Savings mode: uploads (`storage.rules`) and new people are refused. Existing data stays available. */
import { FieldValue, type Firestore, type Transaction } from "firebase-admin/firestore";

const configRef = (db: Firestore) => db.doc("config/app");
/** Whether savings mode is on, read inside the transaction. */
export const isSaving = async (db: Firestore, tx: Transaction): Promise<boolean> => (await tx.get(configRef(db))).get("savings") === true;
/** Whether savings mode is on. */
export const readSavings = async (db: Firestore): Promise<boolean> => (await configRef(db).get()).get("savings") === true;
/** Turns savings mode on or off. */
export async function setSavings(db: Firestore, savings: boolean): Promise<void> {
  await configRef(db).set({ savings, changedAt: FieldValue.serverTimestamp() });
}
