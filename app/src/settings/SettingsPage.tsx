import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { LOCALE_META, SUPPORTED_LOCALES, isLocale } from "@shelvx/shared";
import { getLocale, setLocale } from "../i18n";
import { useSession } from "../session/SessionProvider";
import { renameHousehold, saveLocale, saveMarketingOptIn } from "./settingsApi";

/**
 * Online, waits for the server to confirm. Offline the write only settles after reconnecting, so it is not awaited:
 * it is reported as saved on this device, and `onRejected` runs if the server later refuses it.
 */
async function persist(write: Promise<void>, onRejected: () => void): Promise<"server" | "device"> {
  if (navigator.onLine) { await write; return "server"; }
  write.catch(onRejected);
  return "device";
}

/** Settings: language, marketing consent, household name and sign-out. */
export function SettingsPage() {
  const { t } = useTranslation();
  const { session, signOut } = useSession();
  const ready = session.status === "ready" ? session : null;
  const [consent, setConsent] = useState(ready?.profile.marketingOptIn.granted ?? false);
  const [name, setName] = useState(ready?.household.name ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<false | "server" | "device">(false);
  const [warnSignOut, setWarnSignOut] = useState(false);
  const serverConsent = ready?.profile.marketingOptIn.granted;
  const serverName = ready?.household.name;
  useEffect(() => { if (serverConsent !== undefined) setConsent(serverConsent); }, [serverConsent]);
  useEffect(() => { if (serverName !== undefined) setName(serverName); }, [serverName]);
  if (!ready) return null;
  const isOwner = ready.household.ownerUid === ready.uid;

  async function onLanguage(value: string) {
    if (!isLocale(value) || !ready) return;
    setError(null); setSaved(false);
    const previous = getLocale();
    await setLocale(value);
    const revert = () => { setSaved(false); void setLocale(previous); setError("settings.error.save"); }; // show the saved language again
    try { setSaved(await persist(saveLocale(ready.uid, value), revert)); }
    catch { revert(); }
  }

  async function onConsent(next: boolean) {
    if (!ready) return;
    setError(null); setSaved(false); setConsent(next);
    const revert = () => { setSaved(false); setConsent(!next); setError("settings.error.save"); };
    try { setSaved(await persist(saveMarketingOptIn(ready.uid, next), revert)); }
    catch { revert(); }
  }

  async function onRename(e: FormEvent) {
    e.preventDefault();
    if (!ready) return;
    const trimmed = name.trim();
    setSaved(false);
    if (trimmed.length < 1 || trimmed.length > 80) { setError("settings.error.nameRequired"); return; }
    setError(null);
    const revert = () => { setSaved(false); setName(serverName ?? ""); setError("settings.error.save"); };
    try { setSaved(await persist(renameHousehold(ready.profile.activeHouseholdId, trimmed), revert)); }
    catch { setError("settings.error.save"); }
  }

  return (
    <section className="stack">
      <h1>{t("settings.title")}</h1>
      <div>
        <label htmlFor="st-lang">{t("settings.language")}</label>
        <select id="st-lang" value={getLocale()} onChange={(e) => void onLanguage(e.target.value)}>
          {SUPPORTED_LOCALES.map((l) => <option key={l} value={l}>{LOCALE_META[l].nativeName}</option>)}
        </select>
      </div>
      <form onSubmit={onRename} className="stack">
        <div>
          <label htmlFor="st-home">{t("settings.household.name")}</label>
          <input id="st-home" value={name} readOnly={!isOwner} maxLength={200} dir="auto" onChange={(e) => setName(e.target.value)} />
        </div>
        {isOwner && <button type="submit" className="primary">{t("settings.household.save")}</button>}
      </form>
      <div className="consent">
        <input id="st-consent" type="checkbox" role="switch" checked={consent} onChange={(e) => void onConsent(e.target.checked)} />
        <label htmlFor="st-consent">{t("settings.consent.text")}</label>
      </div>
      {saved && <p role="status">{t(saved === "device" ? "settings.savedOffline" : "settings.saved")}</p>}
      {error && <p role="alert">{t(error)}</p>}
      <p><Link to="/household">{t("sharing.page.link")}</Link></p>
      <p><Link to="/trash">{t("items.trashPage.title")}</Link></p>
      <button type="button" onClick={() => void signOut().then((r) => setWarnSignOut(r === "has_pending"))}>{t("auth.signOut")}</button>
      {warnSignOut && (
        <div role="alert" className="panel stack">
          <p>{t("settings.signOutWarning")}</p>
          <div className="row">
            <button type="button" className="primary" onClick={() => setWarnSignOut(false)}>{t("settings.stay")}</button>
            <button type="button" onClick={() => void signOut({ discardPending: true })}>{t("settings.signOutDiscard")}</button>
          </div>
        </div>
      )}
    </section>
  );
}
