/** Set once at startup (main.tsx); the styles read the same attribute. */
export function isMac(): boolean {
  return typeof document !== "undefined" && document.documentElement.dataset.platform === "darwin";
}

/** A shortcut the way each system writes it: "⌘K" on a Mac, "Ctrl+K" (or "Ctrl K") on Windows. */
export function shortcutLabel(key: string, joiner = "+", mac = isMac()): string {
  return mac ? `⌘${key}` : `Ctrl${joiner}${key}`;
}

/** The last `count` parts of a folder path, joined the way that path is written. */
export function folderTail(folder: string, count: number): { tail: string; shortened: boolean } {
  const separator = folder.includes("\\") ? "\\" : "/";
  const parts = folder.split(/[\\/]+/).filter(Boolean);
  return { tail: parts.slice(-count).join(separator), shortened: parts.length > count };
}
