import { useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { LIMITS, LOCATION_KINDS, type LocationKind } from "@shelvx/shared";
import { createLocation, updateLocation, type LocationInput } from "../inventory/inventoryApi";
import { useWriteContext } from "../inventory/InventoryProvider";
import { LocationPicker } from "./LocationPicker";

export interface LocationDraft { id?: string; name: string; kind: LocationKind; parentId: string | null }

/** Add or edit a location. The save starts at once and the form closes; offline it stays pending until synced. */
export function LocationForm({ draft, onDone, onCancel }: { draft: LocationDraft; onDone(id: string): void; onCancel(): void }) {
  const { t } = useTranslation();
  const ctx = useWriteContext();
  const [name, setName] = useState(draft.name);
  const [kind, setKind] = useState<LocationKind>(draft.kind);
  const [parentId, setParentId] = useState(draft.parentId);
  const [error, setError] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const submitted = useRef(false);

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitted.current) return;
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > LIMITS.locationName) { setError(true); nameRef.current?.focus(); return; }
    submitted.current = true;
    if (draft.id) { // only changed fields, so an offline rename cannot overwrite another device's move
      const changes: Partial<LocationInput> = {};
      if (trimmed !== draft.name) changes.name = trimmed;
      if (kind !== draft.kind) changes.kind = kind;
      if (parentId !== draft.parentId) changes.parentId = parentId;
      if (Object.keys(changes).length) updateLocation(ctx, draft.id, changes);
      onDone(draft.id);
    }
    else onDone(createLocation(ctx, { name: trimmed, kind, parentId }));
  }

  return (
    <form onSubmit={onSubmit} className="stack panel" noValidate>
      <div>
        <label htmlFor="lf-name">{t("locations.form.name")}</label>
        <input id="lf-name" ref={nameRef} value={name} dir="auto" autoFocus aria-invalid={error || undefined}
          aria-describedby={error ? "lf-name-err" : undefined} onChange={(e) => { setName(e.target.value); setError(false); }} />
        {error && <p id="lf-name-err" role="alert">{t("locations.form.nameRequired")}</p>}
      </div>
      <div>
        <label htmlFor="lf-kind">{t("locations.form.kind")}</label>
        <select id="lf-kind" value={kind} onChange={(e) => setKind(e.target.value as LocationKind)}>
          {LOCATION_KINDS.map((k) => <option key={k} value={k}>{t(`locations.kind.${k}`)}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor="lf-parent">{t("locations.form.parent")}</label>
        <LocationPicker id="lf-parent" value={parentId} onChange={setParentId} exclude={draft.id} emptyLabel={t("locations.form.topLevel")} />
      </div>
      <div className="row">
        <button type="submit" className="primary">{t("locations.form.save")}</button>
        <button type="button" onClick={onCancel}>{t("locations.form.cancel")}</button>
      </div>
    </form>
  );
}
