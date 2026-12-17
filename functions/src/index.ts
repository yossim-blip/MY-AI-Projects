import { getApps, initializeApp } from "firebase-admin/app";

if (getApps().length === 0) initializeApp();

export { bootstrapUser } from "./bootstrapUser";
export { deleteLocation } from "./deleteLocation";
export { maintenance } from "./purge";
