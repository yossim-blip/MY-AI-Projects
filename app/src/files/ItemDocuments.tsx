import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FILE_LIMITS, type FileRef } from "@shelvx/shared";
import { useInventory, useWriteContext, type ItemRow } from "../inventory/InventoryProvider";
import { useOnline } from "../shell/useOnline";
import { FileButtons } from "./FileButtons";
import { formatSize } from "./fileFormat";
import { addDocument, readFile, removeDocument } from "./filesApi";
import { reportLate, useMounted } from "./lateError";
import { FileError, prepareFile, type FileErrorCode } from "./prepareFile";
import styles from "./files.module.css";

type Viewer = { file: FileRef; status: "loading" | "ready" | "error"; url?: string };

/**
 * Receipts and warranty documents of an item: list, add (up to 5), open and remove. Documents always need a
 * network and are never kept on the device. Opening loads the file into a dialog whose "open in a new tab" and
 * "download" links are real anchors: iPhone blocks windows that a script opens after a wait.
 */
export function ItemDocuments({ item }: { item: ItemRow }) {
  const { t } = useTranslation();
  const ctx = useWriteContext();
  const { today } = useInventory();
  const online = useOnline();
  const reasonId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const mounted = useMounted();
  const [progress, setProgress] = useState<number | "preparing" | null>(null);
  const [error, setError] = useState<FileErrorCode | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [viewer, setViewer] = useState<Viewer | null>(null);

  const reason = !online ? t("files.needsNetwork") : item.pending ? t("files.pendingItem") : null;
  const disabled = progress !== null || reason !== null;
  const full = item.documents.length >= FILE_LIMITS.documents;
  const describedBy = reason ? reasonId : undefined;

  async function onFile(file: File) {
    setError(null);
    setProgress("preparing");
    try {
      const prepared = await prepareFile(file, "document");
      setProgress(0);
      await addDocument(ctx, item.id, prepared, setProgress, (refusal) => {
        if (mounted.current) setError(refusal.code); else reportLate(ctx, refusal);
      });
    } catch (e) {
      if (mounted.current) setError(e instanceof FileError ? e.code : "unknown"); else reportLate(ctx, e);
    } finally {
      if (mounted.current) setProgress(null);
    }
  }

  async function open(file: FileRef) {
    setViewer({ file, status: "loading" });
    try {
      const url = URL.createObjectURL(await readFile(file));
      setViewer((v) => (v?.file.path === file.path ? { file, status: "ready", url } : (URL.revokeObjectURL(url), v)));
    } catch {
      setViewer((v) => (v?.file.path === file.path ? { file, status: "error" } : v));
    }
  }

  useEffect(() => {
    const d = dialog.current;
    if (viewer && d && !d.open) { if (d.showModal) d.showModal(); else d.setAttribute("open", ""); }
  }, [viewer]);
  const url = viewer?.url;
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);

  return (
    <section className="stack" aria-labelledby={`${reasonId}-title`}>
      <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline" }}>
        <h2 id={`${reasonId}-title`} style={{ margin: 0 }}>{t("files.documents.title")}</h2>
        <span className="muted">{t("files.documents.count", { n: item.documents.length, max: FILE_LIMITS.documents })}</span>
      </div>
      {item.documents.length === 0 ? <p className="muted">{t("files.documents.empty")}</p> : (
        <ul className={styles.docs}>
          {item.documents.map((d) => (
            <li key={d.path} className={`panel ${styles.doc}`}>
              <div className={styles.name}><bdi>{d.originalName}</bdi></div>
              <div className={styles.meta}>
                {d.contentType === "application/pdf" ? t("files.documents.typePdf") : t("files.documents.typeImage")} · <bdi>{formatSize(d.size)}</bdi>
              </div>
              {confirming === d.path ? (
                <div className="stack" role="group" aria-label={t("files.documents.removeNamed", { name: d.originalName })}>
                  <p>{t("files.documents.confirmRemove", { name: d.originalName })}</p>
                  <div className="row">
                    <button type="button" className="primary" onClick={() => { removeDocument(ctx, item.id, d); setConfirming(null); }}>{t("files.confirm")}</button>
                    <button type="button" onClick={() => setConfirming(null)}>{t("files.keep")}</button>
                  </div>
                </div>
              ) : (
                <div className="row">
                  <button type="button" disabled={!online} aria-describedby={online ? undefined : reasonId}
                    aria-label={t("files.documents.openNamed", { name: d.originalName })} onClick={() => void open(d)}>
                    {t("files.documents.open")}
                  </button>
                  <button type="button" disabled={disabled} aria-describedby={describedBy}
                    aria-label={t("files.documents.removeNamed", { name: d.originalName })} onClick={() => setConfirming(d.path)}>
                    {t("files.documents.remove")}
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {progress !== null && (
        <p role="status">{progress === "preparing" ? t("files.preparing") : t("files.uploading", { percent: Math.round(progress * 100) })}</p>
      )}
      {error && <p role="alert">{t(`files.error.${error}`)}</p>}
      {reason && <p id={reasonId} className="muted">{reason}</p>}
      {full ? <p className="muted">{t("files.documents.full", { max: FILE_LIMITS.documents })}</p> : (
        <FileButtons use="document" disabled={disabled} describedBy={describedBy} takeLabel={t("files.documents.take")}
          chooseLabel={t("files.documents.choose")} cameraName={t("files.documents.defaultName", { date: today })} onFile={(f) => void onFile(f)} />
      )}
      {viewer && (
        <dialog ref={dialog} className={styles.viewer} aria-label={t("files.documents.viewer", { name: viewer.file.originalName })} onClose={() => setViewer(null)}>
          <div className="stack">
            <div className={styles.name}><bdi>{viewer.file.originalName}</bdi></div>
            {viewer.status === "loading" && <p role="status" className="muted">{t("files.documents.loading")}</p>}
            {viewer.status === "error" && <p role="alert">{t("files.documents.loadError")}</p>}
            {viewer.status === "ready" && viewer.file.contentType.startsWith("image/") && <img src={viewer.url} alt={viewer.file.originalName} />}
            <div className="row">
              {viewer.status === "ready" && (
                <>
                  <a className="button primary" href={viewer.url} target="_blank" rel="noopener">{t("files.documents.openNewTab")}</a>
                  <a className="button" href={viewer.url} download={viewer.file.originalName}>{t("files.documents.download")}</a>
                </>
              )}
              <button type="button" onClick={() => setViewer(null)}>{t("files.documents.close")}</button>
            </div>
          </div>
        </dialog>
      )}
    </section>
  );
}
