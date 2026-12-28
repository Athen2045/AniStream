/**
 * What the title editor's number boxes accept. They hold text while typing, so a box can be empty
 * or end in a decimal point; the number is read from it when needed.
 */

/** 0 to 10 with one decimal, as AniList keeps it. A comma works as the decimal point too. */
const SCORE = /^(?:10(?:[.,]0?)?|\d(?:[.,]\d?)?)?$/;
const COUNT = /^\d{0,5}$/;

export function fieldNumber(text: string): number {
  return Number(text.replace(",", ".")) || 0;
}

/** The new text, or undefined to refuse the keystroke. */
export function typedScore(text: string): string | undefined {
  return SCORE.test(text) ? text : undefined;
}

export function typedCount(text: string, total?: number): string | undefined {
  if (!COUNT.test(text) || fieldNumber(text) > (total ?? Infinity)) return undefined;
  return text.replace(/^0+(?=\d)/, "");
}

/** 0 means no score, shown as an empty box. */
export function scoreText(score: number): string {
  return score > 0 ? String(Number(Math.min(10, score).toFixed(1))) : "";
}

/** How much of one of the ten bars a score fills, 0 to 1. */
export function barFill(score: number, bar: number): number {
  return Math.min(1, Math.max(0, score - (bar - 1)));
}
