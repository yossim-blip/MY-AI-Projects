import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { CATEGORIES, CONDITIONS, validateItem, type Category, type Condition, type ItemErrors, type ItemInput } from "@shelvx/shared";
import { createItem, createLocation, updateItem } from "../inventory/inventoryApi";
import { useInventory, useWriteContext, type ItemRow } from "../inventory/InventoryProvider";
import { LocationPicker } from "../locations/LocationPicker";

type Field = keyof ItemInput;
const ORDER: Field[] = ["name", "locationId", "quantity", "category", "description", "condition", "brand", "model", "tags", "purchaseDate", "warrantyExpiresOn"];
const MORE: Field[] = ["description", "condition", "brand", "model", "tags", "purchaseDate", "warrantyExpiresOn"];

/** Translation key of the message for a validation error. */
function errorKey(field: Field, code: NonNullable<ItemErrors[Field]>): string {
  if (code === "beforePurchase") return "items.error.beforePurchase";
  if (field === "name" || field === "quantity" || field === "tags" || field === "locationId") return `items.error.${field}`;
  if ((field === "purchaseDate" || field === "warrantyExpiresOn") && code === "invalid") return "items.error.date";
  return `items.error.${code}`;
}

/** Add (`/items/new?location=`) or edit (`/items/:id/edit`) an item. */
export function ItemForm() {
  const { t } = useTranslation();
  const { id } = useParams();
  const { items, loaded } = useInventory();
  if (!loaded) return <p role="status">{t("app.loading")}</p>;
  const existing = id ? items.find((i) => i.id === id) : undefined;
  if (id && !existing) {
    return <div className="empty stack"><p>{t("items.notFound")}</p><Link to="/items">{t("items.back")}</Link></div>;
  }
  return <ItemFormBody key={id ?? "new"} existing={existing} />;
}

function ItemFormBody({ existing }: { existing: ItemRow | undefined }) {
  const { t } = useTranslation();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const ctx = useWriteContext();
  const { tree } = useInventory();
  const lastKey = `shelvx.user.${ctx.uid}.${ctx.householdId}.lastLocation`;

  const [name, setName] = useState(existing?.name ?? "");
  const [locationId, setLocationId] = useState<string | null>(() => {
    if (existing) return existing.locationId;
    const wanted = [params.get("location"), localStorage.getItem(lastKey)].find((l) => l && tree.has(l));
    return wanted ?? (tree.roots.length === 1 && tree.descendantsOf(tree.roots[0]!).size === 0 ? tree.roots[0]! : null);
  });
  const [quantity, setQuantity] = useState(String(existing?.quantity ?? 1));
  const [category, setCategory] = useState<Category>(existing?.category ?? "other");
  const [description, setDescription] = useState(existing?.description ?? "");
  const [condition, setCondition] = useState<Condition>(existing?.condition ?? "good");
  const [brand, setBrand] = useState(existing?.brand ?? "");
  const [model, setModel] = useState(existing?.model ?? "");
  const [tagsText, setTagsText] = useState(existing?.tags.join(", ") ?? "");
  const [purchaseDate, setPurchaseDate] = useState(existing?.purchaseDate ?? "");
  const [warrantyExpiresOn, setWarrantyExpiresOn] = useState(existing?.warrantyExpiresOn ?? "");
  const [errors, setErrors] = useState<ItemErrors>({});
  const [moreOpen, setMoreOpen] = useState(false);
  const [focus, setFocus] = useState<{ field: Field; n: number } | null>(null);
  const [newLocation, setNewLocation] = useState("");
  const submitted = useRef(false);

  useEffect(() => { if (focus) document.getElementById(`if-${focus.field}`)?.focus(); }, [focus]);

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitted.current) return;
    const input: ItemInput = {
      name: name.trim(), description: description.trim(), quantity: quantity.trim() === "" ? Number.NaN : Number(quantity), condition, locationId: locationId ?? "",
      category, brand: brand.trim(), model: model.trim(), tags: tagsText.split(",").map((s) => s.trim()).filter(Boolean),
      purchaseDate: purchaseDate || null, warrantyExpiresOn: warrantyExpiresOn || null,
    };
    const found = validateItem(input);
    const first = ORDER.find((f) => found[f]);
    if (first) {
      setErrors(found);
      if (MORE.includes(first)) setMoreOpen(true);
      setFocus((f) => ({ field: first, n: (f?.n ?? 0) + 1 }));
      return;
    }
    submitted.current = true; // the write returns at once, so a second tap must not create a second item
    if (existing) {
      const changes: Partial<ItemInput> = {};
      for (const k of Object.keys(input) as Field[]) {
        if (JSON.stringify(input[k]) !== JSON.stringify(existing[k])) (changes as Record<string, unknown>)[k] = input[k];
      }
      if (Object.keys(changes).length) updateItem(ctx, existing.id, changes);
      nav(`/items/${existing.id}`, { replace: true, state: { saved: true } });
    } else {
      const newId = createItem(ctx, input);
      try { localStorage.setItem(lastKey, input.locationId); } catch { /* storage blocked */ }
      nav(`/items/${newId}`, { replace: true, state: { created: true, saved: true } });
    }
  }

  function addLocation() {
    const n = newLocation.trim();
    if (!n) return;
    setLocationId(createLocation(ctx, { name: n, kind: "room", parentId: null }));
    setNewLocation("");
  }

  const err = (f: Field) => errors[f];
  const field = (f: Field, label: string, control: (p: object) => ReactNode) => (
    <div>
      <label htmlFor={`if-${f}`}>{label}</label>
      {control({ id: `if-${f}`, "aria-invalid": err(f) ? true : undefined, "aria-describedby": err(f) ? `if-${f}-err` : undefined })}
      {err(f) && <p id={`if-${f}-err`} role="alert">{t(errorKey(f, err(f)!))}</p>}
    </div>
  );
  const showPicker = tree.roots.length > 0 || locationId !== null;

  return (
    <form onSubmit={onSubmit} className="stack" noValidate>
      <h1>{existing ? t("items.editTitle") : t("items.addTitle")}</h1>
      {field("name", t("items.field.name"), (p) => <input {...p} value={name} dir="auto" autoFocus={!existing} onChange={(e) => setName(e.target.value)} />)}
      {showPicker ? field("locationId", t("items.field.location"), (p) => (
        <LocationPicker id="if-locationId" value={locationId} onChange={setLocationId} emptyLabel={t("items.chooseLocation")}
          describedBy={(p as { "aria-describedby"?: string })["aria-describedby"]} />
      )) : (
        <div className="panel stack">
          <p className="muted">{t("items.newLocation.hint")}</p>
          <label htmlFor="if-newLocation">{t("items.newLocation.label")}</label>
          <input id="if-newLocation" value={newLocation} dir="auto" aria-invalid={err("locationId") ? true : undefined}
            aria-describedby={err("locationId") ? "if-locationId-err" : undefined} onChange={(e) => setNewLocation(e.target.value)} />
          <button type="button" onClick={addLocation}>{t("items.newLocation.create")}</button>
          {err("locationId") && <p id="if-locationId-err" role="alert">{t("items.error.locationId")}</p>}
        </div>
      )}
      {field("quantity", t("items.field.quantity"), (p) => <input {...p} type="number" inputMode="numeric" min={1} max={9999} value={quantity} onChange={(e) => setQuantity(e.target.value)} />)}
      {field("category", t("items.field.category"), (p) => (
        <select {...p} value={category} onChange={(e) => setCategory(e.target.value as Category)}>
          {CATEGORIES.map((c) => <option key={c} value={c}>{t(`items.category.${c}`)}</option>)}
        </select>
      ))}
      <details open={moreOpen} onToggle={(e) => setMoreOpen(e.currentTarget.open)}>
        <summary>{t("items.more")}</summary>
        <div className="stack">
          {field("description", t("items.field.description"), (p) => <textarea {...p} value={description} dir="auto" onChange={(e) => setDescription(e.target.value)} />)}
          {field("condition", t("items.field.condition"), (p) => (
            <select {...p} value={condition} onChange={(e) => setCondition(e.target.value as Condition)}>
              {CONDITIONS.map((c) => <option key={c} value={c}>{t(`items.condition.${c}`)}</option>)}
            </select>
          ))}
          {field("brand", t("items.field.brand"), (p) => <input {...p} value={brand} dir="auto" onChange={(e) => setBrand(e.target.value)} />)}
          {field("model", t("items.field.model"), (p) => <input {...p} value={model} dir="auto" onChange={(e) => setModel(e.target.value)} />)}
          {field("tags", t("items.field.tags"), (p) => <input {...p} value={tagsText} dir="auto" onChange={(e) => setTagsText(e.target.value)} />)}
          {field("purchaseDate", t("items.field.purchaseDate"), (p) => <input {...p} type="date" value={purchaseDate} onChange={(e) => setPurchaseDate(e.target.value)} />)}
          {field("warrantyExpiresOn", t("items.field.warrantyExpiresOn"), (p) => <input {...p} type="date" value={warrantyExpiresOn} onChange={(e) => setWarrantyExpiresOn(e.target.value)} />)}
        </div>
      </details>
      <div className="row">
        <button type="submit" className="primary">{t("items.save")}</button>
        <Link to={existing ? `/items/${existing.id}` : "/items"} className="button">{t("items.cancel")}</Link>
      </div>
    </form>
  );
}
