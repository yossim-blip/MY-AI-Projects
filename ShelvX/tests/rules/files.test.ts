import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, test } from "vitest";
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from "@firebase/rules-unit-testing";
import { arrayRemove, arrayUnion, doc, serverTimestamp, setDoc, Timestamp, updateDoc } from "firebase/firestore";

let env: RulesTestEnvironment;
const now = Timestamp.now();

const ref = (over: Record<string, unknown> = {}) => ({
  path: "households/h1/items/i1/f1", contentType: "image/jpeg", size: 1000, originalName: "a.jpg", ...over,
});
const stored = (extra: Record<string, unknown> = {}) => ({
  name: "Drill", description: "", quantity: 1, condition: "good", locationId: "loc1", category: "tools", brand: "", model: "",
  tags: [], purchaseDate: null, warrantyExpiresOn: null, photo: null, documents: [],
  createdBy: "alice", updatedBy: "alice", createdAt: now, updatedAt: now, deletedAt: null, ...extra,
});
const touch = (extra: Record<string, unknown> = {}) => ({ updatedAt: serverTimestamp(), updatedBy: "bob", ...extra });
const docs = (n: number) => Array.from({ length: n }, (_, i) => ref({ path: `households/h1/items/i1/d${i}` }));
const seed = (data: Record<string, unknown>, id = "i1") =>
  env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), `households/h1/items/${id}`), data));
const item = (id = "i1") => doc(env.authenticatedContext("bob").firestore(), `households/h1/items/${id}`);

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-shelvx",
    firestore: { rules: readFileSync("firestore.rules", "utf8"), host: "127.0.0.1", port: 8080 },
  });
});
afterAll(() => env.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "households/h1"), { name: "Home", ownerUid: "alice", timeZone: "UTC", createdAt: now, country: null, plan: "free" });
    await setDoc(doc(db, "households/h1/members/bob"), { uid: "bob", role: "member", displayName: "Bob", joinedAt: now });
  });
  await seed(stored());
});

describe("photo", () => {
  test("a member sets, replaces and clears the photo", async () => {
    await assertSucceeds(updateDoc(item(), touch({ photo: ref() })));
    await assertSucceeds(updateDoc(item(), touch({ photo: ref({ path: "households/h1/items/i1/f2", contentType: "image/webp" }) })));
    await assertSucceeds(updateDoc(item(), touch({ photo: null })));
  });
  test("a PDF is refused as a photo and accepted as a document", async () => {
    const pdf = ref({ contentType: "application/pdf", originalName: "a.pdf" });
    await assertFails(updateDoc(item(), touch({ photo: pdf })));
    await assertSucceeds(updateDoc(item(), touch({ documents: arrayUnion(pdf) })));
  });
  test("a FileRef with a missing key is refused", async () => {
    const { size: _s, ...noSize } = ref();
    await assertFails(updateDoc(item(), touch({ photo: noSize })));
    await assertFails(updateDoc(item(), touch({ documents: [noSize] })));
  });
});

describe("documents", () => {
  test("a member adds with arrayUnion up to 5 and removes one with arrayRemove", async () => {
    await seed(stored({ documents: docs(4) }));
    await assertSucceeds(updateDoc(item(), touch({ documents: arrayUnion(ref({ path: "households/h1/items/i1/d4" })) })));
    await assertSucceeds(updateDoc(item(), touch({ documents: arrayRemove(docs(4)[0]) })));
  });
  test("a 6th document is refused", async () => {
    await seed(stored({ documents: docs(5) }));
    await assertFails(updateDoc(item(), touch({ documents: arrayUnion(ref({ path: "households/h1/items/i1/d5" })) })));
  });
  test("two documents added in one write, or one swapped for another, are refused", async () => {
    await seed(stored({ documents: docs(1) }));
    await assertFails(updateDoc(item(), touch({ documents: arrayUnion(ref({ path: "households/h1/items/i1/x1" }), ref({ path: "households/h1/items/i1/x2" })) })));
    await assertFails(updateDoc(item(), touch({ documents: [ref({ path: "households/h1/items/i1/x1" })] })));
  });
  test("removing a document keeps the others in order", async () => {
    await seed(stored({ documents: docs(3) }));
    await assertSucceeds(updateDoc(item(), touch({ documents: arrayRemove(docs(3)[1]) })));
  });
  test("five documents can stay while another field changes", async () => {
    await seed(stored({ documents: docs(5) }));
    await assertSucceeds(updateDoc(item(), touch({ quantity: 2 })));
  });
});

const bad: Record<string, unknown>[] = [
  { path: "households/h2/items/i1/f1" }, { path: "households/h1/items/i2/f1" }, { path: "households/h1/items/i1/a/b" },
  { path: "households/h1/items/i1" }, { contentType: "text/html" }, { size: 0 }, { size: 10485761 }, { size: 1.5 },
  { originalName: "" }, { originalName: "x".repeat(201) }, { extra: 1 },
];
describe.each(bad)("a FileRef with %j", (over) => {
  test("is refused as a photo", () => assertFails(updateDoc(item(), touch({ photo: ref(over) }))));
  test("is refused as a document", () => assertFails(updateDoc(item(), touch({ documents: [ref(over)] }))));
});

describe("create", () => {
  const fresh = (extra: Record<string, unknown>) => ({
    ...stored(extra), createdBy: "bob", updatedBy: "bob", createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  });
  test("an item without files can be created", () => assertSucceeds(setDoc(item("n1"), fresh({}))));
  test("an item that already has a photo is refused", () => assertFails(setDoc(item("n2"), fresh({ photo: ref({ path: "households/h1/items/n2/f1" }) }))));
  test("an item that already has documents is refused", () => assertFails(setDoc(item("n3"), fresh({ documents: [ref({ path: "households/h1/items/n3/f1" })] }))));
});

// Rules allow 1,000 expressions per check: the fullest legal item must still be editable.
test("the largest valid item can be edited and can get its 5th document", async () => {
  await seed(stored({
    name: "n".repeat(120), description: "d".repeat(2000), brand: "b".repeat(80), model: "m".repeat(80),
    tags: Array.from({ length: 10 }, (_, i) => `tag${i}`.padEnd(30, "x")),
    purchaseDate: "2026-01-01", warrantyExpiresOn: "2027-01-01",
    photo: ref({ originalName: "p".repeat(200) }), documents: docs(4).map((d) => ({ ...d, originalName: "x".repeat(200) })),
  }));
  await assertSucceeds(updateDoc(item(), touch({ quantity: 9999 })));
  await assertSucceeds(updateDoc(item(), touch({ documents: arrayUnion(ref({ path: "households/h1/items/i1/d4", originalName: "x".repeat(200) })) })));
});
