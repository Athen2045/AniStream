import { useEffect, useRef, type RefObject } from "react";

const SEEN_RATIO = 0.6;
const SEEN_AFTER_MS = 500;

/**
 * Calls `onSeen` once, when most of the element has been on screen for half a second in a visible
 * window. Attach the returned ref; without a callback nothing is observed.
 */
export function useSeen<T extends HTMLElement>(onSeen?: () => void): RefObject<T | null> {
  const element = useRef<T>(null);
  const callback = useRef(onSeen);
  useEffect(() => {
    callback.current = onSeen;
  }, [onSeen]);
  const enabled = onSeen !== undefined;
  useEffect(() => {
    if (!enabled) return;
    let visible = false;
    let recorded = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = (): void => {
      clearTimeout(timer);
      if (!recorded && visible && document.visibilityState === "visible")
        timer = setTimeout(() => {
          recorded = true;
          callback.current?.();
        }, SEEN_AFTER_MS);
    };
    const observer = new IntersectionObserver(
      (entries) => {
        visible = entries.some(
          (entry) => entry.isIntersecting && entry.intersectionRatio >= SEEN_RATIO,
        );
        schedule();
      },
      { threshold: SEEN_RATIO },
    );
    if (element.current) observer.observe(element.current);
    document.addEventListener("visibilitychange", schedule);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [enabled]);
  return element;
}
