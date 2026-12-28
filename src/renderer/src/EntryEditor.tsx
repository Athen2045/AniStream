import { useEffect, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { motion } from "framer-motion";
import { Minus, Plus, Trash2, X } from "lucide-react";
import type {
  AniListEntry,
  AniListEntryStatus,
  UpdateAniListEntryInput,
} from "../../shared/contracts";
import { CoverImage } from "./CoverImage";
import { motionTransition } from "./motion";
import { friendlyRemoteError } from "./remote-error";
import { useAppReducedMotion } from "./useAppReducedMotion";
import { barFill, fieldNumber, scoreText, typedCount, typedScore } from "./entry-fields";
import { mediaKindLabel } from "./format-label";
import { statusLabel } from "./profile-library";
import { usePersonalLibrary } from "./PersonalLibraryProvider";

const STATUSES: AniListEntryStatus[] = [
  "CURRENT",
  "COMPLETED",
  "PAUSED",
  "DROPPED",
  "PLANNING",
  "REPEATING",
];

export function EntryEditor({
  entry,
  onSave,
  onDelete,
  onClose,
}: {
  entry: AniListEntry;
  onSave: (input: UpdateAniListEntryInput) => Promise<void>;
  onDelete: (entry: AniListEntry) => Promise<void>;
  onClose: () => void;
}): React.JSX.Element {
  const [status, setStatus] = useState(entry.status);
  const [progress, setProgress] = useState(String(entry.progress));
  const [score, setScore] = useState(scoreText(entry.score));
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const anime = entry.media.type === "ANIME";
  // Earlier changes still waiting (or no network) means this save will be queued on the device.
  const { state: libraryState } = usePersonalLibrary();
  const offline =
    libraryState.pending > 0 || (typeof navigator !== "undefined" && navigator.onLine === false);
  const [error, setError] = useState<string>();
  const dialog = useRef<HTMLElement>(null);
  const removeButton = useRef<HTMLButtonElement>(null);
  const keep = () => {
    flushSync(() => setRemoving(false));
    removeButton.current?.focus();
  };
  // Escape answers "keep" to an open question before it closes the editor.
  const escape = () => {
    if (busy) return;
    if (removing) keep();
    else onClose();
  };
  const onEscape = useRef(escape);
  useEffect(() => {
    onEscape.current = escape;
  });
  const reducedMotion = useAppReducedMotion();
  useEffect(() => {
    const previousFocus = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialog.current?.focus();
    const keys = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        onEscape.current();
      }
      if (event.key !== "Tab") return;
      const elements = Array.from(
        dialog.current?.querySelectorAll<HTMLElement>(
          "button:not(:disabled):not([tabindex='-1']), input:not(:disabled)",
        ) ?? [],
      ).filter((element) => element.getClientRects().length > 0);
      const first = elements[0],
        last = elements.at(-1);
      if (
        event.shiftKey &&
        (document.activeElement === first || document.activeElement === dialog.current)
      ) {
        event.preventDefault();
        last?.focus();
      } else if (
        !event.shiftKey &&
        (document.activeElement === last || document.activeElement === dialog.current)
      ) {
        event.preventDefault();
        first?.focus();
      }
    };
    window.addEventListener("keydown", keys, true);
    return () => {
      document.body.style.overflow = overflow;
      window.removeEventListener("keydown", keys, true);
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected)
        previousFocus.focus({ preventScroll: true });
      else
        document
          .querySelector<HTMLElement>(".library-toolbar button, .avatar-button")
          ?.focus({ preventScroll: true });
    };
  }, []);
  async function submit(remove = false): Promise<void> {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      if (remove) {
        await onDelete(entry);
      } else {
        // Notes written on AniList are left out, so they stay as they are.
        await onSave({
          id: entry.id,
          status,
          progress: fieldNumber(progress),
          score: fieldNumber(score),
        });
      }
      onClose();
    } catch (reason) {
      setError(
        friendlyRemoteError(reason, {
          provider: "AniList",
          operation: "library changes",
          fallback: "Your changes could not be saved. The values you entered are still here.",
        }),
      );
    } finally {
      setBusy(false);
    }
  }
  const total = entry.media.totalProgress || undefined;
  const facts = [
    mediaKindLabel(entry.media, anime ? "Anime" : "Manga"),
    total
      ? `${total} ${anime ? "episode" : "chapter"}${total === 1 ? "" : "s"}`
      : entry.media.status === "RELEASING"
        ? "Ongoing"
        : undefined,
  ]
    .filter(Boolean)
    .join(" · ");
  const rating = fieldNumber(score);
  return createPortal(
    <motion.div
      className="entry-editor-backdrop"
      initial={reducedMotion ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={motionTransition(reducedMotion, "fast")}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <motion.section
        className="entry-editor"
        data-world={anime ? "anime" : "manga"}
        ref={dialog}
        role="dialog"
        aria-modal="true"
        tabIndex={-1}
        aria-labelledby="entry-editor-title"
        initial={reducedMotion ? false : { y: 12, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={motionTransition(reducedMotion)}
      >
        <div className="entry-editor-band" aria-hidden="true">
          {entry.media.bannerUrl || entry.media.coverUrl ? (
            <img
              className={entry.media.bannerUrl ? undefined : "is-cover"}
              src={entry.media.bannerUrl ?? entry.media.coverUrl}
              alt=""
            />
          ) : null}
        </div>
        <button
          className="entry-editor-close"
          type="button"
          aria-label="Close editor"
          title="Close editor"
          disabled={busy}
          onClick={onClose}
        >
          <X size={18} />
        </button>
        <header className="entry-editor-header">
          <CoverImage src={entry.media.coverUrl} title={entry.media.title} />
          <div>
            <h2 id="entry-editor-title">{entry.media.title}</h2>
            <p>{facts}</p>
          </div>
        </header>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <fieldset className="entry-editor-fields" disabled={busy}>
            <div className="entry-editor-field">
              <span id="entry-status-label">Status</span>
              <div
                className="entry-editor-statuses"
                role="radiogroup"
                aria-labelledby="entry-status-label"
              >
                {STATUSES.map((value) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={status === value}
                    className={status === value ? "is-active" : undefined}
                    onClick={() => setStatus(value)}
                  >
                    {statusLabel(value, anime)}
                  </button>
                ))}
              </div>
            </div>
            <div className="entry-editor-numbers">
              <div className="entry-editor-field">
                <span>{anime ? "Episodes watched" : "Chapters read"}</span>
                <Stepper
                  label={anime ? "Episodes watched" : "Chapters read"}
                  text={progress}
                  max={total}
                  step={1}
                  note={total ? `of ${total}` : undefined}
                  accept={(text) => typedCount(text, total)}
                  format={String}
                  onChange={setProgress}
                />
                {total ? (
                  <span className="entry-progress" aria-hidden="true">
                    <i
                      style={{
                        transform: `scaleX(${Math.min(1, fieldNumber(progress) / total)})`,
                      }}
                    />
                  </span>
                ) : null}
              </div>
              <div className="entry-editor-field">
                <span>Your score</span>
                <Stepper
                  label="Your score"
                  text={score}
                  max={10}
                  step={0.5}
                  note="/ 10"
                  placeholder="–"
                  accept={typedScore}
                  format={scoreText}
                  onChange={setScore}
                />
                {/* A shortcut for the mouse; the box above does the same from the keyboard. */}
                <span className="entry-score-bars">
                  {Array.from({ length: 10 }, (_, index) => index + 1).map((value) => (
                    <button
                      key={value}
                      type="button"
                      tabIndex={-1}
                      aria-label={`${value} out of 10`}
                      title={rating === value ? "Clear your score" : `${value} out of 10`}
                      onClick={() => setScore(rating === value ? "" : String(value))}
                    >
                      <i style={{ transform: `scaleX(${barFill(rating, value)})` }} />
                    </button>
                  ))}
                </span>
              </div>
            </div>
            {offline ? (
              <p className="entry-editor-offline" role="status">
                <span>
                  <b>AniList is unreachable.</b> Your change is saved on this device and sent when
                  AniList is back.
                </span>
              </p>
            ) : null}
          </fieldset>
          {error ? (
            <p className="error-banner" role="alert">
              {error}
            </p>
          ) : null}
          <footer className="entry-editor-actions">
            {removing ? (
              <>
                <p id="entry-remove-question">
                  <b title={entry.media.title}>Remove {entry.media.title}?</b>
                  <span>It also leaves your AniList.</span>
                </p>
                <button key="keep" type="button" autoFocus disabled={busy} onClick={keep}>
                  Keep
                </button>
                <button
                  key="remove"
                  type="button"
                  className="is-danger"
                  aria-describedby="entry-remove-question"
                  disabled={busy}
                  onClick={() => void submit(true)}
                >
                  {busy ? "Removing…" : "Remove"}
                </button>
              </>
            ) : (
              <>
                <button
                  ref={removeButton}
                  type="button"
                  className="entry-editor-remove"
                  disabled={busy}
                  onClick={() => setRemoving(true)}
                >
                  <Trash2 size={16} aria-hidden="true" />
                  Remove from library
                </button>
                <button type="button" disabled={busy} onClick={onClose}>
                  Cancel
                </button>
                <button type="submit" className="is-primary" disabled={busy}>
                  {busy ? "Saving…" : offline ? "Save on this device" : "Save changes"}
                </button>
              </>
            )}
          </footer>
        </form>
      </motion.section>
    </motion.div>,
    document.body,
  );
}

/** A number to type, with a button on each side for one step less or more. */
function Stepper({
  label,
  text,
  max = Infinity,
  step,
  note,
  placeholder = "0",
  accept,
  format,
  onChange,
}: {
  label: string;
  text: string;
  max?: number;
  step: number;
  note?: string;
  placeholder?: string;
  accept: (text: string) => string | undefined;
  /** A stepped number as text. */
  format: (value: number) => string;
  onChange: (text: string) => void;
}): React.JSX.Element {
  const value = fieldNumber(text);
  const move = (by: number) => onChange(format(Math.min(max, Math.max(0, value + by))));
  return (
    <span className="entry-stepper">
      <button
        type="button"
        aria-label={`Decrease ${label.toLocaleLowerCase()}`}
        disabled={value <= 0}
        onClick={() => move(-step)}
      >
        <Minus size={16} />
      </button>
      <label
        onMouseDown={(event) => {
          // The first click selects the whole number, so typing replaces it; the browser would put
          // the caret there instead. A second click places the caret.
          const input = event.currentTarget.querySelector("input");
          if (!input || document.activeElement === input) return;
          event.preventDefault();
          input.focus();
        }}
      >
        <input
          type="text"
          inputMode={step < 1 ? "decimal" : "numeric"}
          autoComplete="off"
          aria-label={label}
          placeholder={placeholder}
          value={text}
          style={{ width: `${Math.max(1, text.length) + 0.3}ch` }}
          onFocus={(event) => event.target.select()}
          onKeyDown={(event) => {
            if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
            event.preventDefault();
            move(event.key === "ArrowUp" ? step : -step);
          }}
          onChange={(event) => {
            const next = accept(event.target.value);
            if (next !== undefined) onChange(next);
          }}
        />
        {note ? <small>{note}</small> : null}
      </label>
      <button
        type="button"
        aria-label={`Increase ${label.toLocaleLowerCase()}`}
        disabled={value >= max}
        onClick={() => move(step)}
      >
        <Plus size={16} />
      </button>
    </span>
  );
}
