const UPPERCASE_TOKENS = new Set(["ONA", "OVA", "TV", "MAL", "MU", "EN", "JP", "CN", "KR"]);

/** Keep media acronyms visually consistent while leaving ordinary labels readable. */
export function formatMediaLabel(value: string | undefined, fallback = "media"): string {
  if (!value) return fallback;
  return value
    .split("_")
    .filter(Boolean)
    .map((part) => {
      const uppercase = part.toLocaleUpperCase();
      if (UPPERCASE_TOKENS.has(uppercase)) return uppercase;
      return `${uppercase.slice(0, 1)}${uppercase.slice(1).toLocaleLowerCase()}`;
    })
    .join(" ");
}

/** A title's format, with AniList's "Manga" named by country: manhwa (Korea), manhua (China, Taiwan, Hong Kong). */
export function mediaKindLabel(
  media: { format?: string; countryOfOrigin?: string },
  fallback?: string,
): string {
  if (media.format === "MANGA") {
    if (media.countryOfOrigin === "KR") return "Manhwa";
    if (["CN", "TW", "HK"].includes(media.countryOfOrigin ?? "")) return "Manhua";
  }
  return formatMediaLabel(media.format, fallback);
}
