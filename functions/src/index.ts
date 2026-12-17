import { getApps, initializeApp } from "firebase-admin/app";

if (getApps().length === 0) initializeApp();

export { bootstrapUser } from "./bootstrapUser";
export { deleteLocation } from "./deleteLocation";
export { acceptInvite, createInvite, listInvites, previewInvite, revokeInvite } from "./invites";
export { leaveHousehold, removeMember, transferOwnership } from "./members";
export { admin, cancelDeletion, requestDeletion } from "./admin";
export { devRunAlerts } from "./alerts";
export { maintenance } from "./maintenance";
export { reportError } from "./reports";
