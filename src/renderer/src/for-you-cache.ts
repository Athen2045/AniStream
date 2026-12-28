import type { QueryClient } from "@tanstack/react-query";
import type { TitleFeedbackRef } from "../../shared/contracts";
import type { DiscoveryFeed, MoreDiscoveryFeed } from "../../shared/discovery";
import { forYouKey, withoutForYouTitle } from "./for-you-queries";
import { clearHeroCaches, dropHeroTitle } from "./hero-picks";
import { moreForYouKey, withoutMoreForYouTitle } from "./more-queries";

/**
 * Takes a title marked "Not interested" on its page out of every feed and hero already loaded.
 * Feeds keep their age, so the viewer's activity still rebuilds them on time.
 */
export function dropForYouTitle(client: QueryClient, title: TitleFeedbackRef): void {
  const { type, id } = title;
  if (type === "ANIME" || type === "MANGA")
    for (const [key, feed] of client.getQueriesData<DiscoveryFeed>({
      queryKey: [...forYouKey, "feed", type],
    })) {
      if (feed)
        client.setQueryData(key, withoutForYouTitle(feed, id), {
          updatedAt: client.getQueryState(key)?.dataUpdatedAt,
        });
    }
  else
    for (const [key, feed] of client.getQueriesData<MoreDiscoveryFeed>({
      queryKey: moreForYouKey,
    })) {
      if (feed)
        client.setQueryData(key, withoutMoreForYouTitle(feed, type, id), {
          updatedAt: client.getQueryState(key)?.dataUpdatedAt,
        });
    }
  dropHeroTitle(title);
}

/** After "Learn from my activity" changes: every feed and hero is built again when next shown. */
export async function resetForYou(client: QueryClient): Promise<void> {
  clearHeroCaches();
  await Promise.all([
    client.resetQueries({ queryKey: forYouKey }),
    client.resetQueries({ queryKey: moreForYouKey }),
  ]);
}
