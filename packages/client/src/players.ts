/** Who is playing: your country (a guess from browser settings) and the AI badge for computer opponents. */

const KEY = "inkfall.country";

/** Common time zones to a country. A time zone says far more about where you are than a language does. */
const TZ: Record<string, string> = {
  "Asia/Kolkata": "in", "Asia/Calcutta": "in", "America/New_York": "us", "America/Chicago": "us", "America/Denver": "us",
  "America/Los_Angeles": "us", "America/Phoenix": "us", "America/Toronto": "ca", "America/Vancouver": "ca", "Europe/London": "gb",
  "Europe/Dublin": "ie", "Europe/Paris": "fr", "Europe/Berlin": "de", "Europe/Madrid": "es", "Europe/Rome": "it", "Europe/Amsterdam": "nl",
  "Europe/Stockholm": "se", "Europe/Warsaw": "pl", "Europe/Moscow": "ru", "Europe/Istanbul": "tr", "Asia/Tokyo": "jp", "Asia/Seoul": "kr",
  "Asia/Shanghai": "cn", "Asia/Hong_Kong": "hk", "Asia/Singapore": "sg", "Asia/Dubai": "ae", "Asia/Karachi": "pk", "Asia/Dhaka": "bd",
  "Asia/Colombo": "lk", "Asia/Kathmandu": "np", "Asia/Jakarta": "id", "Asia/Manila": "ph", "Asia/Bangkok": "th", "Asia/Ho_Chi_Minh": "vn",
  "Australia/Sydney": "au", "Australia/Melbourne": "au", "Pacific/Auckland": "nz", "America/Sao_Paulo": "br", "America/Mexico_City": "mx",
  "America/Argentina/Buenos_Aires": "ar", "Africa/Lagos": "ng", "Africa/Johannesburg": "za", "Africa/Cairo": "eg", "Africa/Nairobi": "ke",
};

/** Countries offered in the picker. */
export const COUNTRIES = ["in","us","gb","ca","au","nz","ie","de","fr","es","it","nl","se","pl","ru","tr","jp","kr","cn","hk","sg","ae","pk","bd","lk","np","id","ph","th","vn","br","mx","ar","ng","za","eg","ke"];

export function countryName(code: string): string {
  try { return new Intl.DisplayNames(["en"], { type: "region" }).of(code.toUpperCase()) ?? code.toUpperCase(); } catch { return code.toUpperCase(); }
}

export function setPlayerCountry(code: string) {
  try { localStorage.setItem(KEY, code); } catch { /* storage blocked */ }
}

/**
 * Lowercase ISO country code, or null. Order: your saved choice, then your time zone, then the region of your browser language.
 * All are hints from browser settings, not your location, and none leave the device.
 */
export function playerCountry(): string | null {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved && /^[a-z]{2}$/.test(saved)) return saved;
  } catch { /* storage blocked: fall through */ }
  const tz = TZ[Intl.DateTimeFormat().resolvedOptions().timeZone];
  if (tz) return tz;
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
