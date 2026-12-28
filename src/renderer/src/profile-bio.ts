/**
 * An AniList bio (HTML and Markdown) as one line of plain text. Line breaks and the spaces inside a
 * link's brackets separate words, so they stay as spaces ("Creator of[ AniStream](…)").
 */
export function plainBio(
  markup: string,
  toText: (html: string) => string = (html) =>
    new DOMParser().parseFromString(html, "text/html").body.textContent ?? "",
): string {
  return toText(markup.replace(/<(?:br|\/p|\/div|\/li|\/h[1-6])\b[^>]*>/gi, " $&"))
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(?:\*\*|__|~~|~!|!~)/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
