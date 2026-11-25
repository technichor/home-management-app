"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Drawer, Skeleton } from "antd";
import type { MediaTier, MediaType } from "@prisma/client";
import MediaPoster from "@/components/MediaPoster";
import MediaOwnershipControl from "@/components/MediaOwnershipControl";
import MediaAddToList from "@/components/MediaAddToList";
import { runtimeLabel, type MediaCard } from "@/lib/media/items";
import type { OwnershipView } from "@/lib/media/ownership";
import { TIER_LABELS } from "@/lib/media/ranking";
import { mediaTypeDef } from "@/lib/media/types";
import { itemDetailsAction } from "@/app/(app)/media/actions";

type Details = {
  tier: MediaTier | null;
  rank: number | null;
  lastChange: { status: string; source: string; updatedAt: string; updatedBy: string | null } | null;
  lists: { id: string; name: string }[];
};

const when = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

/**
 * An item's details: poster, year, runtime, genres, critic scores, the person's tier and rank, the household's
 * ownership (with who last changed it, and how), and a link to it at the source.
 */
export default function MediaDetailsDrawer({
  type,
  slug,
  item,
  ownership,
  onOwnershipChange,
  onClose,
}: {
  type: MediaType;
  slug: string;
  item: MediaCard | null;
  ownership: OwnershipView | null;
  onOwnershipChange: (itemId: string, o: OwnershipView | null) => void;
  onClose: () => void;
}) {
  return (
    <Drawer open={item !== null} onClose={onClose} title={item ? `${item.title}${item.year ? ` (${item.year})` : ""}` : ""} size="default" destroyOnHidden>
      {/* Keyed by item, so one item's details never show for the next. */}
      {item && <DrawerBody key={item.id} type={type} slug={slug} item={item} ownership={ownership} onOwnershipChange={onOwnershipChange} />}
    </Drawer>
  );
}

function DrawerBody({
  type,
  slug,
  item,
  ownership,
  onOwnershipChange,
}: {
  type: MediaType;
  slug: string;
  item: MediaCard;
  ownership: OwnershipView | null;
  onOwnershipChange: (itemId: string, o: OwnershipView | null) => void;
}) {
  const def = mediaTypeDef(type);
  const [details, setDetails] = useState<Details | null>(null);
  const [version, setVersion] = useState(0);

  // The person's tier and rank and the last ownership change come from the server when the drawer opens (and again
  // after an ownership change here).
  useEffect(() => {
    let live = true;
    itemDetailsAction(slug, item.id).then((r) => {
      if (live && r.ok) setDetails({ tier: r.tier, rank: r.rank, lastChange: r.lastChange, lists: r.lists });
    });
    return () => {
      live = false;
    };
  }, [slug, item.id, version]);

  return (
    <div className="media-details">
      <MediaPoster path={item.posterPath} title={item.title} width={200} />
      <dl>
        {item.year !== null && (
          <>
            <dt>Year</dt>
            <dd>{item.year}</dd>
          </>
        )}
        {item.runtimeMin !== null && (
          <>
            <dt>Runtime</dt>
            <dd>{runtimeLabel(item.runtimeMin)}</dd>
          </>
        )}
        {item.genres.length > 0 && (
          <>
            <dt>Genres</dt>
            <dd>{item.genres.join(", ")}</dd>
          </>
        )}
        <dt>Critics</dt>
        <dd>
          {[
            item.rtCriticScore !== null && `Rotten Tomatoes ${item.rtCriticScore}%`,
            item.metascore !== null && `Metascore ${item.metascore}`,
            item.imdbRating !== null && `IMDb ${item.imdbRating.toFixed(1)}`,
          ]
            .filter(Boolean)
            .join(" · ") || "No critic scores yet"}
        </dd>
        {item.catalogRank !== null && (
          <>
            <dt>Most voted</dt>
            <dd>#{item.catalogRank.toLocaleString("en-US")}</dd>
          </>
        )}
        <dt>Mine</dt>
        <dd>
          {details === null ? (
            <Skeleton.Input size="small" active />
          ) : details.tier && details.tier !== "UNSORTED" ? (
            `${TIER_LABELS[details.tier]}${details.rank ? ` · #${details.rank} in my ranking` : ""}`
          ) : (
            "Not sorted yet"
          )}
        </dd>
        <dt>Household</dt>
        <dd>
          <MediaOwnershipControl
            type={type}
            slug={slug}
            itemId={item.id}
            title={item.title}
            ownership={ownership}
            onChange={(o) => {
              onOwnershipChange(item.id, o);
              setVersion((v) => v + 1);
            }}
          />
          {details?.lastChange && (
            <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
              {details.lastChange.status === "OWNED" ? "Marked owned" : "Marked not owned"}
              {details.lastChange.updatedBy && ` by ${details.lastChange.updatedBy}`}
              {details.lastChange.source === "IMPORT" ? " in an import" : ""} on {when(details.lastChange.updatedAt)}
            </div>
          )}
        </dd>
        <dt>Lists</dt>
        <dd>
          {details && details.lists.length > 0 && (
            <div className="media-detail-lists">
              {details.lists.map((l) => (
                <Link key={l.id} href={`/lists/${l.id}`}>
                  {l.name}
                </Link>
              ))}
            </div>
          )}
          <MediaAddToList slug={slug} itemId={item.id} title={item.title} label />
        </dd>
      </dl>
      {item.tmdbId !== null && (
        <a href={def.sourceUrl(item.tmdbId)} target="_blank" rel="noopener noreferrer">
          Open on {def.sourceName}
        </a>
      )}
    </div>
  );
}
