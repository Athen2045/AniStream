import { ExternalLink, Pencil, UserRound } from "lucide-react";
import { ProfileHeroBand } from "./ProfileHeroBand";
import { ProfileSyncChip, type ProfileSyncSource } from "./ProfileSyncChip";
import type { ProfileFigure, ScoreSummary, SyncSummary } from "./profile-stats";

export interface ProfileStat extends ProfileFigure {
  key: string;
  detail: string;
  /** Still being read: a shimmer stands in for the figure. */
  loading?: boolean;
}

/** The top of every profile: banner, picture, name, one sync line, actions and the stats strip. */
export function ProfileHeader({
  name,
  about,
  pictureUrl,
  pictureAlt,
  banner,
  sync,
  syncSources,
  links,
  stats,
  scores,
  onEditLook,
}: {
  name: string;
  about?: string;
  pictureUrl?: string;
  pictureAlt: string;
  banner?: string;
  sync: SyncSummary;
  syncSources: readonly ProfileSyncSource[];
  links: ReadonlyArray<{ label: string; href: string }>;
  stats: readonly ProfileStat[];
  scores?: ScoreSummary;
  onEditLook: () => void;
}): React.JSX.Element {
  return (
    <header className="profile-header">
      <ProfileHeroBand banner={banner} pictureUrl={pictureUrl} />
      <ProfileSyncChip sources={syncSources} />
      <div className="profile-main">
        <div className="profile-avatar-xl">
          {pictureUrl ? (
            <img src={pictureUrl} alt={pictureAlt} decoding="async" />
          ) : (
            <UserRound aria-hidden="true" />
          )}
        </div>
        <div className="profile-identity">
          <h1 data-profile-heading tabIndex={-1}>
            {name}
          </h1>
          <div className="profile-line">
            {about ? (
              <p className="profile-about" title={about}>
                {about}
              </p>
            ) : null}
            <p className={`profile-sync profile-sync--${sync.tone}`}>
              {sync.text}
              {sync.retrySimkl ? (
                <button
                  type="button"
                  className="profile-sync-retry"
                  onClick={() => void window.anistream.syncSimkl().catch(() => undefined)}
                >
                  Retry
                </button>
              ) : null}
            </p>
          </div>
        </div>
        <div className="profile-actions">
          <button type="button" className="profile-action" onClick={onEditLook}>
            <Pencil size={14} aria-hidden="true" />
            Edit look
          </button>
          {links.map((link) => (
            <a
              key={link.href}
              className="profile-action"
              href={link.href}
              target="_blank"
              rel="noreferrer"
              aria-label={`Open ${link.label}`}
            >
              <ExternalLink size={14} aria-hidden="true" />
              {link.label}
            </a>
          ))}
        </div>
      </div>
      <dl className="profile-stats" aria-label="Statistics">
        {stats.map((stat) => (
          <div key={stat.key}>
            <dt>
              {stat.loading ? (
                <span className="sk-line profile-stat-placeholder" aria-hidden="true" />
              ) : (
                <>
                  <strong>{stat.value}</strong> {stat.unit}
                </>
              )}
            </dt>
            <dd>{stat.detail}</dd>
          </div>
        ))}
        {scores ? (
          <div className="profile-stats-score">
            <dt>
              <strong>{scores.mean.toFixed(1)}</strong> mean
            </dt>
            <dd>{scores.rated.toLocaleString()} rated</dd>
            <dd
              className="profile-score-bars"
              role="img"
              aria-label={`You give ${scores.favourite} out of 10 most often`}
              title={`You give ${scores.favourite} out of 10 most often`}
            >
              {scores.spread.map((count, index) => (
                <i
                  key={index}
                  className={index + 1 === scores.favourite ? "is-favourite" : undefined}
                  style={{ height: `${Math.max(8, (count / Math.max(...scores.spread)) * 100)}%` }}
                />
              ))}
            </dd>
          </div>
        ) : null}
      </dl>
    </header>
  );
}
