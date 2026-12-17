import { useTranslation } from "react-i18next";

/** Translated empty state for a section whose features arrive in later stages. */
export function EmptyPage({ section }: { section: "items" | "locations" | "warranty" }) {
  const { t } = useTranslation();
  return (
    <section>
      <h1>{t(`nav.${section}`)}</h1>
      <div className="empty">
        <h2>{t(`empty.${section}.title`)}</h2>
        <p className="muted">{t(`empty.${section}.body`)}</p>
      </div>
    </section>
  );
}
