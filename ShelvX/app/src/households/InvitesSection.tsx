import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { inviteLink, type PendingInvite } from "@shelvx/shared";
import { getLocale } from "../i18n";
import { createInvite, listInvites, revokeInvite } from "./householdsApi";
import styles from "./households.module.css";

const formatTime = (ms: number) => new Intl.DateTimeFormat(getLocale(), { dateStyle: "medium", timeStyle: "short" }).format(ms);

/** The owner's invitations: create a link (shown once, to copy or share) and cancel waiting ones. */
export function InvitesSection({ householdId, disabled }: { householdId: string; disabled: boolean }) {
  const { t } = useTranslation();
  const [waiting, setWaiting] = useState<PendingInvite[] | null>(null);
  const [created, setCreated] = useState<{ id: string; link: string } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => setWaiting(await listInvites(householdId)), [householdId]);
  useEffect(() => { if (!disabled) refresh().catch(() => setError("sharing.page.error")); }, [refresh, disabled]);

  async function run(action: () => Promise<void>) {
    setBusy(true); setError(null); setNote(null);
    try { await action(); } catch { setError("sharing.page.error"); } finally { setBusy(false); }
  }
  const create = () => run(async () => {
    const r = await createInvite(householdId);
    if (r.status === "too_many") { setError("sharing.invites.tooMany"); return; }
    setCreated({ id: r.id, link: inviteLink(window.location.origin, r.token) });
    await refresh();
  });
  const revoke = (id: string) => run(async () => {
    await revokeInvite(householdId, id);
    setCreated((c) => (c?.id === id ? null : c));
    await refresh();
  });
  const copy = (link: string) => navigator.clipboard.writeText(link).then(
    () => { setError(null); setNote("sharing.invites.copied"); }, () => { setNote(null); setError("sharing.invites.copyFailed"); });

  return (
    <section className="stack" aria-labelledby="hh-invites">
      <h2 id="hh-invites">{t("sharing.invites.title")}</h2>
      <p className="muted">{t("sharing.invites.body")}</p>
      <button type="button" className="primary" disabled={disabled || busy} onClick={() => void create()}>{t("sharing.invites.create")}</button>
      {created && (
        <div className="panel stack">
          <label htmlFor="hh-link">{t("sharing.invites.link")}</label>
          <input id="hh-link" dir="ltr" readOnly value={created.link} onFocus={(e) => e.target.select()} />
          <p className="muted">{t("sharing.invites.once")}</p>
          <div className="row">
            <button type="button" onClick={() => void copy(created.link)}>{t("sharing.invites.copy")}</button>
            {"share" in navigator && (
              <button type="button" onClick={() => void navigator.share({ title: "ShelvX", text: t("sharing.invites.shareText"), url: created.link }).catch(() => {})}>
                {t("sharing.invites.share")}
              </button>
            )}
          </div>
        </div>
      )}
      {note && <p role="status">{t(note)}</p>}
      {error && <p role="alert">{t(error)}</p>}
      <h3>{t("sharing.invites.waiting")}</h3>
      {waiting?.length === 0 && <p className="muted">{t("sharing.invites.none")}</p>}
      <ul className={styles.list} aria-label={t("sharing.invites.waiting")}>
        {waiting?.map((i) => (
          <li key={i.id} className={`panel ${styles.member}`}>
            <span>{t("sharing.invites.item", { created: formatTime(i.createdAtMs), until: formatTime(i.expiresAtMs) })}</span>
            <button type="button" disabled={disabled || busy} aria-label={t("sharing.invites.revokeNamed", { created: formatTime(i.createdAtMs) })} onClick={() => void revoke(i.id)}>
              {t("sharing.invites.revoke")}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
