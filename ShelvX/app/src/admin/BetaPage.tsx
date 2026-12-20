import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { adminCall } from "./adminApi";
import { AskButton, Loading, Outcome, useAction, useLoaded } from "./parts";
import styles from "./admin.module.css";

/** Addresses that may join the beta. */
export function BetaPage() {
  const { t } = useTranslation();
  const list = useLoaded("allowlist");
  const action = useAction();
  const [email, setEmail] = useState("");
  const [invalid, setInvalid] = useState(false);

  function add(e: FormEvent) {
    e.preventDefault();
    const address = email.trim();
    const bad = !/^[^\s@/]+@[^\s@/]+$/.test(address);
    setInvalid(bad);
    if (bad) return;
    void action.run(async () => { await adminCall("allow", { email: address }); setEmail(""); await list.reload(); return "admin.done"; });
  }
  return (
    <div className="stack">
      <h2>{t("admin.nav.beta")}</h2>
      <form onSubmit={add} noValidate className="stack">
        <div>
          <label htmlFor="ad-email">{t("admin.beta.email")}</label>
          <input id="ad-email" type="email" dir="ltr" maxLength={254} value={email} aria-invalid={invalid} onChange={(e) => setEmail(e.target.value)} />
        </div>
        {invalid && <p role="alert">{t("admin.beta.invalid")}</p>}
        <button type="submit" className="primary" disabled={action.busy}>{t("admin.beta.add")}</button>
      </form>
      <Outcome of={action} />
      <Loading of={list} />
      {list.data && <p className="muted">{list.data.length === 0 ? t("admin.beta.empty") : t("admin.beta.count", { n: list.data.length })}</p>}
      <ul className={styles.list} aria-label={t("admin.nav.beta")}>
        {list.data?.map((a) => (
          <li key={a.id} className="panel row">
            <bdi>{a.email}</bdi>
            <AskButton label={t("admin.beta.remove")} name={t("admin.beta.removeNamed", { email: a.email })} ask={t("admin.beta.removeAsk", { email: a.email })} disabled={action.busy}
              onYes={() => void action.run(async () => { await adminCall("disallow", { id: a.id }); await list.reload(); return "admin.done"; })} />
          </li>
        ))}
      </ul>
    </div>
  );
}
