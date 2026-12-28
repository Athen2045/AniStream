/** Longer than a wheel notch keeps gliding on Windows (about 0.2 s). */
const GLIDE_MS = 400;

let lastWheelAt = -Infinity;
let release: (() => void) | undefined;

if (typeof window !== "undefined")
  window.addEventListener("wheel", () => (lastWheelAt = performance.now()), {
    capture: true,
    passive: true,
  });

/**
 * Moves the page to `top` at once. On Windows a mouse-wheel scroll may still be gliding, and it
 * would carry its remaining distance into the page that opens next. Only then, and only until that
 * glide is over, the page is held where it was put; new input from the user lets go at once.
 */
export function jumpPageTo(top: number): void {
  release?.();
  const jump = (): void => window.scrollTo({ top, behavior: "instant" });
  jump();
  const glideLeft = lastWheelAt + GLIDE_MS - performance.now();
  if (document.documentElement.dataset.platform !== "win32" || glideLeft <= 0) return;

  // Where the page really landed: it may be shorter than `top`, or rounded to a screen pixel.
  const landed = window.scrollY;
  const hold = (): void => {
    if (window.scrollY !== landed) jump();
  };
  const inputs = ["wheel", "pointerdown", "keydown"] as const;
  const letGo = (): void => release?.();
  const timer = window.setTimeout(letGo, glideLeft);
  release = () => {
    release = undefined;
    window.clearTimeout(timer);
    window.removeEventListener("scroll", hold);
    for (const input of inputs) window.removeEventListener(input, letGo, true);
  };
  window.addEventListener("scroll", hold, { passive: true });
  for (const input of inputs)
    window.addEventListener(input, letGo, { capture: true, passive: true });
}
