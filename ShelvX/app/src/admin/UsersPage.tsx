import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import type { AdminActions, AdminUser } from "@shelvx/shared";
import { adminCall } from "./adminApi";
import { AskButton, Facts, Loading, Outcome, formatBytes, formatMoment, useAction, useLoaded } from "./parts";
import styles from "./admin.module.css";

/** Finds accounts by email or id, and opens one. */
export function UsersPage() {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<AdminActions["users"]["out"] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const search = useAction();

  function submit(e: FormEvent) {
    e.preventDefault();
    setOpen(null);
    void search.run(async () => { setFound(await adminCall("users", { query: query.trim() })); return null; });
  }
  return (
    <div className="stack">
      <h2>{t("admin.nav.users")}</h2>
      <form onSubmit={submit} className="stack">
        <div>
          <label htmlFor="ad-q">{t("admin.users.search")}</label>
          <input id="ad-q" type="search" dir="ltr" maxLength={200} value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <button type="submit" className="primary" disabled={search.busy}>{t("admin.users.submit")}</button>
      </form>
      <Outcome of={search} />
      {found?.users.length === 0 && <p role="status">{t("admin.users.none")}</p>}
      <ul className={styles.list} aria-label={t("admin.nav.users")}>
        {found?.users.map((u) => (
          <li key={u.uid} className="panel">
            <button type="button" aria-expanded={open === u.uid} onClick={() => setOpen(open === u.uid ? null : u.uid)}><bdi>{u.email ?? u.uid}</bdi></button>
            {open === u.uid && <UserDetail user={u} />}
          </li>
        ))}
      </ul>
      {found?.more && <p className="muted">{t("admin.users.more")}</p>}
    </div>
  );
}

function UserDetail({ user }: { user: AdminUser }) {
  const { t } = useTranslation();
  const detail = useLoaded("user", { uid: user.uid });
  const action = useAction();
  const d = detail.data;
  const name = user.email ?? user.uid;
  const act = (what: "suspend" | "unsuspend" | "sendReset" | "sendVerify") => void action.run(async () => {
    const { status } = await adminCall(what, { uid: user.uid });
    if (what === "suspend" || what === "unsuspend") await detail.reload();
    return `admin.users.result.${status}`;
  });
  const badges = d && ([["admin", d.admin], ["suspended", d.suspended], ["deletion", d.deletionRequested], ["disabled", d.disabled && !d.suspended], ["unverified", !d.emailVerified]] as const).filter(([, on]) => on);
  return (
    <div className="stack">
      <Loading of={detail} />
      {d && badges && (
        <>
          {badges.length > 0 && <p className="row">{badges.map(([k]) => <span key={k} className="badge warn">{t(`admin.users.${k}`)}</span>)}</p>}
          <Facts rows={[
            [t("admin.users.uid"), d.uid], [t("admin.users.created"), formatMoment(d.createdAtMs)],
            [t("admin.users.lastSignIn"), d.lastSignInAtMs === null ? t("admin.never") : formatMoment(d.lastSignInAtMs)],
            [t("admin.users.households"), d.households], [t("admin.users.items"), d.items], [t("admin.users.bytes"), formatBytes(d.bytes)],
          ]} />
          <div className="row">
            {d.suspended
              ? <AskButton label={t("admin.users.unsuspend")} ask={t("admin.users.unsuspendAsk", { email: name })} disabled={action.busy} onYes={() => act("unsuspend")} />
              : <AskButton label={t("admin.users.suspend")} ask={t("admin.users.suspendAsk", { email: name })} disabled={action.busy || d.admin} onYes={() => act("suspend")} />}
            <button type="button" disabled={action.busy} onClick={() => act("sendReset")}>{t("admin.users.sendReset")}</button>
            {!d.emailVerified && <button type="button" disabled={action.busy} onClick={() => act("sendVerify")}>{t("admin.users.sendVerify")}</button>}
          </div>
        </>
      )}
      <Outcome of={action} />
    </div>
  );
}
