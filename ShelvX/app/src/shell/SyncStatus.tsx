import { useTranslation } from "react-i18next";
import { useClearWriteError, useInventory } from "../inventory/InventoryProvider";
import { useOnline } from "./useOnline";

const WRITE_ERROR_KEYS: Record<string, string> = {
  "permission-denied": "sync.errorPermission", "not-found": "sync.errorNotFound",
  "file-network": "sync.errorFileNetwork", "file-notAdded": "sync.errorFileNotAdded",
};

/**
 * Offline and sync indicator. Shows nothing when online and fully synced. A rejected write appears as a
 * dismissible alert naming the problem, because the write itself was accepted on screen long before.
 */
export function SyncStatus() {
  const { t } = useTranslation();
  const online = useOnline();
  const { pendingCount, writeError } = useInventory();
  const clear = useClearWriteError();
  if (online && pendingCount === 0 && !writeError) return null;
  return (
    <div className="stack" style={{ marginBlockEnd: "var(--space-3)" }}>
      {(!online || pendingCount > 0) && (
        <p role="status" className="badge warn" style={{ display: "block", padding: "var(--space-2) var(--space-3)", margin: 0 }}>
          {!online && t("sync.offline")}
          {!online && pendingCount > 0 && " "}
          {pendingCount > 0 && (pendingCount === 1 ? t("sync.pendingOne") : t("sync.pending", { n: pendingCount }))}
        </p>
      )}
      {writeError && (
        <div role="alert" className="row" style={{ alignItems: "center", justifyContent: "space-between" }}>
          <span>{t(WRITE_ERROR_KEYS[writeError] ?? (writeError.startsWith("file-") ? "sync.errorFile" : "sync.error"))}</span>
          <button type="button" onClick={clear}>{t("sync.dismiss")}</button>
        </div>
      )}
    </div>
  );
}
