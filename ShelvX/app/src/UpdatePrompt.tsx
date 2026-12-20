import { useRegisterSW } from "virtual:pwa-register/react";
import { useTranslation } from "react-i18next";

/** Offers a reload when a new app version has been downloaded; never activates it silently. */
export function UpdatePrompt() {
  const { t } = useTranslation();
  const { needRefresh: [needRefresh], updateServiceWorker } = useRegisterSW();
  if (!needRefresh) return null;
  return (
    <div role="status" className="update-prompt">
      <span>{t("app.update.available")}</span>
      <button type="button" className="primary" onClick={() => void updateServiceWorker(true)}>{t("app.update.reload")}</button>
    </div>
  );
}
