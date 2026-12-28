import { Check, ChevronLeft, ChevronRight, RefreshCw, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { AniListCatalogMedia } from "../../shared/contracts";
import type { PersonalRelease } from "../../shared/personal-library";
import { formatClockTime, formatCountdown } from "./airing";
import { ContentCarousel } from "./ContentCarousel";
import { CoverImage } from "./CoverImage";
import { usePersonalLibrary } from "./PersonalLibraryProvider";
import {
  emptyWeekNote,
  groupScheduleEntries,
  previewGroups,
  scheduleDays,
  scheduleListIds,
  scheduleMonth,
  scheduleWeek,
  weekLabel,
  weekOffsetOf,
  type ScheduleDay,
  type ScheduleGroup,
} from "./schedule-week";
import { useAiringSchedule } from "./useAiringSchedule";
import type { ViewerAccess } from "./viewer-access";

/** Week and Month follow the user's list; "all" is a week of everything on AniList. */
type ScheduleView = "week" | "month" | "all";

const VIEW_KEY = "anistream.schedule.view";
/** Titles shown in a month cell before "+N more" (which opens that week). */
const MONTH_CELL_LIMIT = 3;
/** Titles shown in a day column before "+N more" (which opens the whole day below the board). */
const DAY_LIMIT = 3;
/** Popular shows filling an empty week are only a suggestion, so they take less room. */
const POPULAR_DAY_LIMIT = 2;

function rememberedView(): ScheduleView {
  try {
    const saved = window.localStorage.getItem(VIEW_KEY);
    return saved === "month" || saved === "all" ? saved : "week";
  } catch {
    return "week";
  }
}

export function ScheduleView({
  access,
  onOpenMedia,
  onContinue,
}: {
  access: ViewerAccess;
  onOpenMedia: (media: AniListCatalogMedia) => void;
  onContinue: (media: AniListCatalogMedia) => void;
}): React.JSX.Element {
  const member = access.kind === "member";
  const { state: personal } = usePersonalLibrary();
  const [viewChoice, setViewChoice] = useState<ScheduleView>(rememberedView);
  const [weekOffset, setWeekOffset] = useState(0);
  const [monthOffset, setMonthOffset] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  // Continue Watching titles (local and AniList) lead the personal schedule; AniList Watching and
  // Planning entries follow. The key keeps the ID list stable across unrelated snapshot rebuilds.
  const continueKey = personal.continueAnime.map((title) => title.id).join(",");
  const listIds = useMemo(
    () =>
      scheduleListIds(
        access.kind === "member" ? access.libraryEntries.values() : [],
        continueKey ? continueKey.split(",").map(Number) : [],
      ),
    [access, continueKey],
  );
  // Without a library or watch history there is nothing personal to show: everything airing.
  const personalSchedule = member || personal.continueAnime.length > 0;
  const view: ScheduleView = personalSchedule ? viewChoice : "all";
  const monthly = view === "month";
  const setOffset = monthly ? setMonthOffset : setWeekOffset;
  const offset = monthly ? monthOffset : weekOffset;
  // Recomputed only when the span or the day changes, so the fetch key stays stable.
  const today = new Date(now);
  const dayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  const week = useMemo(() => scheduleWeek(weekOffset, dayStart), [weekOffset, dayStart]);
  const month = useMemo(() => scheduleMonth(monthOffset, dayStart), [monthOffset, dayStart]);
  const span = monthly ? month : week;
  const unit = monthly ? "month" : "week";
  const listOnly = view !== "all";
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const main = useAiringSchedule({
    start: span.start,
    end: span.end,
    ...(listOnly ? { mediaIds: listIds } : {}),
  });
  const { schedule, error, loading } = main;
  // A list week without airings shows what else is on instead of seven empty days.
  const emptyWeek = view === "week" && Boolean(schedule) && !schedule?.entries.length;
  const popular = useAiringSchedule(emptyWeek ? { start: span.start, end: span.end } : undefined);
  const showPopular = emptyWeek && !popular.error && popular.schedule?.entries.length !== 0;
  const shown = showPopular ? popular.schedule : schedule;
  const days = scheduleDays(span, shown?.entries ?? [], now);
  const catchUp = personal.releases;
  const progressById = useMemo(() => {
    const progress = new Map<number, number>();
    if (access.kind === "member")
      for (const [id, entry] of access.libraryEntries) progress.set(id, entry.progress);
    for (const title of personal.continueAnime)
      progress.set(title.id, Math.max(progress.get(title.id) ?? 0, title.progress));
    return progress;
  }, [access, personal.continueAnime]);

  const chooseView = (next: ScheduleView): void => {
    setViewChoice(next);
    try {
      window.localStorage.setItem(VIEW_KEY, next);
    } catch {
      // A per-viewer convenience only; the page works without storage.
    }
  };
  const openWeekOf = (date: Date): void => {
    setWeekOffset(weekOffsetOf(date, dayStart));
    chooseView("week");
  };

  const heading = monthly
    ? month.month.toLocaleDateString(undefined, { month: "long", year: "numeric" })
    : weekOffset === 0
      ? "This week"
      : weekOffset === 1
        ? "Next week"
        : weekOffset === -1
          ? "Last week"
          : weekLabel(week, now);
  const subtitle = [
    !monthly && Math.abs(weekOffset) <= 1 ? weekLabel(week, now) : undefined,
    // With a "My list / Everything" switch on screen the scope needs no words.
    personalSchedule ? undefined : "Everything airing",
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <section className="schedule-page page-rise" aria-labelledby="schedule-heading">
      <header className="page-head">
        <div className="page-head-title">
          <h1 id="schedule-heading">{heading}</h1>
          {subtitle ? <p className="page-head-sub">{subtitle}</p> : null}
        </div>
        <div className="page-head-actions">
          {personalSchedule ? (
            <>
              <div className="segmented" role="group" aria-label="Shows">
                <button
                  type="button"
                  aria-pressed={listOnly}
                  onClick={() => (listOnly ? undefined : chooseView("week"))}
                >
                  My list
                </button>
                <button
                  type="button"
                  aria-pressed={!listOnly}
                  onClick={() => {
                    // Everything airing loads a week at a time: keep the month being looked at.
                    if (monthly && monthOffset !== 0)
                      setWeekOffset(weekOffsetOf(month.month, dayStart));
                    chooseView("all");
                  }}
                >
                  Everything
                </button>
              </div>
              <div className="segmented" role="group" aria-label="Layout">
                <button
                  type="button"
                  aria-pressed={!monthly}
                  onClick={() => (monthly ? chooseView("week") : undefined)}
                >
                  Week
                </button>
                <button
                  type="button"
                  aria-pressed={monthly}
                  disabled={!listOnly}
                  title={listOnly ? undefined : "Month shows the titles on your list"}
                  onClick={() => chooseView("month")}
                >
                  Month
                </button>
              </div>
            </>
          ) : null}
          <div className="segmented" role="group" aria-label={`Change ${unit}`}>
            <button
              type="button"
              className="is-icon"
              aria-label={`Previous ${unit}`}
              title={`Previous ${unit}`}
              onClick={() => setOffset((value) => value - 1)}
            >
              <ChevronLeft size={18} aria-hidden="true" />
            </button>
            <button type="button" disabled={offset === 0} onClick={() => setOffset(0)}>
              Today
            </button>
            <button
              type="button"
              className="is-icon"
              aria-label={`Next ${unit}`}
              title={`Next ${unit}`}
              onClick={() => setOffset((value) => value + 1)}
            >
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      {error ? (
        <div className="provider-note provider-note--action schedule-note" role="alert">
          <span>{error}</span>
          <button type="button" onClick={main.retry}>
            <RefreshCw size={15} aria-hidden="true" />
            Retry
          </button>
        </div>
      ) : null}
      {schedule?.partial ? (
        <p className="schedule-note schedule-note--quiet" role="status">
          {monthly
            ? "Your list has more airings this month than one view loads. Open a week to see them all."
            : "A busy week: showing the first airings AniList returned."}
        </p>
      ) : null}
      {emptyWeek ? (
        <p className="schedule-note schedule-note--quiet" role="status">
          {emptyWeekNote(weekOffset, member, showPopular)}
        </p>
      ) : monthly && !listIds.length ? (
        <p className="schedule-note schedule-note--quiet">
          Nothing in Continue Watching or on your list yet. Choose Everything to browse.
        </p>
      ) : null}

      {/* Failed with nothing remembered: no grid of empty days that would read "nothing airs". */}
      {(error && !schedule) || (emptyWeek && !showPopular) ? null : monthly ? (
        <MonthGrid
          days={days}
          month={month.month}
          loading={loading}
          now={now}
          progressById={progressById}
          onOpen={onOpenMedia}
          onOpenWeek={openWeekOf}
        />
      ) : (
        <WeekBoard
          // Another week or view starts with no day opened.
          key={`${view}:${span.start}`}
          days={days}
          limit={showPopular ? POPULAR_DAY_LIMIT : DAY_LIMIT}
          loading={loading || (showPopular && popular.loading)}
          now={now}
          progressById={progressById}
          showListMark={!listOnly && personalSchedule}
          onOpen={onOpenMedia}
        />
      )}

      {catchUp.length ? (
        <section className="media-rail schedule-ready" aria-labelledby="schedule-ready-heading">
          <div className="rail-heading">
            <div>
              <h2 id="schedule-ready-heading">Ready for you</h2>
              <span className="schedule-ready-count">
                {catchUp.length} new since you last watched or read
              </span>
            </div>
          </div>
          <ContentCarousel label="Ready for you">
            {catchUp.map((release) => (
              <ReadyCard key={release.key} release={release} onOpen={onContinue} />
            ))}
          </ContentCarousel>
        </section>
      ) : null}
    </section>
  );
}

interface AiringCardContext {
  now: number;
  progressById: ReadonlyMap<number, number>;
  showListMark: boolean;
  onOpen: (media: AniListCatalogMedia) => void;
}

/** The whole week side by side; a busy day's "+N more" opens that day in full below the board. */
function WeekBoard({
  days,
  limit,
  loading,
  ...card
}: AiringCardContext & {
  days: ScheduleDay[];
  limit: number;
  loading: boolean;
}): React.JSX.Element {
  const [openIndex, setOpenIndex] = useState<number>();
  const panel = useRef<HTMLElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const openDay = openIndex === undefined ? undefined : days[openIndex];
  const openGroups = openDay ? groupScheduleEntries(openDay.entries) : [];

  useEffect(() => {
    if (openIndex === undefined) return;
    panel.current?.focus({ preventScroll: true });
    panel.current?.scrollIntoView({ block: "nearest" });
  }, [openIndex]);

  return (
    <>
      <div className="schedule-board" aria-busy={loading}>
        {days.map((day, index) => {
          const groups = groupScheduleEntries(day.entries);
          const preview = previewGroups(groups, limit);
          const hidden = groups.length - preview.length;
          const date = day.date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
          const name = day.date.toLocaleDateString(undefined, { weekday: "long" });
          return (
            <section
              key={day.date.toDateString()}
              className={`schedule-column${day.isToday ? " is-today" : ""}`}
              aria-label={`${day.isToday ? "Today" : name}, ${date}`}
            >
              <h2>
                {day.isToday
                  ? "Today"
                  : day.date.toLocaleDateString(undefined, { weekday: "short" })}
                <span>{date}</span>
              </h2>
              {loading ? (
                <>
                  <span className="schedule-card-skeleton" aria-hidden="true" />
                  <span className="schedule-card-skeleton" aria-hidden="true" />
                </>
              ) : preview.length ? (
                preview.map((group) => (
                  <AiringCard key={`${group.media.id}:${group.airingAt}`} group={group} {...card} />
                ))
              ) : (
                <p className="schedule-column-empty">Nothing airs</p>
              )}
              {hidden > 0 ? (
                <button
                  type="button"
                  className="schedule-column-more"
                  aria-label={`${hidden} more on ${name}`}
                  aria-expanded={openIndex === index}
                  onClick={(event) => {
                    opener.current = event.currentTarget;
                    setOpenIndex(openIndex === index ? undefined : index);
                  }}
                >
                  +{hidden} more
                </button>
              ) : null}
            </section>
          );
        })}
      </div>
      {openDay ? (
        <section
          ref={panel}
          className="schedule-open-day"
          tabIndex={-1}
          aria-labelledby="schedule-open-day-heading"
        >
          <header>
            <h2 id="schedule-open-day-heading">
              {openDay.date.toLocaleDateString(undefined, {
                weekday: "long",
                month: "short",
                day: "numeric",
              })}
              <span>
                {openGroups.length} show{openGroups.length === 1 ? "" : "s"}
              </span>
            </h2>
            <button
              type="button"
              className="schedule-open-day-close"
              aria-label="Close day"
              title="Close day"
              onClick={() => {
                setOpenIndex(undefined);
                opener.current?.focus();
              }}
            >
              <X size={18} aria-hidden="true" />
            </button>
          </header>
          <div className="schedule-open-day-grid">
            {openGroups.map((group) => (
              <AiringCard key={`${group.media.id}:${group.airingAt}`} group={group} {...card} />
            ))}
          </div>
        </section>
      ) : null}
    </>
  );
}

function episodeLabel(group: ScheduleGroup): string {
  return group.firstEpisode === group.lastEpisode
    ? `Ep ${group.firstEpisode}`
    : `Ep ${group.firstEpisode}–${group.lastEpisode}`;
}

/** "Episode 7 of 11", "Episodes 7–8", or "Episode 1180" when the total is unknown. */
function episodeLine(group: ScheduleGroup): string {
  if (group.firstEpisode !== group.lastEpisode)
    return `Episodes ${group.firstEpisode}–${group.lastEpisode}`;
  const total = group.media.totalProgress;
  return `Episode ${group.firstEpisode}${total ? ` of ${total}` : ""}`;
}

/** One show on one day: picture, title, then "E5 · 7:30 PM" (or what became of it). */
function AiringCard({
  group,
  now,
  progressById,
  showListMark,
  onOpen,
}: AiringCardContext & { group: ScheduleGroup }): React.JSX.Element {
  const { media, airingAt } = group;
  const progress = progressById.get(media.id);
  const onList = progress !== undefined;
  const aired = airingAt * 1000 <= now;
  const watched = aired && onList && progress >= group.lastEpisode;
  const time = formatClockTime(airingAt);
  const today = new Date(airingAt * 1000).toDateString() === new Date(now).toDateString();
  // Whole hours are enough on a small card: "in 9h", not "in 9h 49m".
  const countdown =
    !aired && today ? formatCountdown(airingAt, now).replace(/h \d+m$/, "h") : undefined;
  const status = watched ? "Watched" : aired ? "Out now" : undefined;
  return (
    <button
      type="button"
      className="schedule-card"
      title={media.title}
      onClick={() => onOpen(media)}
      aria-label={[
        media.title,
        episodeLine(group),
        time,
        status ?? countdown,
        showListMark && onList ? "on your list" : undefined,
      ]
        .filter(Boolean)
        .join(", ")}
    >
      <span className="schedule-card-art">
        <CoverImage src={media.coverUrl} title={media.title} />
        {showListMark && onList ? <span className="schedule-card-mark">My list</span> : null}
      </span>
      <strong>{media.title}</strong>
      <span className="schedule-card-meta">
        <b>{episodeLabel(group).replace("Ep ", "E")}</b>
        <span aria-hidden="true">·</span>
        {status ? (
          // The sky colour marks what is new for the user, so only their own shows get it.
          <span className={!watched && onList ? "is-new" : undefined}>
            {watched ? <Check size={12} strokeWidth={3} aria-hidden="true" /> : null}
            {status}
          </span>
        ) : (
          <span>
            {time}
            {countdown ? <span className="schedule-card-countdown">, {countdown}</span> : null}
          </span>
        )}
      </span>
    </button>
  );
}

function MonthGrid({
  days,
  month,
  loading,
  now,
  progressById,
  onOpen,
  onOpenWeek,
}: {
  days: ScheduleDay[];
  month: Date;
  loading: boolean;
  now: number;
  progressById: ReadonlyMap<number, number>;
  onOpen: (media: AniListCatalogMedia) => void;
  onOpenWeek: (date: Date) => void;
}): React.JSX.Element {
  return (
    <div className="schedule-month" aria-busy={loading}>
      <div className="schedule-month-weekdays" aria-hidden="true">
        {days.slice(0, 7).map((day) => (
          <span key={day.date.getDay()}>
            {day.date.toLocaleDateString(undefined, { weekday: "short" })}
          </span>
        ))}
      </div>
      <div className="schedule-month-grid">
        {days.map((day) => {
          const inMonth = day.date.getMonth() === month.getMonth();
          const groups = groupScheduleEntries(day.entries);
          const hidden = groups.length - MONTH_CELL_LIMIT;
          return (
            <section
              key={day.date.toISOString()}
              className={`schedule-month-cell${inMonth ? "" : " is-outside"}${day.isToday ? " is-today" : ""}`}
              aria-label={day.date.toLocaleDateString(undefined, {
                weekday: "long",
                month: "long",
                day: "numeric",
              })}
            >
              <span className="schedule-month-date">{day.date.getDate()}</span>
              {loading && inMonth ? <span className="schedule-month-skeleton" /> : null}
              {groups.slice(0, MONTH_CELL_LIMIT).map((group) => {
                const aired = group.airingAt * 1000 <= now;
                const progress = progressById.get(group.media.id);
                const watched = aired && progress !== undefined && progress >= group.lastEpisode;
                const time = formatClockTime(group.airingAt);
                return (
                  <button
                    type="button"
                    key={`${group.media.id}:${group.airingAt}`}
                    className={`schedule-month-entry${aired ? " is-aired" : ""}${watched ? " is-watched" : ""}`}
                    onClick={() => onOpen(group.media)}
                    aria-label={`${group.media.title}, ${episodeLabel(group).replace("Ep", "episode")}, ${time}${watched ? ", watched" : aired ? ", aired" : ""}`}
                  >
                    <CoverImage
                      src={group.media.coverUrl}
                      title={group.media.title}
                      className="schedule-month-cover"
                    />
                    <span className="schedule-month-copy">
                      <strong>{group.media.title}</strong>
                      <span>
                        {episodeLabel(group)} · {time}
                      </span>
                    </span>
                    {watched ? <Check size={12} strokeWidth={3} aria-hidden="true" /> : null}
                  </button>
                );
              })}
              {hidden > 0 ? (
                <button
                  type="button"
                  className="schedule-month-more"
                  onClick={() => onOpenWeek(day.date)}
                >
                  +{hidden} more
                </button>
              ) : null}
            </section>
          );
        })}
      </div>
    </div>
  );
}

function ReadyCard({
  release,
  onOpen,
}: {
  release: PersonalRelease;
  onOpen: (media: AniListCatalogMedia) => void;
}): React.JSX.Element {
  const { media } = release;
  const label =
    release.kind === "aired"
      ? `Episode ${release.unit}`
      : `Chapter ${release.unit}${release.language ? ` · ${release.language.toUpperCase()}` : ""}`;
  return (
    <article className="rail-card">
      <span className="rail-art">
        <button
          className="rail-art-hit"
          type="button"
          aria-label={`${media.type === "ANIME" ? "Watch" : "Read"} ${media.title}, ${label}`}
          onClick={() => onOpen(media)}
        />
        <CoverImage src={media.coverUrl} title={media.title} />
      </span>
      <strong title={media.title}>{media.title}</strong>
      <span className="schedule-ready-unit">
        <span className="live-dot" aria-hidden="true" />
        {label}
      </span>
    </article>
  );
}
