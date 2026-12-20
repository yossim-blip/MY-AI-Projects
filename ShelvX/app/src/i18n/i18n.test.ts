import { beforeEach, expect, test } from "vitest";
import he from "./he.json";
import en from "./en.json";
import { getLocale, initI18n, setLocale } from "./index";

type Tree = { [k: string]: string | Tree };
function flatten(obj: Tree, prefix = ""): Record<string, string> {
  return Object.entries(obj).reduce<Record<string, string>>((acc, [k, v]) => {
    const key = prefix ? `${prefix}.${k}` : k;
    return typeof v === "string" ? { ...acc, [key]: v } : { ...acc, ...flatten(v, key) };
  }, {});
}
function shapeOf(obj: Tree): Record<string, string[]> {
  return Object.fromEntries(
    Object.entries(flatten(obj)).map(([k, v]) => [k, (v.match(/{{\s*\w+\s*}}/g) ?? []).sort()]),
  );
}

beforeEach(() => localStorage.clear());

test("he and en have the same keys and placeholders, none empty", () => {
  expect(shapeOf(he)).toEqual(shapeOf(en));
  expect(Object.values(flatten(he)).every((v) => v.trim() !== "")).toBe(true);
  expect(Object.values(flatten(en)).every((v) => v.trim() !== "")).toBe(true);
});
test("setLocale switches direction and is remembered", async () => {
  await initI18n();
  await setLocale("he");
  expect(document.documentElement).toHaveAttribute("dir", "rtl");
  expect(document.documentElement).toHaveAttribute("lang", "he");
  expect(localStorage.getItem("shelvx.locale")).toBe("he");
  await setLocale("en");
  expect(document.documentElement).toHaveAttribute("dir", "ltr");
});
test("an invalid stored locale is ignored", async () => {
  localStorage.setItem("shelvx.locale", "xx");
  await initI18n();
  expect(["he", "en"]).toContain(getLocale());
});
