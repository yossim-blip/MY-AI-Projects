import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useWriteContext, type ItemRow } from "../inventory/InventoryProvider";
import { useOnline } from "../shell/useOnline";
import { FileButtons } from "./FileButtons";
import { removePhoto, setPhoto } from "./filesApi";
import { reportLate, useMounted } from "./lateError";
import { FileError, prepareFile, type FileErrorCode } from "./prepareFile";
import { usePhotoUrl } from "./useFileUrl";
import styles from "./files.module.css";

/**
 * The item's photo: shown at most 320 px high with the whole picture visible, plus add, replace and remove.
 * Files need a network, so the controls are disabled (with the reason) while offline or while the item itself
 * still waits to sync.
 */
export function ItemPhoto({ item }: { item: ItemRow }) {
  const { t } = useTranslation();
  const ctx = useWriteContext();
  const online = useOnline();
  const view = usePhotoUrl(item.photo);
  const reasonId = useId();
  const mounted = useMounted();
  const [progress, setProgress] = useState<number | "preparing" | null>(null);
  const [error, setError] = useState<FileErrorCode | null>(null);
  const [confirming, setConfirming] = useState(false);

  const reason = !online ? t("files.needsNetwork") : item.pending ? t("files.pendingItem") : null;
  const disabled = progress !== null || reason !== null;

  async function onFile(file: File) {
    setError(null);
    setProgress("preparing");
    try {
      const prepared = await prepareFile(file, "photo");
      setProgress(0);
      await setPhoto(ctx, item.id, item.photo, prepared, setProgress, (refusal) => {
        if (mounted.current) setError(refusal.code); else reportLate(ctx, refusal);
      });
    } catch (e) {
      if (mounted.current) setError(e instanceof FileError ? e.code : "unknown"); else reportLate(ctx, e);
    } finally {
      if (mounted.current) setProgress(null);
    }
  }

  return (
    <section className="stack" aria-label={t("files.photo.title")}>
      {item.photo && (view.status === "ready"
        ? <img src={view.url} alt={t("files.photo.alt", { name: item.name })} className={styles.photo} />
        : view.status === "loading"
          ? <p role="status" className="muted">{t("files.photo.loading")}</p>
          : <p className="muted">{t(`files.photo.${view.status}`)}</p>)}
      {progress !== null && (
        <p role="status">{progress === "preparing" ? t("files.preparing") : t("files.uploading", { percent: Math.round(progress * 100) })}</p>
      )}
      {error && <p role="alert">{t(`files.error.${error}`)}</p>}
      {reason && <p id={reasonId} className="muted">{reason}</p>}
      <div className="row">
        <FileButtons use="photo" disabled={disabled} describedBy={reason ? reasonId : undefined}
          takeLabel={t("files.photo.take")} chooseLabel={item.photo ? t("files.photo.replace") : t("files.photo.choose")} onFile={(f) => void onFile(f)} />
        {item.photo && !confirming && (
          <button type="button" disabled={disabled} aria-describedby={reason ? reasonId : undefined} onClick={() => setConfirming(true)}>
            {t("files.photo.remove")}
          </button>
        )}
      </div>
      {item.photo && confirming && (
        <div className="panel stack" role="group" aria-label={t("files.photo.remove")}>
          <p>{t("files.photo.confirmRemove")}</p>
          <div className="row">
            <button type="button" className="primary" onClick={() => { removePhoto(ctx, item.id, item.photo!); setConfirming(false); }}>{t("files.confirm")}</button>
            <button type="button" onClick={() => setConfirming(false)}>{t("files.keep")}</button>
          </div>
        </div>
      )}
    </section>
  );
}
