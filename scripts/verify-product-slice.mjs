import { readFile } from "node:fs/promises";

const [
  main,
  aniListClient,
  aniListQueries,
  mangaDex,
  preload,
  contracts,
  renderer,
  catalog,
  catalogStyles,
  redesignStyles,
  mangaKind,
  animeSource,
  animeWatch,
  animeEmbedPlayer,
  animePlaybackSession,
  mediaDetail,
  mangaReader,
  database,
  trackerDomain,
  ipcValidation,
  catalogData,
  localActivity,
  activityRepository,
  ipc,
] = await Promise.all([
  readFile("src/main/index.ts", "utf8"),
  readFile("src/main/anilist/client.ts", "utf8"),
  readFile("src/main/anilist/queries.ts", "utf8"),
  readFile("src/main/mangadex.ts", "utf8"),
  readFile("src/preload/index.ts", "utf8"),
  readFile("src/shared/contracts.ts", "utf8"),
  readFile("src/renderer/src/App.tsx", "utf8"),
  readFile("src/renderer/src/CatalogView.tsx", "utf8"),
  readFile("src/renderer/src/styles.css", "utf8"),
  readFile("src/renderer/src/styles/redesign.css", "utf8"),
  readFile("src/main/manga-kind.ts", "utf8"),
  readFile("src/main/anime-source.ts", "utf8"),
  readFile("src/renderer/src/AnimeWatchExperience.tsx", "utf8"),
  readFile("src/renderer/src/AnimeEmbedPlayer.tsx", "utf8"),
  readFile("src/renderer/src/anime-playback-session.ts", "utf8"),
  readFile("src/renderer/src/MediaDetailModal.tsx", "utf8"),
  readFile("src/renderer/src/MangaReaderFullscreen.tsx", "utf8"),
  readFile("src/main/database.ts", "utf8"),
  readFile("src/main/domains/tracker.ts", "utf8"),
  readFile("src/main/ipc-validation.ts", "utf8"),
  readFile("src/renderer/src/catalog-queries.ts", "utf8"),
  readFile("src/renderer/src/local-activity.ts", "utf8"),
  readFile("src/main/activity/repository.ts", "utf8"),
  readFile("src/main/ipc.ts", "utf8"),
]);
const aniList = aniListClient + aniListQueries;
const catalogSurface = catalog + catalogData;

for (const [name, source, fragments] of [
  ["main process", main, ["const restorePromise = aniList.restore()"]],
  ["trusted IPC registration", ipc, ["registerTrustedIpcHandler"]],
  [
    "tracker IPC domain",
    trackerDomain,
    ["registerTrustedIpcHandler", '"anilist:browse"', '"anilist:media-detail"'],
  ],
  ["IPC argument validation", ipcValidation, ['"anilist:browse"', '"anilist:media-detail"']],
  [
    "AniList client",
    aniList,
    ["BROWSE_MEDIA_QUERY", "MEDIA_DETAIL_QUERY", "profile: this.profile"],
  ],
  [
    "preload bridge",
    preload,
    ['invoke("anilist:browse"', 'invoke("anilist:media-detail"', 'invoke("mangadex:availability"'],
  ],
  [
    "shared contracts",
    contracts,
    ["AniListCatalogPage", "AniListMediaDetail", "BrowseAniListInput"],
  ],
  ["renderer", renderer, ["CatalogView", "SectionSearch", "MediaDetailModal"]],
  [
    "MangaDex adapter",
    mangaDex,
    ["findExactAniListMapping", "findLatestNumericChapter", "translatedLanguage[]"],
  ],
  [
    "catalog surfaces",
    catalogSurface,
    [
      "ContentCarousel",
      "Trending {mediaName}",
      "Latest Anime Updates",
      "Latest Manga Updates",
      "latest-updates-grid",
      "getLatestMangaUpdates",
    ],
  ],
  ["latest grid styles", catalogStyles, ["latest-updates-grid", "latest-update-card"]],
  [
    "manga publication classifier",
    mangaKind,
    ["mangaKindFromOriginalLanguage", "mangaKindFromCountry", "mangaKindFromMalMediaType"],
  ],
  [
    "anime source adapter",
    animeSource,
    ["AnimeSourceConfig", "fillUrlTemplate", "getEpisodeCatalog", "getPlayback"],
  ],
  [
    "anime player",
    animeWatch + animeEmbedPlayer + animePlaybackSession,
    [
      "AnimeEmbedPlayer",
      "useMediaFullscreen",
      "allowFullScreen",
      "parseAnimePlayerMessage",
      "AnimatePresence",
      "watch-view-transition",
    ],
  ],
  [
    "media detail",
    mediaDetail,
    ["MangaChapterBrowser", "MangaReaderFullscreen", "autoPlayRequest", "createMediaDetailSession"],
  ],
  [
    "manga reader",
    mangaReader,
    [
      "useScroll",
      "scrollYProgress",
      "saveMangaActivity",
      '"fullscreenchange"',
      "Previous chapter",
      "Next chapter",
    ],
  ],
  [
    "manga resume database",
    database,
    // Writes are checked under the atomic progress repository below.
    ["manga_reading_resume", "getMangaReadingResume"],
  ],
  ["local activity bridge", localActivity, ["recordActivity", "checkpoint: input"]],
  [
    "atomic progress repository",
    activityRepository,
    ["db.transaction", "manga_reading_resume", "local_activity_v1"],
  ],
]) {
  for (const fragment of fragments) {
    if (!source.includes(fragment)) throw new Error(`${name} is missing ${fragment}`);
  }
}

// Other sheets have seven-column grids too, so match the Latest Updates rule itself.
if (!/\.latest-updates-grid\s*\{[^}]*grid-template-columns:\s*repeat\(7,/.test(redesignStyles)) {
  throw new Error("The Latest Updates grid must stay seven columns wide.");
}

if (main.includes("await aniList.restore()")) {
  throw new Error("AniList session restoration must not block the first renderer paint.");
}

if (
  main.indexOf("const restorePromise = aniList.restore()") >
  main.indexOf("createWindow(rendererUrl)")
) {
  throw new Error("AniList session restoration must begin before the renderer is created.");
}

if (animeWatch.includes("sandbox=")) {
  throw new Error("The approved anime player iframe must not regain an HTML sandbox attribute.");
}

if (mediaDetail.includes("Keep your progress current")) {
  throw new Error("The removed AniList sync card must not return to the title detail.");
}

console.log(
  "Verified durable session, catalog/detail IPC, static Latest grids, MangaDex classification/reader resume, Framer Motion transitions, and anime playback.",
);
