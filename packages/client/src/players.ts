/** Who is playing: your country (a guess from browser settings) and the AI badge for computer opponents. */

const KEY = "inkfall.country";

/**
 * Lowercase ISO country code such as "in" or "us", or null if unknown.
 * Source: a saved choice, else the region in your browser's language setting (en-IN gives India).
 * That is a hint about your settings, not your location, and it never leaves the device.
 */
export function playerCountry(): string | null {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved && /^[a-z]{2}$/.test(saved)) return saved;
  } catch { /* storage blocked: fall through */ }
  for (const lang of navigator.languages?.length ? navigator.languages : [navigator.language]) {
    const region = (lang ?? "").split("-").slice(1).find((p) => /^[A-Za-z]{2}$/.test(p));
    if (region) return region.toLowerCase();
  }
  return null;
}

const GLOBE = '<svg class="globe" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>';

export function flagHtml(code: string | null): string {
  return code ? `<span class="fi fi-${code}" title="${code.toUpperCase()}"></span>` : GLOBE;
}

export const AI_BADGE = '<span class="ai-badge sm" title="Computer opponent">AI</span>';
