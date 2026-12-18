import { Armchair, Bike, Car, House, Package, Sprout, Tv, WashingMachine, Wrench, type LucideIcon } from "lucide-react";
import type { Category } from "@shelvx/shared";

const ICONS: Record<Category, LucideIcon> = {
  tools: Wrench, electronics: Tv, appliances: WashingMachine, garden: Sprout, home: House,
  furniture: Armchair, sports: Bike, automotive: Car, other: Package,
};

/**
 * A decorative tile with the icon of an item's category (`data-icon` names it, for tests and styling).
 * The category itself is shown in words elsewhere, so the icon is hidden from screen readers.
 */
export function CategoryIcon({ category, size = 18 }: { category: string; size?: number }) {
  const key = (category in ICONS ? category : "other") as Category;
  const Icon = ICONS[key];
  return (
    <span className="cat-icon" data-icon={key}>
      <Icon size={size} strokeWidth={1.75} aria-hidden="true" />
    </span>
  );
}
