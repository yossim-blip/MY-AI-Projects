import { FieldValue, getFirestore, type Firestore } from "firebase-admin/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { requireId, requireUid, type CallRequest } from "./accounts";

/**
 * Soft-deletes a location if it holds nothing live, in one transaction (check and write together, so a
 * concurrent add cannot slip in). Only members may call it. Idempotent: a missing or already deleted
 * location returns `deleted` without changes. The document stays for the delta sync and the purge.
 */
export async function removeLocation(db: Firestore, uid: string, householdId: string, locationId: string): Promise<"deleted" | "not_empty"> {
  const home = db.doc(`households/${householdId}`);
  const ref = home.collection("locations").doc(locationId);
  return db.runTransaction(async (tx) => {
    if (!(await tx.get(home.collection("members").doc(uid))).exists) {
      throw new HttpsError("permission-denied", "Not a member of this household.");
    }
    const loc = await tx.get(ref);
    if (!loc.exists || loc.get("deletedAt") != null) return "deleted";
    const [items, children] = await Promise.all([
      tx.get(home.collection("items").where("locationId", "==", locationId).where("deletedAt", "==", null).limit(1)),
      tx.get(home.collection("locations").where("parentId", "==", locationId).where("deletedAt", "==", null).limit(1)),
    ]);
    if (!items.empty || !children.empty) return "not_empty";
    tx.update(ref, { deletedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
    return "deleted";
  });
}

/** Validates a callable request and runs `removeLocation`. Throws `HttpsError` on bad input. */
export async function handleDeleteLocationCall(db: Firestore, request: CallRequest): Promise<{ status: "deleted" | "not_empty" }> {
  const uid = requireUid(request);
  return { status: await removeLocation(db, uid, requireId(request.data, "householdId"), requireId(request.data, "locationId")) };
}

/** Callable `deleteLocation` (us-east1): `{ householdId, locationId } -> { status }`. */
export const deleteLocation = onCall({ region: "us-east1" }, (request) => handleDeleteLocationCall(getFirestore(), request));
