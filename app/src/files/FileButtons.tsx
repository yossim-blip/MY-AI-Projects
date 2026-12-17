import type { ChangeEvent } from "react";
import { DOCUMENT_TYPES, PHOTO_TYPES } from "@shelvx/shared";
import styles from "./files.module.css";
import type { FileUse } from "./prepareFile";

interface Props {
  use: FileUse;
  disabled: boolean;
  /** Id of the element that explains why the controls are disabled. */
  describedBy?: string;
  takeLabel: string;
  chooseLabel: string;
  /** Name for a file taken with the camera (cameras call every file `image.jpg`); the real extension is added later. */
  cameraName?: string;
  onFile(file: File): void;
}

/**
 * "Take photo" (touch devices only) and "Choose file" controls. `accept` lists exact types, never `image/*`, so an
 * iPhone converts HEIC pictures to JPEG before handing them over. The same file can be picked again after an error.
 */
export function FileButtons({ use, disabled, describedBy, takeLabel, chooseLabel, cameraName, onFile }: Props) {
  const touch = typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
  const pick = (rename: boolean) => (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    onFile(rename && cameraName ? new File([file], `${cameraName}.jpg`, { type: file.type }) : file);
  };
  const control = (label: string, accept: readonly string[], camera: boolean) => (
    <label className={styles.pick} aria-disabled={disabled}>
      <input type="file" className={styles.input} accept={accept.join(",")} capture={camera ? "environment" : undefined}
        disabled={disabled} aria-describedby={describedBy} onChange={pick(camera)} />
      {label}
    </label>
  );
  return (
    <div className="row">
      {touch && control(takeLabel, PHOTO_TYPES, true)}
      {control(chooseLabel, use === "photo" ? PHOTO_TYPES : DOCUMENT_TYPES, false)}
    </div>
  );
}
