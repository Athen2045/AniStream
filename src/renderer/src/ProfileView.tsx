import { LayoutGrid, List, Search } from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import { useMemo, useState } from "react";
import type {
  AniListDashboard,
  AniListEntry,
  AniListMedia,
  AniListMediaType,
  MoreCatalogItem,
  SimklProfile,
  SimklStatus,
} from "../../shared/contracts";
import { cachedArtworkUrl } from "../../shared/artwork";
import { motionTransition } from "./motion";
import { plainBio } from "./profile-bio";
import { LibraryCard, LibraryRow } from "./LibraryCard";
import { useAppReducedMotion } from "./useAppReducedMotion";
import { Select } from "./Select";
import { formatMediaLabel } from "./format-label";
import { usePersonalLibrary } from "./PersonalLibraryProvider";
import {
  readLibraryView,
  shelfFormats,
  writeLibraryView,
  type LibraryShelf,
  type LibrarySort,
  type LibraryView,
} from "./profile-library";
import { ProfileHeader, type ProfileStat } from "./ProfileHeader";
import { ProfileLookDialog } from "./ProfileLookDialog";
import { choosePicture, useProfileLook } from "./profile-look";
import type { ProfileSyncSource } from "./ProfileSyncChip";
import { counted, libraryScores, summarizeScores, summarizeSync, watchTime } from "./profile-stats";
import { ProfileCredits, SimklLibraryPanel, simklStats } from "./SimklProfile";

type ProfileSection = "LIBRARY" | "MOVIE" | "TV";

export function ProfileView({
  dashboard,
  mediaType,
  shelves,
  activeShelfKey,
  formatFilter,
  visibleEntries,
  listQuery,
  librarySort,
  error,
  onSwitchType,
  onSelectShelf,
  onFormatFilter,
  onListQuery,
  onLibrarySort,
  onEdit,
  onOpenMedia,
  simkl,
  simklStatus,
  simklStatsLoading = false,
  syncSources = [],
  onOpenMore,
}: {
  dashboard: AniListDashboard;
  mediaType: AniListMediaType;
  shelves: LibraryShelf[];
  activeShelfKey: string;
  formatFilter: string;
  visibleEntries: AniListEntry[];
  listQuery: string;
  librarySort: LibrarySort;
  error?: string;
  onSwitchType: (type: AniListMediaType) => void;
  onSelectShelf: (key: string) => void;
  onFormatFilter: (format: string) => void;
  onListQuery: (value: string) => void;
  onLibrarySort: (value: LibrarySort) => void;
  onEdit: (entry: AniListEntry) => void;
  onOpenMedia: (media: AniListMedia, action: "details" | "play" | "read") => void;
  /** Present while Simkl is connected too: the combined profile (user decision 2026-10-06). */
  simkl?: SimklProfile;
  simklStatus?: SimklStatus;
  simklStatsLoading?: boolean;
  /** Accounts still updating since Profile opened (status chip). */
  syncSources?: readonly ProfileSyncSource[];
  onOpenMore: (item: MoreCatalogItem) => void;
}): React.JSX.Element {
  const reducedMotion = useAppReducedMotion();
  const transition = motionTransition(reducedMotion, "emphasis");
  const [views, setViews] = useState<Record<AniListMediaType, LibraryView>>(() => ({
    ANIME: readLibraryView("ANIME"),
    MANGA: readLibraryView("MANGA"),
  }));
  const view = views[mediaType];
  const activeShelf = shelves.find((shelf) => shelf.key === activeShelfKey);
  const formats = shelfFormats(activeShelf);
  const noun = mediaType === "ANIME" ? "anime" : "manga";
  const both = Boolean(simklStatus?.auth.status === "connected");
  const [chosenSection, setSection] = useState<ProfileSection>("LIBRARY");
  // AniList-only keeps today's profile: the library is the whole page.
  const section: ProfileSection = both ? chosenSection : "LIBRARY";
  const [editing, setEditing] = useState(false);
  const look = useProfileLook();
  const simklPicture =
    simkl?.avatarUrl ??
    (simklStatus?.auth.status === "connected" ? simklStatus.auth.avatarUrl : undefined);
  const picture = choosePicture(look.picture, dashboard.profile.avatarUrl, simklPicture);

  const { state } = usePersonalLibrary();
  const sync = summarizeSync({
    anilist: {
      syncing: state.syncing,
      pending: state.pending,
      fetchedAt: dashboard.fetchedAt,
    },
    simkl: both ? (simklStatus?.library ?? null) : undefined,
  });
  const stats = useMemo(
    () =>
      profileStats(
        dashboard,
        both ? simklStats(simkl, simklStatsLoading, simklStatus?.library) : [],
      ),
    [both, dashboard, simkl, simklStatsLoading, simklStatus?.library],
  );
  // AniList scores and Simkl ratings together (both on a 10-point scale here).
  const scores = useMemo(
    () =>
      summarizeScores([
        ...libraryScores([...dashboard.animeLists, ...dashboard.mangaLists]),
        ...(both ? (simkl?.items ?? []) : []).flatMap((item) => (item.rating ? [item.rating] : [])),
      ]),
    [both, dashboard, simkl],
  );

  const changeView = (next: LibraryView): void => {
    writeLibraryView(mediaType, next);
    setViews((current) => ({ ...current, [mediaType]: next }));
  };

  return (
    <div className="profile-page">
      <ProfileHeader
        name={dashboard.profile.name}
        about={dashboard.profile.about ? plainBio(dashboard.profile.about) : undefined}
        pictureUrl={cachedArtworkUrl(picture.url ?? dashboard.profile.avatarUrl)}
        pictureAlt={`${dashboard.profile.name}'s avatar`}
        banner={dashboard.profile.bannerUrl}
        sync={sync}
        syncSources={syncSources}
        links={[
          { label: "AniList", href: dashboard.profile.siteUrl },
          ...(both ? [{ label: "Simkl", href: "https://simkl.com/" }] : []),
        ]}
        stats={stats}
        scores={scores}
        onEditLook={() => setEditing(true)}
      />

      <nav className="title-tabs profile-tabs" aria-label="Profile sections">
        <span className="title-tabs-cover" aria-hidden="true" />
        {(
          [
            ["ANIME", both ? "Anime" : "Anime library"],
            ["MANGA", both ? "Manga" : "Manga library"],
          ] as Array<[AniListMediaType, string]>
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={section === "LIBRARY" && mediaType === key ? "is-active" : undefined}
            aria-current={section === "LIBRARY" && mediaType === key ? "page" : undefined}
            onClick={() => {
              setSection("LIBRARY");
              if (key !== mediaType) onSwitchType(key);
            }}
          >
            {label}
          </button>
        ))}
        {both
          ? (
              [
                ["MOVIE", "Movies"],
                ["TV", "TV shows"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={section === key ? "is-active" : undefined}
                aria-current={section === key ? "page" : undefined}
                onClick={() => setSection(key)}
              >
                {label}
              </button>
            ))
          : null}
      </nav>

      {section === "MOVIE" || section === "TV" ? (
        <SimklLibraryPanel
          key={section}
          items={simkl?.items ?? []}
          type={section}
          onOpenMore={onOpenMore}
        />
      ) : null}
      {both && section !== "LIBRARY" ? <ProfileCredits anilist /> : null}
      {editing ? (
        <ProfileLookDialog
          anilistPicture={dashboard.profile.avatarUrl}
          anilistName={dashboard.profile.name}
          simklPicture={simklPicture}
          simklName={simkl?.name}
          banner={dashboard.profile.bannerUrl}
          onClose={() => setEditing(false)}
        />
      ) : null}

      {section === "LIBRARY" ? (
        <section className="library-shell">
          <div className="library-bar">
            <div className="library-chips" role="tablist" aria-label={`${noun} lists`}>
              {shelves.map((shelf) => (
                <button
                  key={shelf.key}
                  type="button"
                  role="tab"
                  aria-selected={shelf.key === activeShelfKey}
                  aria-controls="profile-library-results"
                  className={shelf.key === activeShelfKey ? "is-active" : undefined}
                  onClick={() => onSelectShelf(shelf.key)}
                >
                  {shelf.label}
                  <em>{shelf.entries.length}</em>
                </button>
              ))}
            </div>

            <div className="library-toolbar">
              <label className="library-search">
                <span className="sr-only">Filter this list</span>
                <Search size={16} aria-hidden="true" />
                <input
                  value={listQuery}
                  onChange={(event) => onListQuery(event.target.value)}
                  placeholder="Filter by title"
                />
              </label>
              {formats.length > 1 ? (
                <Select
                  className="library-format"
                  value={formatFilter}
                  onChange={onFormatFilter}
                  ariaLabel="Format"
                  options={[
                    { value: "", label: "All formats" },
                    ...formats.map((format) => ({
                      value: format,
                      label: formatMediaLabel(format),
                    })),
                  ]}
                />
              ) : null}
              <Select<LibrarySort>
                className="library-sort"
                value={librarySort}
                onChange={onLibrarySort}
                ariaLabel={`Sort ${noun} list`}
                options={[
                  { value: "UPDATED_DESC", label: "Recently updated" },
                  { value: "TITLE_ASC", label: "Title A-Z" },
                  { value: "SCORE_DESC", label: "Highest score" },
                  { value: "PROGRESS_DESC", label: "Most progress" },
                ]}
              />
              <div className="library-view-toggle" role="group" aria-label="Library view">
                <button
                  type="button"
                  aria-pressed={view === "grid"}
                  aria-label="Grid view"
                  title="Grid view"
                  onClick={() => changeView("grid")}
                >
                  <LayoutGrid size={16} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-pressed={view === "list"}
                  aria-label="List view"
                  title="List view"
                  onClick={() => changeView("list")}
                >
                  <List size={16} aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>

          {error ? <p className="error-banner">{error}</p> : null}
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              className="library-results"
              key={`${mediaType}-${activeShelfKey}-${view}`}
              id="profile-library-results"
              role="tabpanel"
              initial={reducedMotion ? false : { opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reducedMotion ? undefined : { opacity: 0, y: -6 }}
              transition={transition}
            >
              <h2 className="sr-only">{activeShelf?.label ?? "No list"}</h2>
              <p className="sr-only" aria-live="polite">
                {counted(visibleEntries.length, "title")}
              </p>
              {view === "list" ? (
                <div className="library-table" role="table" aria-label={`${noun} list`}>
                  <div className="library-row library-row--head" role="row">
                    <span role="columnheader" />
                    <span role="columnheader">Title</span>
                    <span role="columnheader">Progress</span>
                    <span role="columnheader">Score</span>
                    <span role="columnheader">Status</span>
                    <span role="columnheader">Updated</span>
                    <span role="columnheader">
                      <span className="sr-only">Edit</span>
                    </span>
                  </div>
                  {visibleEntries.map((entry) => (
                    <LibraryRow
                      key={entry.id}
                      entry={entry}
                      onEdit={onEdit}
                      onOpenMedia={onOpenMedia}
                    />
                  ))}
                </div>
              ) : (
                <div className="media-grid library-grid">
                  {visibleEntries.map((entry) => (
                    <LibraryCard
                      entry={entry}
                      key={entry.id}
                      onEdit={onEdit}
                      onOpenMedia={onOpenMedia}
                    />
                  ))}
                </div>
              )}
              {!visibleEntries.length ? (
                <div className="empty-state">
                  <h3>Nothing here yet</h3>
                  <p>
                    {listQuery || formatFilter ? "Try another filter." : "This list has no titles."}
                  </p>
                </div>
              ) : null}
            </motion.div>
          </AnimatePresence>
        </section>
      ) : null}
    </div>
  );
}

/** Time spent first, then the counts behind it. */
function profileStats({ profile }: AniListDashboard, simkl: readonly ProfileStat[]): ProfileStat[] {
  const anime = watchTime(profile.minutesWatched);
  const stats: ProfileStat[] = [
    {
      key: "anime",
      value: anime.value,
      unit: `${anime.unit} of anime`,
      detail: `${counted(profile.animeCount, "title")} · ${counted(profile.episodesWatched, "ep")}`,
    },
    {
      key: "manga",
      value: profile.chaptersRead.toLocaleString(),
      unit: profile.chaptersRead === 1 ? "chapter" : "chapters",
      detail: `${profile.mangaCount.toLocaleString()} manga · ${counted(profile.volumesRead, "volume")}`,
    },
  ];
  return [...stats, ...simkl];
}
