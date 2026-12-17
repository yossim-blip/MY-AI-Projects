import { useTranslation } from "react-i18next";

/** Root component (placeholder until the session gate and shell arrive). */
export function App() {
  const { t } = useTranslation();
  return <main><h1>{t("app.name")}</h1></main>;
}
