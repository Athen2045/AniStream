import { PresenceContext } from "framer-motion";
import { useContext, useMemo } from "react";

const register = (): (() => void) => () => undefined;

/**
 * Keeps a page's contents out of its exit animation, so the page alone decides when it has left.
 * Framer waits for every animated descendant to report its exit; a shared-layout element (the page
 * numbers' indicator) that mounts while the page is already leaving never does, and the next page
 * would never open. `initial` still passes through, so the first page skips its entrance.
 */
export function PresenceBoundary({ children }: { children: React.ReactNode }): React.JSX.Element {
  const presence = useContext(PresenceContext);
  const id = presence?.id ?? "";
  const initial = presence?.initial;
  const value = useMemo(() => ({ id, initial, isPresent: true, register }), [id, initial]);
  return <PresenceContext.Provider value={value}>{children}</PresenceContext.Provider>;
}
