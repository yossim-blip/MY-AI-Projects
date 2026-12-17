/** How alerts leave the server. Locally both channels write to `devMessages`, which only tests and scripts read. */
import { FieldValue, type Firestore } from "firebase-admin/firestore";

export interface MailMessage { to: string; subject: string; text: string }
export interface PushMessage { title: string; body: string; url: string; lang: string; dir: string }
/** Sends one email, or throws an error with a short `code`. */
export interface MailSender { send(m: MailMessage): Promise<void> }
/** Sends one push. `gone`: the device unsubscribed and its token must be forgotten. Throws on other failures. */
export interface PushSender { send(token: string, m: PushMessage): Promise<"sent" | "gone"> }

/** Stores messages instead of sending them (emulators). */
export const localMail = (db: Firestore): MailSender => ({
  send: async (m) => { await db.collection("devMessages").add({ channel: "email", ...m, at: FieldValue.serverTimestamp() }); },
});
/** Stores pushes instead of sending them (emulators). */
export const localPush = (db: Firestore): PushSender => ({
  send: async (token, m) => { await db.collection("devMessages").add({ channel: "push", to: token, ...m, at: FieldValue.serverTimestamp() }); return "sent"; },
});

/** Used until a mail provider and a sender address are chosen: every email fails with `not_configured`. */
export const unconfiguredMail: MailSender = {
  send: async () => { throw Object.assign(new Error("No mail provider is configured."), { code: "not_configured" }); },
};

const GONE = new Set(["messaging/registration-token-not-registered", "messaging/invalid-registration-token"]);
/** The part of `firebase-admin/messaging` used here. */
export interface FcmClient {
  send(m: { token: string; data: Record<string, string>; webpush: { headers: Record<string, string> } }): Promise<string>;
}
/** Firebase Cloud Messaging. Data only: the app's own service worker builds the notification (`push-sw.js`). */
export const fcmSender = (fcm: FcmClient): PushSender => ({
  async send(token, m) {
    try {
      await fcm.send({ token, data: { ...m }, webpush: { headers: { Urgency: "normal", TTL: "43200" } } });
      return "sent";
    } catch (e) {
      if (GONE.has((e as { code?: string }).code ?? "")) return "gone";
      throw e;
    }
  },
});
