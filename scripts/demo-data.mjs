// Adds Hebrew and English sample locations and 40 items to an existing LOCAL user's household.
// Usage (emulators running, user already signed up): npm run demo -- you@example.com
// Refuses to run unless Firestore and Auth point at local emulators and the project is demo-shelvx.
import { pathToFileURL } from "node:url";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { Timestamp, getFirestore } from "firebase-admin/firestore";

const PROJECT = "demo-shelvx";
const DAY = 86_400_000;
const isLocal = (hostPort) => /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(hostPort ?? "");

/** Throws unless the environment targets the local `demo-shelvx` emulators. */
export function assertLocalEmulator(env) {
  for (const name of ["FIRESTORE_EMULATOR_HOST", "FIREBASE_AUTH_EMULATOR_HOST"]) {
    if (!env[name]) throw new Error(`${name} is not set: this script only runs against the local emulators.`);
    if (!isLocal(env[name])) throw new Error(`${name}=${env[name]} is not a local address. Refusing to run.`);
  }
  for (const name of ["GCLOUD_PROJECT", "GOOGLE_CLOUD_PROJECT", "FIREBASE_PROJECT_ID"]) {
    if (env[name] && env[name] !== PROJECT) throw new Error(`${name}=${env[name]}: only the ${PROJECT} project is allowed.`);
  }
}

const LOCATIONS = [
  ["home", "הבית", "building", null], ["living", "סלון", "room", "home"], ["bookcase", "ארון ספרים", "cabinet", "living"],
  ["storage", "מחסן", "storage", "home"], ["shelf1", "מדף 1", "shelf", "storage"], ["shelf2", "מדף 2", "shelf", "storage"],
  ["toolbox", "ארגז כלים", "box", "storage"],
  ["garage", "Garage", "room", null], ["bench", "Workbench", "shelf", "garage"], ["cabinet", "Tool cabinet", "cabinet", "garage"],
  ["yard", "Back yard", "yard", null], ["shed", "Garden shed", "storage", "yard"],
];

// name, brand, model, category, location, quantity, condition, warranty days from today (null = none), tags
const ITEMS = [
  ["מקדחה", "Bosch", "GSB 18V", "tools", "shelf1", 1, "good", 45, ["חשמלי", "אלחוטי"]],
  ["Cordless drill", "Makita", "DHP453", "tools", "bench", 1, "good", 12, ["power"]],
  ["פטיש", "Stanley", "", "tools", "toolbox", 2, "worn", null, []],
  ["Hammer", "Estwing", "E3-16S", "tools", "cabinet", 1, "good", null, ["hand tool"]],
  ["מברגה חשמלית", "Black+Decker", "BCD702", "tools", "toolbox", 1, "good", -30, []],
  ["Socket set", "Craftsman", "CMMT12", "tools", "cabinet", 1, "new", 700, ["mechanic"]],
  ["מסור עגול", "DeWalt", "DWE575", "tools", "shelf2", 1, "good", 200, ["נגרות"]],
  ["Tape measure", "Stanley", "PowerLock", "tools", "bench", 3, "good", null, []],
  ["טלוויזיה", "Samsung", "QE55Q60", "electronics", "living", 1, "good", 20, ["סלון"]],
  ["Laptop", "Lenovo", "ThinkPad T14", "electronics", "bookcase", 1, "good", 365, ["work"]],
  ["Bluetooth speaker", "JBL", "Flip 6", "electronics", "bookcase", 1, "worn", -200, []],
  ["מטען נייד", "Anker", "PowerCore", "electronics", "shelf1", 2, "good", 30, []],
  ["Router", "TP-Link", "Archer AX55", "electronics", "storage", 1, "good", 400, ["network"]],
  ["מקרר", "LG", "GBB72", "appliances", "home", 1, "good", 180, ["מטבח"]],
  ["Vacuum cleaner", "Dyson", "V11", "appliances", "storage", 1, "good", 5, ["cleaning"]],
  ["מייבש כביסה", "Bosch", "WTH85", "appliances", "storage", 1, "good", -5, []],
  ["Coffee machine", "De'Longhi", "Magnifica S", "appliances", "living", 1, "good", 90, []],
  ["מכסחת דשא", "Husqvarna", "LC140", "garden", "shed", 1, "worn", 31, ["גינה"]],
  ["Garden hose", "Gardena", "Classic 20m", "garden", "shed", 2, "good", null, []],
  ["Pruning shears", "Fiskars", "PowerGear", "garden", "shed", 1, "good", null, ["garden"]],
  ["מזרן גינה", "", "", "garden", "yard", 4, "broken", null, ["לתיקון"]],
  ["Dining table", "IKEA", "Ingatorp", "furniture", "living", 1, "good", null, []],
  ["כיסא משרדי", "Herman Miller", "Aeron", "furniture", "living", 2, "good", 600, []],
  ["Bookshelf", "IKEA", "Billy", "furniture", "bookcase", 1, "good", null, ["books"]],
  ["אופניים", "Trek", "Marlin 5", "sports", "storage", 2, "good", 15, ["רכיבה"]],
  ["Tennis racket", "Wilson", "Pro Staff", "sports", "storage", 2, "worn", null, []],
  ["Yoga mat", "Manduka", "PRO", "sports", "home", 1, "good", null, []],
  ["Car jack", "Halfords", "2T", "automotive", "garage", 1, "good", null, ["car"]],
  ["מדחס אוויר", "Michelin", "MB 24", "automotive", "garage", 1, "good", 25, ["צמיגים"]],
  ["Jumper cables", "Energizer", "", "automotive", "garage", 1, "good", null, []],
  ["נברשת", "", "", "home", "living", 1, "good", null, []],
  ["Candles", "Yankee", "", "home", "bookcase", 12, "new", null, ["decor"]],
  ["Winter blankets", "", "", "home", "shelf2", 6, "good", null, ["storage"]],
  ["שואב אבק רובוטי", "Roborock", "S7", "appliances", "home", 1, "good", 270, []],
  ["Printer", "HP", "LaserJet M110", "electronics", "bookcase", 1, "worn", -400, ["office"]],
  ["Ladder", "Werner", "6 ft", "tools", "garage", 1, "good", null, []],
  ["תיבת תרופות", "", "", "home", "home", 1, "good", null, []],
  ["Flashlight", "Fenix", "PD36R", "tools", "toolbox", 3, "new", 800, []],
  ["ערכת עזרה ראשונה", "", "", "home", "storage", 1, "good", 10, ["בטיחות"]],
  ["Camping tent", "Coleman", "Skydome 4", "sports", "shelf2", 1, "good", null, ["camping"]],
];

/** Locations and items of the demo household. `warrantyDays` is relative to the day the script runs. */
export function buildDemoData() {
  return {
    locations: LOCATIONS.map(([key, name, kind, parentKey]) => ({ key, name, kind, parentKey })),
    items: ITEMS.map(([name, brand, model, category, locationKey, quantity, condition, warrantyDays, tags], i) =>
      ({ key: `item-${String(i + 1).padStart(2, "0")}`, name, brand, model, category, locationKey, quantity, condition, warrantyDays, tags })),
  };
}

const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);

/** Writes the demo data with deterministic ids, so running it twice updates instead of duplicating. */
export async function seedDemo(db, householdId, uid, now = new Date()) {
  const { locations, items } = buildDemoData();
  const home = db.doc(`households/${householdId}`);
  const batch = db.batch();
  // updatedAt is "now" (createdAt is spread out for ordering): a signed-in device syncs only documents newer than its
  // cursor, so back-dated rows would stay invisible to an app that is already open.
  const updatedAt = Timestamp.fromMillis(now.getTime());
  locations.forEach((l, i) => {
    const at = Timestamp.fromMillis(now.getTime() - (locations.length - i) * 3_600_000);
    batch.set(home.collection("locations").doc(`demo-${l.key}`), {
      name: l.name, kind: l.kind, parentId: l.parentKey ? `demo-${l.parentKey}` : null, createdAt: at, updatedAt, deletedAt: null,
    });
  });
  items.forEach((it, i) => {
    const at = Timestamp.fromMillis(now.getTime() - (items.length - i) * 600_000);
    const expires = it.warrantyDays === null ? null : isoDay(now.getTime() + it.warrantyDays * DAY);
    batch.set(home.collection("items").doc(`demo-${it.key}`), {
      name: it.name, description: "", quantity: it.quantity, condition: it.condition, locationId: `demo-${it.locationKey}`,
      category: it.category, brand: it.brand, model: it.model, tags: it.tags,
      purchaseDate: expires ? isoDay(now.getTime() + it.warrantyDays * DAY - 365 * DAY) : null, warrantyExpiresOn: expires,
      photo: null, documents: [], createdBy: uid, updatedBy: uid, createdAt: at, updatedAt, deletedAt: null,
    });
  });
  await batch.commit();
  return { locations: locations.length, items: items.length };
}

async function main() {
  const email = process.argv[2]?.trim().toLowerCase();
  if (!email?.includes("@")) throw new Error("Usage: npm run demo -- <email>");
  process.env.FIRESTORE_EMULATOR_HOST ??= "127.0.0.1:8080";
  process.env.FIREBASE_AUTH_EMULATOR_HOST ??= "127.0.0.1:9099";
  assertLocalEmulator(process.env);
  initializeApp({ projectId: PROJECT });
  let user;
  try { user = await getAuth().getUserByEmail(email); }
  catch { throw new Error(`No local user ${email}. Start \`npm run dev\`, sign up with that email in the app first.`); }
  const db = getFirestore();
  const profile = await db.doc(`users/${user.uid}`).get();
  if (!profile.exists) throw new Error("This user has no household yet. Sign in once with the app first.");
  const n = await seedDemo(db, profile.get("activeHouseholdId"), user.uid);
  console.log(`Added ${n.locations} locations and ${n.items} items for ${email} (local emulator only).`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((e) => { console.error(e.message); process.exit(1); });
}
