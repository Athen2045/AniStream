import { Search, Star } from "lucide-react";
import { useMemo, useState } from "react";
import type {
  MoreCatalogItem,
  SimklLibraryItem,
  SimklProfile,
  SimklStatus,
} from "../../shared/contracts";
import { CoverImage } from "./CoverImage";
import { Select } from "./Select";
import { SourceLogo } from "./SourceLogo";
import { ProfileHeader, type ProfileStat } from "./ProfileHeader";
import { ProfileLookDialog } from "./ProfileLookDialog";
import type { ProfileSyncSource } from "./ProfileSyncChip";
import { counted, summarizeScores, summarizeSync, watchTime } from "./profile-stats";

export type SimklTab = "MOVIE" | "TV";
type SimklStatusKey = SimklLibraryItem["status"];

const STATUS_LABELS: Record<SimklStatusKey, string> = {
  watching: "Watching",
  planning: "Plan to Watch",
  completed: "Completed",
  paused: "On Hold",
  dropped: "Dropped",
};
// Same order as the AniList library shelves; the first non-empty one opens.
const STATUS_ORDER: SimklStatusKey[] = ["watching", "completed", "paused", "dropped", "planning"];

/** A Simkl title as a More catalog item, so it opens the usual More title page. */
export function simklItemToMore(item: SimklLibraryItem): MoreCatalogItem | undefined {
  if (item.tmdbId === undefined) return undefined;
  return {
    id: item.tmdbId,
    type: item.type,
    title: item.title,
    posterUrl: item.posterUrl,
    year: item.year,
    genres: [],
    siteUrl: `https://www.themoviedb.org/${item.type === "MOVIE" ? "movie" : "tv"}/${item.tmdbId}`,
  };
}

/** The Simkl-only profile (no AniList account): Movies and TV shows. */
export function SimklProfileView({
  profile,
  status,
  statsLoading = false,
  syncSources = [],
  onOpenMore,
}: {
  profile: SimklProfile | undefined;
  status: SimklStatus;
  /** Watch time is still being read from Simkl. */
  statsLoading?: boolean;
  syncSources?: readonly ProfileSyncSource[];
  onOpenMore: (item: MoreCatalogItem) => void;
}): React.JSX.Element {
  const [tab, setTab] = useState<SimklTab>("MOVIE");
  const [editing, setEditing] = useState(false);
  const auth = status.auth.status === "connected" ? status.auth : undefined;
  const picture = profile?.avatarUrl ?? auth?.avatarUrl;
  const items = useMemo(() => profile?.items ?? [], [profile]);
  const scores = useMemo(
    () => summarizeScores(items.flatMap((item) => (item.rating ? [item.rating] : []))),
    [items],
  );

  return (
    <div className="profile-page profile-page--simkl">
      <ProfileHeader
        name={profile?.name ?? auth?.userName ?? "Simkl"}
        about={profile?.joinedAt ? `On Simkl since ${monthYear(profile.joinedAt)}` : undefined}
        pictureUrl={picture}
        pictureAlt={`${auth?.userName ?? "Simkl"} picture`}
        sync={summarizeSync({ simkl: status.library ?? null })}
        syncSources={syncSources}
        links={[{ label: "Simkl", href: "https://simkl.com/" }]}
        stats={simklStats(profile, statsLoading, status.library)}
        scores={scores}
        onEditLook={() => setEditing(true)}
      />

      <nav className="title-tabs profile-tabs" aria-label="Profile sections">
        <span className="title-tabs-cover" aria-hidden="true" />
        {(
          [
            ["MOVIE", "Movies"],
            ["TV", "TV shows"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={tab === key ? "is-active" : undefined}
            aria-current={tab === key ? "page" : undefined}
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </nav>

      {!profile ? (
        <LibraryPlaceholder />
      ) : (
        <SimklLibraryPanel key={tab} items={items} type={tab} onOpenMore={onOpenMore} />
      )}
      <ProfileCredits anilist={false} />
      {editing ? (
        <ProfileLookDialog
          simklPicture={picture}
          simklName={auth?.userName}
          onClose={() => setEditing(false)}
        />
      ) : null}
    </div>
  );
}

/** Poster shapes until the saved Simkl copy is read. */
function LibraryPlaceholder(): React.JSX.Element {
  return (
    <section className="library-shell" aria-busy="true" aria-label="Loading your Simkl library">
      <div className="media-grid library-grid">
        {Array.from({ length: 14 }, (_, index) => (
          <span key={index} className="sk-block profile-poster-placeholder" />
        ))}
      </div>
    </section>
  );
}

/** Data credits under the profile (Simkl asks apps to name it where its data appears). */
export function ProfileCredits({ anilist }: { anilist: boolean }): React.JSX.Element {
  return (
    <p className="profile-credits">
      Data from
      {anilist ? (
        <a href="https://anilist.co/" target="_blank" rel="noreferrer">
          <SourceLogo source="anilist" />
          AniList
        </a>
      ) : null}
      <a href="https://simkl.com/" target="_blank" rel="noreferrer">
        <SourceLogo source="simkl" />
        Simkl
      </a>
      <span>· your library is kept on this device</span>
    </p>
  );
}

/** Movie and TV time from Simkl, or the counts of titles while Simkl has no times to give. */
export function simklStats(
  profile: SimklProfile | undefined,
  statsLoading: boolean,
  library?: SimklStatus["library"],
): ProfileStat[] {
  const items = profile?.items ?? [];
  const movies = items.filter((item) => item.type === "MOVIE");
  const shows = items.filter((item) => item.type === "TV");
  const movieCount = counted(profile ? movies.length : (library?.movies ?? 0), "movie");
  const showCount = counted(profile ? shows.length : (library?.shows ?? 0), "show");
  const episodes = counted(
    shows.reduce((sum, item) => sum + item.watchedEpisodes, 0),
    "ep",
  );
  const time = profile?.stats;
  if (time) {
    // Films in hours, also past a day: "17 days of film" says less.
    const hours = Math.round(time.movieMinutes / 60);
    const tv = watchTime(time.tvMinutes);
    return [
      {
        key: "movies",
        value: hours.toLocaleString(),
        unit: `${hours === 1 ? "hour" : "hours"} of film`,
        detail: movieCount,
      },
      {
        key: "tv",
        value: tv.value,
        unit: `${tv.unit} of TV`,
        detail: `${showCount} · ${episodes}`,
      },
    ];
  }
  const loading = statsLoading || !profile;
  if (loading)
    return [
      { key: "movies", value: "", unit: "", detail: movieCount, loading },
      { key: "tv", value: "", unit: "", detail: showCount, loading },
    ];
  const done = movies.filter((item) => item.status === "completed").length;
  return [
    {
      key: "movies",
      value: movies.length.toLocaleString(),
      unit: movies.length === 1 ? "movie" : "movies",
      detail: `${done.toLocaleString()} completed`,
    },
    {
      key: "tv",
      value: shows.length.toLocaleString(),
      unit: shows.length === 1 ? "show" : "shows",
      detail: episodes,
    },
  ];
}

/** Movies or TV shows from the imported Simkl library, by Simkl status. */
export function SimklLibraryPanel({
  items,
  type,
  onOpenMore,
}: {
  items: readonly SimklLibraryItem[];
  type: SimklTab;
  onOpenMore: (item: MoreCatalogItem) => void;
}): React.JSX.Element {
  const ofType = useMemo(() => items.filter((item) => item.type === type), [items, type]);
  const shelves = STATUS_ORDER.map((status) => ({
    status,
    items: ofType.filter((item) => item.status === status),
  })).filter((shelf) => shelf.items.length);
  const [chosen, setChosen] = useState<SimklStatusKey>();
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<"UPDATED" | "TITLE" | "RATING" | "YEAR">("UPDATED");
  const active = shelves.find((shelf) => shelf.status === chosen) ?? shelves[0];
  const noun = type === "MOVIE" ? "movies" : "shows";
  const visible = (() => {
    const needle = query.trim().toLowerCase();
    const list = (active?.items ?? []).filter(
      (item) => !needle || item.title.toLowerCase().includes(needle),
    );
    const by = {
      UPDATED: (a: SimklLibraryItem, b: SimklLibraryItem) =>
        Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
      TITLE: (a: SimklLibraryItem, b: SimklLibraryItem) => a.title.localeCompare(b.title),
      RATING: (a: SimklLibraryItem, b: SimklLibraryItem) => (b.rating ?? 0) - (a.rating ?? 0),
      YEAR: (a: SimklLibraryItem, b: SimklLibraryItem) => (b.year ?? 0) - (a.year ?? 0),
    }[sort];
    return [...list].sort(by);
  })();

  return (
    <section className="library-shell">
      <div className="library-bar">
        <div className="library-chips" role="tablist" aria-label={`${noun} lists`}>
          {shelves.map((shelf) => (
            <button
              key={shelf.status}
              type="button"
              role="tab"
              aria-selected={shelf === active}
              className={shelf === active ? "is-active" : undefined}
              onClick={() => setChosen(shelf.status)}
            >
              {STATUS_LABELS[shelf.status]}
              <em>{shelf.items.length}</em>
            </button>
          ))}
        </div>
        <div className="library-toolbar">
          <label className="library-search">
            <span className="sr-only">Filter this list</span>
            <Search size={16} aria-hidden="true" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Filter by title"
            />
          </label>
          <Select
            className="library-sort"
            value={sort}
            onChange={setSort}
            ariaLabel={`Sort ${noun}`}
            options={[
              { value: "UPDATED", label: "Recently watched" },
              { value: "TITLE", label: "Title A-Z" },
              { value: "RATING", label: "Your rating" },
              { value: "YEAR", label: "Newest first" },
            ]}
          />
        </div>
      </div>
      <div className="library-results">
        <h2 className="sr-only">{active ? STATUS_LABELS[active.status] : "Nothing yet"}</h2>
        <p className="sr-only" aria-live="polite">
          {counted(visible.length, type === "MOVIE" ? "movie" : "show")}
        </p>
        <div className="media-grid library-grid">
          {visible.map((item) => (
            <SimklCard key={item.simklId} item={item} onOpenMore={onOpenMore} />
          ))}
        </div>
        {!visible.length ? (
          <div className="empty-state">
            <h3>Nothing here yet</h3>
            <p>
              {query
                ? "Try another filter."
                : `${type === "MOVIE" ? "Movies" : "Shows"} you track on Simkl appear here after a sync.`}
            </p>
          </div>
        ) : null}
      </div>
    </section>
  );
}

function SimklCard({
  item,
  onOpenMore,
}: {
  item: SimklLibraryItem;
  onOpenMore: (item: MoreCatalogItem) => void;
}): React.JSX.Element {
  const more = simklItemToMore(item);
  const progress =
    item.type === "TV" && item.totalEpisodes
      ? Math.min(100, Math.round((item.watchedEpisodes / item.totalEpisodes) * 100))
      : undefined;
  const meta = [
    item.year,
    item.type === "TV"
      ? item.totalEpisodes
        ? `${item.watchedEpisodes}/${item.totalEpisodes} ep`
        : item.watchedEpisodes
          ? `${item.watchedEpisodes} ep`
          : undefined
      : "Movie",
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <button
      type="button"
      className="simkl-card"
      disabled={!more}
      title={more ? item.title : `${item.title} (Simkl has no TMDB match yet)`}
      onClick={() => more && onOpenMore(more)}
    >
      <span className="simkl-card-art">
        <CoverImage src={item.posterUrl} title={item.title} />
        {item.rating ? (
          <span className="simkl-card-rating" aria-label={`Your rating ${item.rating}`}>
            <Star size={11} fill="currentColor" aria-hidden="true" />
            {item.rating}
          </span>
        ) : null}
      </span>
      {progress !== undefined ? (
        <span className="simkl-card-progress" aria-hidden="true">
          <span style={{ width: `${progress}%` }} />
        </span>
      ) : null}
      <strong>{item.title}</strong>
      <small>{meta}</small>
    </button>
  );
}

function monthYear(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: "short", year: "numeric" });
}
