import { initializeApp } from "firebase/app";
import { connectAuthEmulator, getAuth } from "firebase/auth";
import {
  CACHE_SIZE_UNLIMITED, connectFirestoreEmulator, initializeFirestore, persistentLocalCache, persistentMultipleTabManager,
} from "firebase/firestore";
import { connectFunctionsEmulator, getFunctions } from "firebase/functions";
import { connectStorageEmulator, getStorage } from "firebase/storage";

const env = import.meta.env;
/** The Firebase app, for services that are loaded later (messaging). */
export const firebaseApp = initializeApp({
  apiKey: env.VITE_FIREBASE_API_KEY,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: env.VITE_FIREBASE_PROJECT_ID,
  appId: env.VITE_FIREBASE_APP_ID,
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET,
});

/** Firebase Auth instance. */
export const auth = getAuth(firebaseApp);
/**
 * Firestore instance with a persistent, multi-tab device cache: the whole inventory of the active household
 * lives there, so the app works offline and repeat launches read only changed records.
 */
export const db = initializeFirestore(firebaseApp, {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager(), cacheSizeBytes: CACHE_SIZE_UNLIMITED }),
});
/** Cloud Functions instance (region us-east1). */
export const functions = getFunctions(firebaseApp, "us-east1");

/**
 * Cloud Storage instance. Retry times are short on purpose: on a bad connection an upload should fail and let the
 * user try again instead of spinning for the default 10 minutes.
 */
export const storage = getStorage(firebaseApp);
storage.maxUploadRetryTime = 30_000;
storage.maxOperationRetryTime = 15_000;

if (env.VITE_USE_EMULATORS === "true") {
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  connectFirestoreEmulator(db, "127.0.0.1", 8080);
  connectFunctionsEmulator(functions, "127.0.0.1", 5001);
  connectStorageEmulator(storage, "127.0.0.1", 9199);
}
