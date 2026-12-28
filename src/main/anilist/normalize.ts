import type {
  AniListAiringTime,
  AniListCatalogMedia,
  AniListCatalogPage,
  AniListEntry,
  AniListEntryStatus,
  AniListGroup,
  AniListListEntrySummary,
  AniListMedia,
  AniListMediaDetail,
  AniListMediaType,
  AniListNamedPerson,
  AniListProfile,
  AniListRelation,
  AniListSearchExtras,
  AniListSearchPerson,
  AnimeSeriesNode,
  LatestAnimeUpdate,
  LatestUpdatesPage,
} from "../../shared/contracts";
import { decodeHtmlEntities } from "../../shared/text";
import { chooseAniListTitle } from "./title-preference";

export function normalizeProfile(value: unknown): AniListProfile {
  const viewer = asRecord(value, "AniList returned an invalid profile.");
  const avatar = asRecord(viewer.avatar, "AniList returned an invalid avatar.");
  const statistics = asRecord(viewer.statistics, "AniList returned invalid statistics.");
  const anime = asRecord(statistics.anime, "AniList returned invalid anime statistics.");
  const manga = asRecord(statistics.manga, "AniList returned invalid manga statistics.");

  return {
    id: requiredNumber(viewer.id, "profile ID"),
    name: requiredString(viewer.name, "profile name"),
    about: optionalString(viewer.about),
    avatarUrl: requiredString(avatar.large, "avatar"),
    bannerUrl: optionalString(viewer.bannerImage),
    siteUrl: requiredString(viewer.siteUrl, "profile URL"),
    animeCount: requiredNumber(anime.count, "anime count"),
    episodesWatched: requiredNumber(anime.episodesWatched, "episodes watched"),
    minutesWatched: requiredNumber(anime.minutesWatched, "minutes watched"),
    mangaCount: requiredNumber(manga.count, "manga count"),
    chaptersRead: requiredNumber(manga.chaptersRead, "chapters read"),
    volumesRead: requiredNumber(manga.volumesRead, "volumes read"),
  };
}

export function normalizeGroups(
  collectionValue: unknown,
  expectedType: AniListMediaType,
): AniListGroup[] {
  const collection = asRecord(collectionValue, "AniList returned an invalid media list.");
  if (!Array.isArray(collection.lists)) throw new Error("AniList returned invalid list groups.");

  return collection.lists.map((listValue): AniListGroup => {
    const list = asRecord(listValue, "AniList returned an invalid list group.");
    if (!Array.isArray(list.entries)) throw new Error("AniList returned invalid list entries.");

    return {
      name: requiredString(list.name, "list name"),
      isCustomList: Boolean(list.isCustomList),
      entries: list.entries.map((entry) => normalizeEntry(entry, expectedType)),
    };
  });
}

export function normalizeEntry(value: unknown, expectedType: AniListMediaType): AniListEntry {
  const entry = asRecord(value, "AniList returned an invalid list entry.");
  const status = requiredString(entry.status, "entry status");

  if (!isEntryStatus(status)) throw new Error(`AniList returned an unknown list status: ${status}`);

  return {
    id: requiredNumber(entry.id, "entry ID"),
    status,
    score: requiredNumber(entry.score, "entry score"),
    progress: requiredNumber(entry.progress, "entry progress"),
    progressVolumes: optionalNumber(entry.progressVolumes),
    repeat: requiredNumber(entry.repeat, "entry repeat"),
    notes: optionalString(entry.notes),
    updatedAt: requiredNumber(entry.updatedAt, "entry update time"),
    media: normalizeMedia(entry.media, expectedType),
  };
}

/** Normalizes a mutation's returned `SaveMediaListEntry` payload (id/status/score/progress only). */
export function normalizeListEntry(value: unknown): AniListListEntrySummary {
  const entry = asRecord(value, "AniList returned an invalid list entry.");
  const status = requiredString(entry.status, "entry status");
  if (!isEntryStatus(status)) throw new Error(`AniList returned an unknown list status: ${status}`);

  return {
    id: requiredNumber(entry.id, "entry ID"),
    status,
    score: requiredNumber(entry.score, "entry score"),
    progress: requiredNumber(entry.progress, "entry progress"),
  };
}

export function normalizeMedia(value: unknown, expectedType: AniListMediaType): AniListMedia {
  const media = asRecord(value, "AniList returned invalid media.");
  const title = asRecord(media.title, "AniList returned an invalid title.");
  const cover = asRecord(media.coverImage, "AniList returned an invalid cover.");
  const mediaType = requiredString(media.type, "media type");
  if (mediaType !== expectedType) throw new Error("AniList returned a mismatched media type.");

  const preferredTitle = chooseAniListTitle(title);
  if (!preferredTitle) throw new Error("AniList returned media without a title.");
  const nextAiring = media.nextAiringEpisode
    ? asRecord(media.nextAiringEpisode, "AniList returned an invalid airing schedule.")
    : undefined;

  const malId = optionalNumber(media.idMal);
  return {
    id: requiredNumber(media.id, "media ID"),
    type: expectedType,
    ...(malId ? { malId } : {}),
    title: preferredTitle,
    coverUrl: requiredString(cover.large, "cover image"),
    coverColor: optionalHexColor(cover.color),
    bannerUrl: optionalString(media.bannerImage),
    format: optionalString(media.format),
    countryOfOrigin: optionalString(media.countryOfOrigin),
    status: optionalString(media.status),
    totalProgress:
      expectedType === "ANIME" ? optionalNumber(media.episodes) : optionalNumber(media.chapters),
    totalVolumes: optionalNumber(media.volumes),
    genres: optionalStringArray(media.genres),
    averageScore: optionalNumber(media.averageScore),
    nextAiringEpisode: nextAiring
      ? {
          episode: requiredNumber(nextAiring.episode, "next episode"),
          airingAt: requiredNumber(nextAiring.airingAt, "airing time"),
        }
      : undefined,
    siteUrl: requiredString(media.siteUrl, "media URL"),
  };
}

export function normalizeCatalogPage(
  value: unknown,
  expectedType: AniListMediaType,
): AniListCatalogPage {
  const page = asRecord(value, "AniList returned an invalid catalog page.");
  const pageInfo = asRecord(page.pageInfo, "AniList returned invalid pagination.");
  if (!Array.isArray(page.media)) throw new Error("AniList returned invalid catalog results.");

  const currentPage = requiredNumber(pageInfo.currentPage, "current page");
  const rawLastPage = optionalNumber(pageInfo.lastPage);

  return {
    pageInfo: {
      currentPage,
      perPage: requiredNumber(pageInfo.perPage, "page size"),
      lastPage: Math.max(currentPage, rawLastPage ?? currentPage),
      hasNextPage: Boolean(pageInfo.hasNextPage),
    },
    items: page.media.map((media) => normalizeCatalogMedia(media, expectedType)),
  };
}

const PEOPLE_LIMIT = 3;

/**
 * The extra parts of a page-1 search response. A character or studio is kept only when every
 * word typed is a whole word of its name (AniList's own match is loose: "Toei" also finds
 * "Toeic"); studios only for anime. Anything malformed is dropped, never thrown.
 */
export function normalizeSearchExtras(
  response: { other?: unknown; characters?: unknown; studios?: unknown },
  query: string,
  type: AniListMediaType,
): AniListSearchExtras {
  const otherType: AniListMediaType = type === "ANIME" ? "MANGA" : "ANIME";
  const otherMedia = isRecordValue(response.other) ? response.other.media : undefined;
  const otherCount = Array.isArray(otherMedia) ? otherMedia.length : 0;
  const words = searchWords(query);
  const matches = (names: string[]): boolean =>
    words.length > 0 &&
    names.some((name) => {
      const nameWords = new Set(searchWords(name));
      return words.every((word) => nameWords.has(word));
    });
  const people: AniListSearchPerson[] = [];
  const characters = isRecordValue(response.characters) ? response.characters.characters : [];
  for (const raw of Array.isArray(characters) ? characters : []) {
    if (!isRecordValue(raw) || typeof raw.id !== "number" || !isRecordValue(raw.name)) continue;
    const full = optionalString(raw.name.full);
    if (!full) continue;
    const alternative = optionalStringArray(raw.name.alternative) ?? [];
    if (!matches([full, ...alternative])) continue;
    const nodes = isRecordValue(raw.media) && Array.isArray(raw.media.nodes) ? raw.media.nodes : [];
    const first = nodes.find(isRecordValue);
    const title = first && isRecordValue(first.title) ? first.title : undefined;
    const knownFor = title
      ? (optionalString(title.english) ?? optionalString(title.romaji))
      : undefined;
    if (!knownFor) continue;
    const image = isRecordValue(raw.image) ? optionalString(raw.image.medium) : undefined;
    people.push({ kind: "character", id: raw.id, name: full, imageUrl: image, knownFor });
  }
  const studios = isRecordValue(response.studios) ? response.studios.studios : [];
  if (type === "ANIME")
    for (const raw of Array.isArray(studios) ? studios : []) {
      if (!isRecordValue(raw) || typeof raw.id !== "number") continue;
      const name = optionalString(raw.name);
      if (!name || raw.isAnimationStudio !== true || !matches([name])) continue;
      people.push({ kind: "studio", id: raw.id, name });
    }
  return { otherType, otherCount, otherLimit: 9, people: people.slice(0, PEOPLE_LIMIT) };
}

function searchWords(value: string): string[] {
  return value
    .toLocaleLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/** A character's or studio's titles of one type (other types and malformed rows dropped). */
export function normalizePersonTitles(
  value: unknown,
  expectedType: AniListMediaType,
): AniListCatalogMedia[] {
  const owner = isRecordValue(value) ? value : undefined;
  const nodes =
    owner && isRecordValue(owner.media) && Array.isArray(owner.media.nodes)
      ? owner.media.nodes
      : [];
  const items: AniListCatalogMedia[] = [];
  for (const node of nodes) {
    if (!isRecordValue(node) || node.type !== expectedType) continue;
    try {
      items.push(normalizeCatalogMedia(node, expectedType));
    } catch {
      // One bad row must not hide the rest.
    }
  }
  return items;
}

export function normalizeCatalogMedia(
  value: unknown,
  expectedType: AniListMediaType,
): AniListCatalogMedia {
  const media = asRecord(value, "AniList returned invalid catalog media.");
  const title = asRecord(media.title, "AniList returned an invalid title.");
  const cover = asRecord(media.coverImage, "AniList returned an invalid cover.");
  const mediaType = requiredString(media.type, "media type");
  if (mediaType !== expectedType) throw new Error("AniList returned a mismatched media type.");
  const preferredTitle = chooseAniListTitle(title);
  if (!preferredTitle) throw new Error("AniList returned media without a title.");

  const nextAiring = media.nextAiringEpisode
    ? asRecord(media.nextAiringEpisode, "AniList returned an invalid airing schedule.")
    : undefined;

  return {
    id: requiredNumber(media.id, "media ID"),
    malId: optionalNumber(media.idMal),
    type: expectedType,
    title: preferredTitle,
    coverUrl: optionalString(cover.extraLarge) ?? requiredString(cover.large, "cover image"),
    coverColor: optionalHexColor(cover.color),
    bannerUrl: optionalString(media.bannerImage),
    description: optionalString(media.description),
    format: optionalString(media.format),
    status: optionalString(media.status),
    totalProgress:
      expectedType === "ANIME" ? optionalNumber(media.episodes) : optionalNumber(media.chapters),
    totalVolumes: optionalNumber(media.volumes),
    siteUrl: requiredString(media.siteUrl, "media URL"),
    genres: Array.isArray(media.genres)
      ? media.genres.filter((genre): genre is string => typeof genre === "string")
      : [],
    averageScore: optionalNumber(media.averageScore),
    popularity: optionalNumber(media.popularity),
    season: optionalString(media.season),
    seasonYear: optionalNumber(media.seasonYear),
    countryOfOrigin: optionalString(media.countryOfOrigin),
    nextAiringEpisode: nextAiring
      ? {
          episode: requiredNumber(nextAiring.episode, "next episode"),
          airingAt: requiredNumber(nextAiring.airingAt, "airing time"),
        }
      : undefined,
  };
}

/**
 * Normalizes the airingSchedules page into "latest aired episodes". Malformed rows are
 * dropped and each anime appears once with its most recently aired episode. Adult titles
 * are intentionally NOT filtered, per explicit user direction (2026-07-29).
 */
export function normalizeAiringUpdates(value: unknown, limit: number): LatestAnimeUpdate[] {
  const page = asRecord(value, "AniList returned an invalid airing page.");
  if (!Array.isArray(page.airingSchedules)) {
    throw new Error("AniList returned invalid airing schedules.");
  }

  const byMediaId = new Map<number, LatestAnimeUpdate>();
  for (const scheduleValue of page.airingSchedules) {
    if (byMediaId.size >= limit) break;
    if (!scheduleValue || typeof scheduleValue !== "object") continue;
    const schedule = scheduleValue as Record<string, unknown>;
    const episode = optionalNumber(schedule.episode);
    const airedAt = optionalNumber(schedule.airingAt);
    if (!episode || !airedAt || !schedule.media) continue;

    let media: AniListCatalogMedia;
    try {
      media = normalizeCatalogMedia(schedule.media, "ANIME");
    } catch {
      continue;
    }
    if (!byMediaId.has(media.id)) {
      byMediaId.set(media.id, { media, episode, airedAt });
    }
  }
  return [...byMediaId.values()];
}

export function normalizeAiringUpdatesPage(
  value: unknown,
  limit: number,
): LatestUpdatesPage<LatestAnimeUpdate> {
  const page = asRecord(value, "AniList returned an invalid airing page.");
  const pageInfo = asRecord(page.pageInfo, "AniList returned invalid airing pagination.");
  return {
    pageInfo: {
      currentPage: requiredNumber(pageInfo.currentPage, "current page"),
      perPage: limit,
      lastPage: requiredNumber(pageInfo.lastPage, "last page"),
      hasNextPage: Boolean(pageInfo.hasNextPage),
    },
    items: normalizeAiringUpdates(page, limit),
  };
}

export function normalizeMediaDetail(
  value: unknown,
  expectedType: AniListMediaType,
): AniListMediaDetail {
  const media = asRecord(value, "AniList returned invalid media details.");
  const base = normalizeCatalogMedia(media, expectedType);
  const title = asRecord(media.title, "AniList returned an invalid title.");
  const studios = media.studios
    ? asRecord(media.studios, "AniList returned invalid studios.")
    : undefined;
  const studioEdges = studios && Array.isArray(studios.edges) ? studios.edges : [];

  const mainStudios: string[] = [];
  const producers: string[] = [];
  for (const edgeValue of studioEdges) {
    const edge = asRecord(edgeValue, "AniList returned an invalid studio.");
    const node = asRecord(edge.node, "AniList returned an invalid studio.");
    const name = requiredString(node.name, "studio name");
    (edge.isMain ? mainStudios : producers).push(name);
  }

  const characters = normalizePeopleConnection(media.characters, "character");
  const staff = normalizePeopleConnection(media.staff, "staff");
  const relationsConnection = media.relations
    ? asRecord(media.relations, "AniList returned invalid relations.")
    : undefined;
  const relationEdges =
    relationsConnection && Array.isArray(relationsConnection.edges)
      ? relationsConnection.edges
      : [];
  const relations = relationEdges.flatMap((edgeValue) => {
    const edge = asRecord(edgeValue, "AniList returned an invalid relation.");
    if (!edge.node) return [];
    return [
      {
        relationType: requiredString(edge.relationType, "relation type"),
        media: normalizeCatalogMedia(edge.node, requiredMediaType(edge.node)),
      },
    ];
  });

  const recommendationConnection = media.recommendations
    ? asRecord(media.recommendations, "AniList returned invalid recommendations.")
    : undefined;
  const recommendationNodes =
    recommendationConnection && Array.isArray(recommendationConnection.nodes)
      ? recommendationConnection.nodes
      : [];
  const recommendations = recommendationNodes.flatMap((recommendationValue) => {
    const recommendation = asRecord(
      recommendationValue,
      "AniList returned an invalid recommendation.",
    );
    if (!recommendation.mediaRecommendation) return [];
    return [
      normalizeCatalogMedia(
        recommendation.mediaRecommendation,
        requiredMediaType(recommendation.mediaRecommendation),
      ),
    ];
  });

  const externalLinks = Array.isArray(media.externalLinks)
    ? media.externalLinks.flatMap((linkValue) => {
        const link = asRecord(linkValue, "AniList returned an invalid external link.");
        const site = optionalString(link.site);
        const url = optionalString(link.url);
        return site && url ? [{ site, url, type: optionalString(link.type) }] : [];
      })
    : [];

  const trailer = media.trailer
    ? asRecord(media.trailer, "AniList returned an invalid trailer.")
    : undefined;
  const trailerId = trailer ? optionalString(trailer.id) : undefined;
  const trailerSite = trailer ? optionalString(trailer.site)?.toLocaleLowerCase() : undefined;

  const listEntry = media.mediaListEntry
    ? asRecord(media.mediaListEntry, "AniList returned an invalid list entry.")
    : undefined;
  const listStatus = listEntry ? requiredString(listEntry.status, "entry status") : undefined;

  return {
    ...base,
    titleRomaji: optionalString(title.romaji),
    titleEnglish: optionalString(title.english),
    titleNative: optionalString(title.native),
    synonyms: Array.isArray(media.synonyms)
      ? media.synonyms.filter((synonym): synonym is string => typeof synonym === "string")
      : [],
    source: optionalString(media.source),
    duration: optionalNumber(media.duration),
    startDate: normalizeFuzzyDate(media.startDate),
    endDate: normalizeFuzzyDate(media.endDate),
    upcomingEpisodes: normalizeUpcomingEpisodes(media.airingSchedule),
    studios: mainStudios.length ? mainStudios : producers,
    producers,
    characters,
    staff,
    relations,
    recommendations,
    externalLinks,
    trailerUrl:
      trailerId && trailerSite === "youtube"
        ? `https://www.youtube.com/watch?v=${encodeURIComponent(trailerId)}`
        : trailerId && trailerSite === "dailymotion"
          ? `https://www.dailymotion.com/video/${encodeURIComponent(trailerId)}`
          : undefined,
    listEntry:
      listEntry && listStatus && isEntryStatus(listStatus)
        ? {
            id: requiredNumber(listEntry.id, "entry ID"),
            status: listStatus,
            score: requiredNumber(listEntry.score, "entry score"),
            progress: requiredNumber(listEntry.progress, "entry progress"),
          }
        : undefined,
  };
}

/** Future airings only, ascending; a malformed row is skipped rather than failing the page. */
function normalizeUpcomingEpisodes(value: unknown): AniListAiringTime[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  const nodes = (value as Record<string, unknown>).nodes;
  if (!Array.isArray(nodes)) return [];
  const byEpisode = new Map<number, AniListAiringTime>();
  for (const node of nodes.slice(0, 25)) {
    if (!node || typeof node !== "object") continue;
    const { episode, airingAt } = node as Record<string, unknown>;
    if (
      typeof episode === "number" &&
      Number.isInteger(episode) &&
      episode > 0 &&
      typeof airingAt === "number" &&
      Number.isInteger(airingAt) &&
      airingAt > 0
    )
      byEpisode.set(episode, { episode, airingAt });
  }
  return [...byEpisode.values()].sort((a, b) => a.episode - b.episode);
}

function normalizePeopleConnection(value: unknown, kind: string): AniListNamedPerson[] {
  if (!value) return [];
  const connection = asRecord(value, `AniList returned invalid ${kind} data.`);
  if (!Array.isArray(connection.edges)) return [];
  return connection.edges.flatMap((edgeValue) => {
    const edge = asRecord(edgeValue, `AniList returned an invalid ${kind}.`);
    if (!edge.node) return [];
    const node = asRecord(edge.node, `AniList returned an invalid ${kind}.`);
    const name = asRecord(node.name, `AniList returned an invalid ${kind} name.`);
    const image = node.image
      ? asRecord(node.image, `AniList returned an invalid ${kind} image.`)
      : undefined;
    return [
      {
        id: requiredNumber(node.id, `${kind} ID`),
        name: requiredString(name.full, `${kind} name`),
        imageUrl: image ? optionalString(image.medium) : undefined,
        role: optionalString(edge.role),
      },
    ];
  });
}

function normalizeFuzzyDate(value: unknown): string | undefined {
  if (!value) return undefined;
  const date = asRecord(value, "AniList returned an invalid date.");
  const year = optionalNumber(date.year);
  if (!year) return undefined;
  const month = optionalNumber(date.month);
  const day = optionalNumber(date.day);
  return [year, month, day]
    .filter((part): part is number => typeof part === "number")
    .map((part, index) => (index === 0 ? String(part) : String(part).padStart(2, "0")))
    .join("-");
}

function requiredMediaType(value: unknown): AniListMediaType {
  const record = asRecord(value, "AniList returned invalid related media.");
  const type = requiredString(record.type, "media type");
  if (type !== "ANIME" && type !== "MANGA")
    throw new Error("AniList returned an unknown media type.");
  return type;
}

export function isEntryStatus(value: string): value is AniListEntryStatus {
  return ["CURRENT", "PLANNING", "COMPLETED", "DROPPED", "PAUSED", "REPEATING"].includes(value);
}

function asRecord(value: unknown, message: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(message);
  return value as Record<string, unknown>;
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== "string" || !value) throw new Error(`AniList returned an invalid ${field}.`);
  return decodeHtmlEntities(value);
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value ? decodeHtmlEntities(value) : undefined;
}

function optionalStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const values = value
    .filter((item): item is string => typeof item === "string" && item.length > 0)
    .map(decodeHtmlEntities);
  return values.length ? values : undefined;
}

function requiredNumber(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`AniList returned an invalid ${field}.`);
  }
  return value;
}

function optionalNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** Only a plain `#rrggbb` color reaches the renderer, where it becomes a CSS custom property. */
function optionalHexColor(value: unknown): string | undefined {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value)
    ? value.toLowerCase()
    : undefined;
}

/** Relations kept in the series graph: the season chain and the films/specials beside it. */
const SERIES_RELATION_TYPES = new Set(["PREQUEL", "SEQUEL", "SIDE_STORY"]);

/**
 * Flattens the two-hop series graph. The root and its direct neighbours carry their relations;
 * the outer ring does not (its own relations were not requested). Malformed or non-anime nodes are
 * dropped rather than failing the whole graph.
 */
export function normalizeSeriesGraph(value: unknown): AnimeSeriesNode[] {
  const nodes = new Map<number, AnimeSeriesNode>();
  const visit = (raw: unknown, depth: number): AnimeSeriesNode | undefined => {
    let media: AniListCatalogMedia;
    try {
      if (!isRecordValue(raw) || raw.type !== "ANIME") return undefined;
      media = normalizeCatalogMedia(raw, "ANIME");
    } catch {
      return undefined;
    }
    const known = nodes.get(media.id);
    const title = isRecordValue(raw.title) ? raw.title : {};
    const node: AnimeSeriesNode = known ?? {
      media,
      titles: [
        ...new Set(
          [
            title.english,
            title.romaji,
            title.native,
            ...(Array.isArray(raw.synonyms) ? raw.synonyms : []),
          ]
            .filter((text): text is string => typeof text === "string" && text.trim().length > 0)
            .slice(0, 20),
        ),
      ],
    };
    nodes.set(media.id, node);
    if (depth < 2 && isRecordValue(raw.relations) && Array.isArray(raw.relations.edges)) {
      node.relations = raw.relations.edges.flatMap((edge: unknown): AniListRelation[] => {
        if (!isRecordValue(edge) || typeof edge.relationType !== "string") return [];
        if (!SERIES_RELATION_TYPES.has(edge.relationType)) return [];
        const child = visit(edge.node, depth + 1);
        return child ? [{ relationType: edge.relationType, media: child.media }] : [];
      });
    }
    return node;
  };
  visit(value, 0);
  return [...nodes.values()];
}

function isRecordValue(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
