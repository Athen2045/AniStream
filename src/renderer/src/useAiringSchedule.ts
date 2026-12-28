import { useEffect, useState } from "react";
import type { AiringSchedule, AiringScheduleInput } from "../../shared/contracts";
import { friendlyRemoteError } from "./remote-error";

// The last answer per span/scope stays on screen when a refresh fails (e.g. offline).
const lastSchedules = new Map<string, AiringSchedule>();
const MAX_REMEMBERED_SCHEDULES = 8;

export interface AiringScheduleState {
  schedule?: AiringSchedule;
  error?: string;
  loading: boolean;
  retry: () => void;
}

/** Loads one span of the airing schedule; `undefined` loads nothing. */
export function useAiringSchedule(input: AiringScheduleInput | undefined): AiringScheduleState {
  // The request itself as text: stable across renders, and the identity of its answer.
  const key = input ? JSON.stringify(input) : "";
  const [result, setResult] = useState<{ key: string; schedule?: AiringSchedule; error?: string }>(
    () => ({ key, schedule: lastSchedules.get(key) }),
  );
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!key) return;
    let active = true;
    window.anistream
      .getAiringSchedule(JSON.parse(key) as AiringScheduleInput)
      .then((schedule) => {
        if (!active) return;
        lastSchedules.delete(key);
        lastSchedules.set(key, schedule);
        while (lastSchedules.size > MAX_REMEMBERED_SCHEDULES)
          lastSchedules.delete(lastSchedules.keys().next().value!);
        setResult({ key, schedule });
      })
      .catch((reason: unknown) => {
        if (!active) return;
        setResult({
          key,
          schedule: lastSchedules.get(key),
          error: friendlyRemoteError(reason, {
            provider: "AniList",
            operation: "airing times",
            retained: lastSchedules.has(key),
            fallback: "The schedule could not be loaded. Try again.",
          }),
        });
      });
    return () => {
      active = false;
    };
  }, [key, attempt]);

  // Failed (e.g. offline): try again by itself once the connection returns.
  const failedNow = Boolean(key) && result.key === key && Boolean(result.error);
  useEffect(() => {
    if (!failedNow) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // A moment after "online": the connection can be reported before it carries traffic.
    const retry = (): void => {
      clearTimeout(timer);
      timer = setTimeout(() => setAttempt((value) => value + 1), 1_000);
    };
    window.addEventListener("online", retry);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("online", retry);
    };
  }, [failedNow]);

  // A new span or view shows its last remembered answer until the fresh one arrives.
  const schedule = result.key === key ? result.schedule : lastSchedules.get(key);
  const error = key && result.key === key ? result.error : undefined;
  return {
    schedule,
    error,
    loading: Boolean(key) && !schedule && !error,
    retry: () => setAttempt((value) => value + 1),
  };
}
