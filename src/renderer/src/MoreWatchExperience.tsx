import { ArrowLeft, ArrowLeftRight } from "lucide-react";
import { takePlayerFocus } from "./player-focus";
import { PlayerTitle } from "./PlayerTitle";
import { PlayerStarting } from "./PlayerStarting";
import appIcon from "./assets/app-icon.png";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import type { MoreCatalogItem, MoreMediaType, MorePlayerSource } from "../../shared/contracts";
import { createMorePlaybackSession, readMorePlayerMessage } from "./more-playback-session";
import {
  morePlayerFallbacks,
  nextMorePlayerAfterFailure,
  nextMorePlayerManually,
} from "./more-player-fallback";
import { createMorePlayerLoadGuard } from "./more-player-load-guard";
import { friendlyMorePlayerError } from "./remote-error";
import { useAutoHideMediaControls } from "./useAutoHideMediaControls";
import { useCaptionControlsVisibility } from "./useCaptionControlsVisibility";
import { useMediaFullscreen } from "./useMediaFullscreen";
import { AutoplayNext, useNextUp, type NextUp } from "./AutoplayNext";
import { playStarted } from "./play-timer";
import { isWrongMoreVideo } from "../../shared/more-player-runtime";
import { createSourcedEventReader } from "../../shared/more-player-messages";
import { morePlayerAllow } from "./more-player-allow";

/**
 * How long one server gets to start playing before the next is tried. The slowest successful start
 * in the 2026-10-05 benchmark (14 titles x 4 servers) was 13 s.
 */
const PLAYER_START_TIMEOUT_MS = 20_000;
/** A saved position closer than this to the start (or to where the player already is) is skipped. */
const RESUME_SEEK_MIN_SECONDS = 5;
const LOAD_FAILED_MESSAGE = "This server could not play the title.";
const WRONG_VIDEO_MESSAGE = "This server played a different video.";
const NOT_AVAILABLE_TITLE = "Oops! Media not available to play";
/** When every server failed and at least one of them played a different title. */
const WRONG_TITLE_HEADING = "Oops! The servers played a different title";
const WRONG_TITLE_MESSAGE =
  "Some servers played another show or film for this one, and none of the others could play it. Try again later.";
const NOT_AVAILABLE_MESSAGE =
  "None of the servers could play this title right now. Try again in a moment.";
/** Rotating verbs for the availability check, one per server tried. */
const CHECK_VERBS = ["Reaching", "Checking", "Asking", "Waking"] as const;

interface PlayerAttempt {
  /** Unique per attempt so each one gets a fresh playback session. */
  id: number;
  /** Configured player to load (0 = primary). */
  providerIndex: number;
  /** Player this round of automatic fallback began with; reaching it again means all failed. */
  startedAt: number;
  /** Set when the app moved here automatically because the previous player failed. */
  automatic: boolean;
  /** Servers this round skipped for playing a different title (wrong length for this one). */
  wrongVideos: number;
  /** The server just before this one played a different title. */
  afterWrongVideo: boolean;
}

/**
 * Frames the configured More player inside the app's player surface, the same surface the anime
 * player uses (below the navbar, auto-hiding back/title bar). Main builds the URL from the local
 * provider config and arms a frame-scoped User-Agent override before the iframe exists (see
 * more-player-frame-ua.ts).
 */
const MORE_PLAYER_SANDBOX = "allow-scripts allow-same-origin allow-presentation";

export function MoreWatchExperience({
  item,
  season,
  episode,
  next,
  currentKeys = [],
  expectedMinutes,
  episodeName,
  onClose,
}: {
  item: MoreCatalogItem;
  season: number;
  episode: number;
  /** The next episode of this show, when the parent knows one. */
  next?: NextUp;
  /** Up Next keys for what is playing, so the queue never offers it again. */
  currentKeys?: readonly string[];
  /** TMDB runtime of this episode or movie, to catch a server playing another title. */
  expectedMinutes?: number;
  /** TMDB's name for an episode, when the parent has that season. */
  episodeName?: (season: number, episode: number) => string | undefined;
  onClose: () => void;
}): React.JSX.Element {
  const rootRef = useRef<HTMLElement>(null);
  const backButtonRef = useRef<HTMLButtonElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const loadGuardRef = useRef<ReturnType<typeof createMorePlayerLoadGuard> | null>(null);
  const { fullscreen, toggleFullscreen, isFullscreenEscape } = useMediaFullscreen(rootRef);
  const {
    visible: controlsVisible,
    reveal: revealControls,
    setPinned: setControlsPinned,
  } = useAutoHideMediaControls();
  // Read by callbacks without reloading the player when TMDB's runtime arrives late.
  const expectedMinutesRef = useRef(expectedMinutes);
  useEffect(() => {
    expectedMinutesRef.current = expectedMinutes;
  }, [expectedMinutes]);
  const [source, setSource] = useState<MorePlayerSource>();
  const src = source?.url;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState<PlayerAttempt>(() => {
    const providerIndex = morePlayerFallbacks.initial(item.id, item.type);
    return {
      id: 0,
      providerIndex,
      startedAt: providerIndex,
      automatic: false,
      wrongVideos: 0,
      afterWrongVideo: false,
    };
  });
  const playbackInput = useMemo(
    () =>
      item.type === "TV"
        ? { tmdbId: item.id, type: item.type as MoreMediaType, season, episode }
        : { tmdbId: item.id, type: item.type as MoreMediaType },
    [episode, item.id, item.type, season],
  );
  const session = useMemo(
    () =>
      createMorePlaybackSession({
        tmdbId: item.id,
        type: item.type,
        attempt: attempt.id,
        season: playbackInput.season,
        episode: playbackInput.episode,
        saveResume: (input) => window.anistream.saveMorePlaybackResume(input),
      }),
    [item.id, item.type, playbackInput, attempt.id],
  );
  useEffect(
    () => session.setWrongDurationCheck((seconds) => isWrongMoreVideo(seconds, expectedMinutes)),
    [expectedMinutes, session],
  );
  const snapshot = useSyncExternalStore(
    session.subscribe,
    session.getSnapshot,
    session.getSnapshot,
  );
  const nextUp = useNextUp(next, currentKeys);
  // A server that maps the id to another title (a different length than TMDB's runtime) counts as
  // failed, so the next server is tried. Only for what was opened, not an episode it moved on to.
  const playingSeason = snapshot.season ?? season;
  const playingEpisode = snapshot.episode ?? episode;
  const onOpenedEpisode = playingSeason === season && playingEpisode === episode;
  const wrongVideo = onOpenedEpisode && isWrongMoreVideo(snapshot.durationSeconds, expectedMinutes);
  const failed = Boolean(error) || snapshot.hasError || wrongVideo;
  // A player whose embed URL redirects posts from (and is addressed at) its frame origin.
  const playerOrigin = useMemo(
    () => source?.frameOrigin ?? (src ? new URL(src).origin : undefined),
    [source?.frameOrigin, src],
  );
  const eventPrefix = source?.eventPrefix;
  const eventSource = source?.eventSource;
  const commandSource = source?.commandSource;
  const startTimeoutMs = source?.startTimeoutMs;
  // The saved position, for players without a start-time parameter (resumed by a seek command).
  const resumeAtRef = useRef<number | undefined>(undefined);
  const showFrame = Boolean(src && playerOrigin && !failed);
  // Windowed, the controls live in their own strip above the video and stay visible; only
  // display fullscreen hides them while idle.
  const controlsShown = controlsVisible || !showFrame || !fullscreen;
  useCaptionControlsVisibility(true, controlsShown);

  useEffect(() => playStarted("MORE"), []);

  useEffect(() => {
    session.activate();
    let active = true;
    void window.anistream
      .getMorePlaybackResume(playbackInput)
      .then((saved) => {
        // Progress saved from another title's video (before the length check) is dropped.
        const wrong = saved && isWrongMoreVideo(saved.durationSeconds, expectedMinutesRef.current);
        if (wrong)
          void window.anistream.clearMorePlaybackResume(playbackInput).catch(() => undefined);
        return wrong ? undefined : saved;
      })
      .then((resume) => {
        resumeAtRef.current = resume?.positionSeconds;
        return window.anistream.prepareMorePlayer({
          ...playbackInput,
          startAtSeconds: resume?.positionSeconds,
          providerIndex: attempt.providerIndex,
        });
      })
      .then((prepared) => {
        if (active) setSource(prepared);
      })
      .catch((reason: unknown) => {
        if (active) setError(friendlyMorePlayerError(reason));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      session.dispose();
      setSource(undefined);
      void window.anistream.releaseMorePlayer();
    };
  }, [attempt.providerIndex, playbackInput, session]);

  // A player that cannot serve this title (no source, error, load timeout) hands over to the next
  // configured player. The switch is remembered for this title until the app restarts.
  const exhausted =
    failed &&
    source !== undefined &&
    nextMorePlayerAfterFailure(source, attempt.startedAt) === undefined;
  useEffect(() => {
    if (!failed || !source || source.providerIndex !== attempt.providerIndex) return;
    const next = nextMorePlayerAfterFailure(source, attempt.startedAt);
    if (next === undefined) {
      morePlayerFallbacks.forget(item.id, item.type);
      return;
    }
    setError(undefined);
    setLoading(true);
    setAttempt((current) => ({
      id: current.id + 1,
      providerIndex: next,
      startedAt: current.startedAt,
      automatic: true,
      wrongVideos: current.wrongVideos + (wrongVideo ? 1 : 0),
      afterWrongVideo: wrongVideo,
    }));
  }, [attempt.providerIndex, attempt.startedAt, failed, item.id, item.type, source, wrongVideo]);

  // Reopening this title starts with the server that last played it (until the app restarts).
  useEffect(() => {
    if (snapshot.started && !wrongVideo && source?.providerIndex === attempt.providerIndex)
      morePlayerFallbacks.remember(item.id, item.type, attempt.providerIndex);
  }, [attempt.providerIndex, item.id, item.type, snapshot.started, source, wrongVideo]);

  // A server must actually start playing within the window; a page that loads but shows its own
  // "no source" screen never reports an error, so loading alone is not enough.
  useEffect(() => {
    if (!src || failed) return;
    const guard = createMorePlayerLoadGuard(
      () => setError(LOAD_FAILED_MESSAGE),
      startTimeoutMs ?? PLAYER_START_TIMEOUT_MS,
    );
    loadGuardRef.current = guard;
    guard.start();
    return () => {
      guard.dispose();
      if (loadGuardRef.current === guard) loadGuardRef.current = null;
    };
  }, [failed, src, startTimeoutMs]);

  useEffect(() => {
    if (snapshot.started) loadGuardRef.current?.markLoaded();
  }, [snapshot.started]);

  useEffect(() => {
    if (!playerOrigin) return;
    const read = eventSource
      ? createSourcedEventReader({
          eventSource,
          id: String(item.id),
          mediaType: item.type === "MOVIE" ? "movie" : "tv",
        })
      : undefined;
    let seekPending = Boolean(commandSource);
    const handler = (event: MessageEvent<unknown>): void => {
      const message = readMorePlayerMessage({
        data: event.data,
        origin: event.origin,
        source: event.source,
        playerOrigin,
        frameWindow: iframeRef.current?.contentWindow ?? null,
        prefixed: eventPrefix
          ? { eventPrefix, id: String(item.id), mediaType: item.type === "MOVIE" ? "movie" : "tv" }
          : undefined,
        read,
      });
      if (!message) return;
      session.handleEvent(message);
      // Once the player plays, resume it with one seek command (it has no start-time parameter).
      if (seekPending && commandSource && message.kind === "progress") {
        seekPending = false;
        const resumeAt = resumeAtRef.current;
        if (
          resumeAt !== undefined &&
          resumeAt > RESUME_SEEK_MIN_SECONDS &&
          resumeAt < message.duration * 0.95 &&
          Math.abs(message.currentTime - resumeAt) > RESUME_SEEK_MIN_SECONDS
        )
          iframeRef.current?.contentWindow?.postMessage(
            { source: commandSource, command: "seek", value: Math.floor(resumeAt) },
            playerOrigin,
          );
      }
    };
    window.addEventListener("message", handler);
    return () => window.removeEventListener("message", handler);
  }, [commandSource, eventPrefix, eventSource, item.id, item.type, playerOrigin, session]);

  const close = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    onClose();
  }, [onClose]);

  // Closed to the tray (background mode): stop playing, as Back would.
  useEffect(() => window.anistream.onWindowHidden(close), [close]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      // Keys only reach the app while focus is outside the player frame.
      const typing = event.target instanceof HTMLElement && event.target.closest("input, textarea");
      if (!typing && !event.ctrlKey && !event.metaKey && !event.altKey) {
        if (event.key === "f" || event.key === "F") {
          event.preventDefault();
          void toggleFullscreen();
          return;
        }
      }
      if (event.key !== "Escape") return;
      event.stopImmediatePropagation();
      if (!isFullscreenEscape()) close();
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [close, isFullscreenEscape, toggleFullscreen]);

  useEffect(() => {
    backButtonRef.current?.focus();
    // Initial focus exposes Back to assistive technology without pinning the bar forever.
    setControlsPinned(false);
  }, [setControlsPinned]);

  function retryPlayback(): void {
    // A manual retry starts again from the primary player.
    morePlayerFallbacks.forget(item.id, item.type);
    setError(undefined);
    setLoading(true);
    setAttempt((current) => ({
      id: current.id + 1,
      providerIndex: 0,
      startedAt: 0,
      automatic: false,
      wrongVideos: 0,
      afterWrongVideo: false,
    }));
  }

  function switchPlayer(): void {
    if (!source) return;
    const next = nextMorePlayerManually(source);
    morePlayerFallbacks.remember(item.id, item.type, next);
    setError(undefined);
    setLoading(true);
    setAttempt((current) => ({
      id: current.id + 1,
      providerIndex: next,
      startedAt: next,
      automatic: false,
      wrongVideos: 0,
      afterWrongVideo: false,
    }));
  }

  const multiplePlayers = (source?.providerCount ?? 0) > 1;
  const sawWrongVideo = attempt.wrongVideos > 0 || wrongVideo;
  // Show the failure only once no further player will be tried automatically.
  const showFailure = failed && (exhausted || !source);
  const serverCount = source?.providerCount;
  const checkLabel = `${CHECK_VERBS[attempt.id % CHECK_VERBS.length]} server ${
    attempt.providerIndex + 1
  }${serverCount && serverCount > 1 ? ` of ${serverCount}` : ""}…`;
  const startingTitle = `Starting ${item.title}${item.type === "TV" ? ` · S${season} E${episode}` : ""}`;
  const fellBack = attempt.automatic && attempt.providerIndex !== attempt.startedAt;
  const players =
    serverCount && serverCount > 1
      ? {
          total: serverCount,
          current: attempt.providerIndex,
          tried: triedPlayers(attempt, serverCount),
        }
      : undefined;
  const startingDetail = (busy: boolean): string =>
    fellBack
      ? attempt.afterWrongVideo
        ? "The previous player played a different title, so AniStream is trying the next one."
        : "The previous player had nothing for this, so AniStream is trying the next one."
      : busy
        ? checkLabel
        : "Preparing the player…";

  return createPortal(
    <section
      ref={rootRef}
      className="watch-experience watch-experience--player more-watch-experience"
      data-world="more"
      aria-label={`${item.title} player`}
    >
      <div
        className="watch-player-view"
        role="dialog"
        aria-modal="true"
        aria-label={`${item.title} player`}
        onPointerMove={(event) => {
          if (event.clientY - event.currentTarget.getBoundingClientRect().top <= 120)
            revealControls();
        }}
        onPointerDownCapture={(event) => {
          if (!(event.target instanceof Element)) return;
          if (!event.target.closest(".media-control-layer")) setControlsPinned(false);
        }}
      >
        <div
          className="media-control-reveal-zone"
          aria-hidden="true"
          onPointerMove={revealControls}
        />
        {/* Hidden controls keep their footprint hoverable so they reappear where the pointer is. */}
        <div
          className="media-control-hotspot media-control-hotspot--back"
          aria-hidden="true"
          onPointerMove={revealControls}
        />
        {multiplePlayers && source ? (
          <div
            className="media-control-hotspot media-control-hotspot--caption"
            aria-hidden="true"
            onPointerMove={revealControls}
          />
        ) : null}
        <div
          className="media-control-layer media-control-layer--player"
          data-visible={controlsShown}
          aria-hidden={!controlsShown}
          inert={controlsShown ? undefined : true}
          onFocusCapture={() => setControlsPinned(true)}
          onBlurCapture={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null))
              setControlsPinned(false);
          }}
        >
          {/* Window drag area between the controls; display fullscreen has no window to drag. */}
          {!fullscreen ? <div className="player-drag-strip" aria-hidden="true" /> : null}
          <button
            ref={backButtonRef}
            type="button"
            className="watch-player-back"
            aria-label="Back"
            title="Back (Esc)"
            onClick={close}
          >
            <ArrowLeft size={18} aria-hidden="true" />
          </button>
          <PlayerTitle
            title={item.title}
            unit={item.type === "TV" ? `S${playingSeason} E${playingEpisode}` : undefined}
            name={item.type === "TV" ? episodeName?.(playingSeason, playingEpisode) : undefined}
          />
          {/* Fullscreen and pause/play stay in the player's own controls; F still toggles display
              fullscreen. */}
          {multiplePlayers && source ? (
            <button
              type="button"
              className="watch-caption-tool"
              aria-label="Switch player"
              title={`Switch player (${source.providerIndex + 1} of ${source.providerCount})`}
              onClick={switchPlayer}
            >
              <ArrowLeftRight size={16} aria-hidden="true" />
              <span>Switch player</span>
            </button>
          ) : null}
        </div>

        {showFrame && src && playerOrigin ? (
          <div className="anistream-player">
            <iframe
              ref={iframeRef}
              className="anime-embed-frame"
              src={src}
              aria-label={`Player for ${item.title}`}
              // For players that accept it: scripts and their own storage only, on top of the
              // window-level pop-up and navigation denials (audit finding 6, 2026-10-28).
              sandbox={source?.sandboxed ? MORE_PLAYER_SANDBOX : undefined}
              allow={morePlayerAllow(source?.frameOrigin)}
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
              onLoad={() => {
                session.markLoaded();
                takePlayerFocus(iframeRef.current);
                // Documented status request; sent only to the exact configured player origin.
                iframeRef.current?.contentWindow?.postMessage(
                  { command: "getStatus" },
                  playerOrigin,
                );
              }}
              onError={() => setError(LOAD_FAILED_MESSAGE)}
            />
            {/* The frame keeps loading underneath so it can autoplay; it shows once it plays. */}
            {!snapshot.started ? (
              <MoreAvailabilityCheck
                backdropUrl={item.backdropUrl}
                title={startingTitle}
                detail={startingDetail(true)}
                players={players}
              />
            ) : null}
          </div>
        ) : showFailure ? (
          <div className="more-availability more-availability--failed" role="alert">
            <MoreAvailabilityBackdrop backdropUrl={item.backdropUrl} />
            <img className="more-availability-logo" src={appIcon} alt="" aria-hidden="true" />
            <h3>
              {exhausted && multiplePlayers
                ? sawWrongVideo
                  ? WRONG_TITLE_HEADING
                  : NOT_AVAILABLE_TITLE
                : "Player unavailable"}
            </h3>
            <p>
              {exhausted && multiplePlayers
                ? sawWrongVideo
                  ? WRONG_TITLE_MESSAGE
                  : NOT_AVAILABLE_MESSAGE
                : (error ??
                  snapshot.errorMessage ??
                  (wrongVideo ? WRONG_VIDEO_MESSAGE : undefined))}
            </p>
            <div className="more-availability-actions">
              <button type="button" onClick={close}>
                Go Back
              </button>
              <button type="button" className="primary" onClick={retryPlayback}>
                Try Again
              </button>
            </div>
          </div>
        ) : (
          <MoreAvailabilityCheck
            backdropUrl={item.backdropUrl}
            title={startingTitle}
            detail={startingDetail(loading || !source)}
            players={players}
          />
        )}

        {/* The next episode follows the one opened; once the player moved on by itself, it does.
            Shown when the episode has played out, not during the credits, where the player's own
            Next button is (and the countdown would cut the episode short). */}
        {snapshot.finished && nextUp && snapshot.episode === playbackInput.episode ? (
          <AutoplayNext next={nextUp} />
        ) : null}

        {snapshot.persistenceError ? (
          <div className="watch-player-error" role="alert">
            <p>Progress could not be saved: {snapshot.persistenceError}</p>
            <button type="button" onClick={() => session.retryPersistence()}>
              Retry saving
            </button>
          </div>
        ) : null}
      </div>
    </section>,
    document.body,
  );
}

function MoreAvailabilityBackdrop({ backdropUrl }: { backdropUrl?: string }): React.JSX.Element {
  return (
    <div
      className="more-availability-backdrop"
      aria-hidden="true"
      style={backdropUrl ? { backgroundImage: `url("${backdropUrl}")` } : undefined}
    />
  );
}

/** Covers the player while servers are checked in order; the first one that plays is shown. */
function MoreAvailabilityCheck({
  backdropUrl,
  title,
  detail,
  players,
}: {
  backdropUrl?: string;
  title: string;
  detail: string;
  players?: { total: number; current: number; tried: readonly number[] };
}): React.JSX.Element {
  return (
    <div className="more-availability more-availability--starting">
      <PlayerStarting title={title} detail={detail} backdropUrl={backdropUrl} players={players} />
    </div>
  );
}

/** Players this round of automatic fallback already tried (in order from where it began). */
function triedPlayers(attempt: PlayerAttempt, total: number): number[] {
  const tried: number[] = [];
  for (
    let index = attempt.startedAt;
    index !== attempt.providerIndex;
    index = (index + 1) % total
  ) {
    tried.push(index);
    if (tried.length >= total) break;
  }
  return tried;
}
