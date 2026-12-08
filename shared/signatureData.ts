/**
 * Guest sign flow stores canvas toDataURL output (JPEG/PNG base64).
 * Reject anything else before DB write / Chromium PDF HTML interpolation —
 * raw http(s) URLs or attribute breakouts become SSRF / script in puppeteer.
 */

const SAFE_SIGNATURE_DATA_URL =
  /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/]+=*$/;

/** ~450KB decoded; canvas signatures are typically well under this. */
export const MAX_SIGNATURE_DATA_LENGTH = 600_000;

export function isSafeSignatureDataUrl(
  value: string | null | undefined
): value is string {
  if (typeof value !== "string" || value.length === 0) return false;
  if (value.length > MAX_SIGNATURE_DATA_LENGTH) return false;
  return SAFE_SIGNATURE_DATA_URL.test(value);
}

/** For HTML/PDF: only return allowlisted data URLs; drop malicious/legacy junk. */
export function sanitizeSignatureDataForHtml(
  value: string | null | undefined
): string | null {
  return isSafeSignatureDataUrl(value) ? value : null;
}
