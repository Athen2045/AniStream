import type { AniListClient } from "../anilist";
import type { MalClient } from "../mal";
import type { MangaDexClient } from "../mangadex";
import type { MangaTitleModule } from "../manga-title";
import { MangaLatestModule } from "../manga-latest";
import { cancellableRequests } from "../cancellable-requests";
import { registerTrustedIpcHandler } from "../ipc";
import type { MangaPreferenceRepository } from "../manga-preferences";
import type { ReaderSettingsRepository } from "../reader-settings";
import type { MangaMirrorClient } from "../manga-mirror";

export interface MangaDomainDeps {
  mangaDex: MangaDexClient | undefined;
  mangaTitle: MangaTitleModule | undefined;
  /** Configured chapter mirror (manga `chapter-mirror` media), if any. */
  mangaMirror?: MangaMirrorClient;
  aniList: AniListClient | undefined;
  mal: MalClient | undefined;
  preferences?: MangaPreferenceRepository;
  readerSettings?: ReaderSettingsRepository;
}

/**
 * MangaDex latest/availability/reader/page delivery, plus MangaBaka exact-ID
 * enrichment bridged to MangaUpdates series/group metadata.
 */
export function registerMangaDomain(
  trustedRendererOrigin: string,
  { mangaDex, mangaTitle, mangaMirror, aniList, mal, preferences, readerSettings }: MangaDomainDeps,
): void {
  registerTrustedIpcHandler(trustedRendererOrigin, "reader:settings", () => {
    if (!readerSettings) throw new Error("Reader settings are not ready.");
    return readerSettings.getReaderSettings();
  });
  registerTrustedIpcHandler(trustedRendererOrigin, "reader:save-settings", (_event, input) => {
    if (!readerSettings) throw new Error("Reader settings are not ready.");
    return readerSettings.saveReaderSettings(input);
  });
  const mangaLatest = new MangaLatestModule({ mangaDex, aniList, mal });
  registerTrustedIpcHandler(trustedRendererOrigin, "request:cancel", (_event, requestId) =>
    cancellableRequests.cancel(requestId),
  );
  registerTrustedIpcHandler(trustedRendererOrigin, "mangadex:latest", async (_event, page) => {
    return mangaLatest.load(page);
  });
  registerTrustedIpcHandler(
    trustedRendererOrigin,
    "mangadex:availability",
    async (_event, media) => {
      if (!mangaDex) throw new Error("MangaDex is not ready.");
      return mangaDex.getAvailability(
        media.map((item) => ({
          ...item,
          translatedLanguage:
            item.translatedLanguage ??
            preferences?.getMangaReaderPreferences(item.aniListId)?.translatedLanguage,
        })),
      );
    },
  );
  registerTrustedIpcHandler(
    trustedRendererOrigin,
    "manga:save-reader-preferences",
    (_event, input) => {
      if (!preferences) throw new Error("Manga reader preferences are not ready.");
      return preferences.saveMangaReaderPreferences(input);
    },
  );
  registerTrustedIpcHandler(
    trustedRendererOrigin,
    "manga:title-snapshot",
    async (_event, input, requestId) => {
      if (!mangaTitle) throw new Error("Manga title data is not ready.");
      return cancellableRequests.run(requestId, (signal) => mangaTitle.load(input, signal));
    },
  );
  registerTrustedIpcHandler(trustedRendererOrigin, "mangadex:page", async (_event, input) => {
    if (!mangaDex) throw new Error("MangaDex is not ready.");
    return mangaDex.getPage(input);
  });
  registerTrustedIpcHandler(
    trustedRendererOrigin,
    "mangadex:chapter-readable",
    async (_event, input) => {
      if (!mangaDex) throw new Error("MangaDex is not ready.");
      return mangaDex.isChapterReadable(input.chapterId);
    },
  );
  registerTrustedIpcHandler(trustedRendererOrigin, "manga:mirror-chapter", (_event, input) => {
    if (!mangaMirror) throw new Error("No chapter mirror is configured.");
    return mangaMirror.getChapterInfo(input.chapterId);
  });
  registerTrustedIpcHandler(trustedRendererOrigin, "manga:mirror-page", (_event, input) => {
    if (!mangaMirror) throw new Error("No chapter mirror is configured.");
    return mangaMirror.getPage(input);
  });
}
