/** Trims and lowercases an email so allowlist matching is stable. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}
