/**
 * What is playing, beside Back in the strip above an embedded player: "Show · E1 · Episode name"
 * (approved 2026-12-28). AniStream's own player shows the same in its own controls.
 */
export function PlayerTitle({
  title,
  unit,
  name,
}: {
  title: string;
  /** "E1" or "S3 E2"; nothing for a film. */
  unit?: string;
  name?: string;
}): React.JSX.Element {
  // Sources without real names call them "Episode 4", which only repeats the number.
  const episodeName = name && !/^episode \d+$/i.test(name.trim()) ? name.trim() : undefined;
  const detail = [unit, episodeName].filter(Boolean).join(" · ");
  return (
    <p className="player-title" title={[title, detail].filter(Boolean).join(" · ")}>
      <b>{title}</b>
      {detail ? <span>{` · ${detail}`}</span> : null}
    </p>
  );
}
