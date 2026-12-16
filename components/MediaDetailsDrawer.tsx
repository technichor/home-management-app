"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { App, Checkbox, Drawer, Select, Skeleton } from "antd";
import type { MediaTier, MediaType } from "@prisma/client";
import MediaPoster from "@/components/MediaPoster";
import MediaOwnershipControl from "@/components/MediaOwnershipControl";
import MediaAddToList from "@/components/MediaAddToList";
import { runtimeLabel, type MediaCard } from "@/lib/media/items";
import type { OwnershipView } from "@/lib/media/ownership";
import { ANSWER_TIERS, TIER_LABELS } from "@/lib/media/tiers";
import { mediaTypeDef } from "@/lib/media/types";
import { itemDetailsAction, setWantAction, triageAction } from "@/app/(app)/media/actions";

type Details = {
  tier: MediaTier | null;
  rank: number | null;
  wanted: boolean;
  facts: { imdbVotes: number | null; boxOffice: number | null; originalLanguage: string | null };
  lastChange: { status: string; source: string; updatedAt: string; updatedBy: string | null } | null;
  lists: { id: string; name: string }[];
};

const when = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
const compact = (n: number, money = false) =>
  new Intl.NumberFormat("en-US", { notation: "compact", minimumFractionDigits: 0, maximumFractionDigits: 1, ...(money ? { style: "currency", currency: "USD" } : {}) }).format(n);
const language = (code: string) => String(new Intl.DisplayNames(["en"], { type: "language" }).of(code));

/** Why the item is or isn't on the person's wish list. */
function wishNote(details: Details, owned: boolean): string | null {
  const wished = details.tier === "LOVE" || details.tier === "LIKE";
  if (owned) return details.wanted || wished ? "Off your wish list: the household owns it." : null;
  if (wished) return `On your wish list because you ${details.tier === "LOVE" ? "love" : "like"} it.`;
  return details.wanted ? "On your wish list." : null;
}

/**
 * An item's details: poster, year, runtime, genres, critic scores and popularity; the person's tier (changeable here,
 * which places it in their ranking), rank and want mark; the household's ownership (with who last changed it, and how);
 * the lists it's on; and links to it at the sources.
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
  const { message } = App.useApp();
  const def = mediaTypeDef(type);
  const [details, setDetails] = useState<Details | null>(null);
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState(false);

  // The person's tier, rank and want mark and the last ownership change come from the server when the drawer opens
  // (and again after any change here).
  useEffect(() => {
    let live = true;
    itemDetailsAction(slug, item.id).then((r) => {
      if (live && r.ok) setDetails({ tier: r.tier, rank: r.rank, wanted: r.wanted, facts: r.facts, lastChange: r.lastChange, lists: r.lists });
    });
    return () => {
      live = false;
    };
  }, [slug, item.id, version]);

  const changed = () => setVersion((v) => v + 1);
  /** Run a change; `undo` takes back what was shown ahead of it if it fails. */
  async function save(run: () => Promise<{ ok: true } | { ok: false; error: string }>, undo?: () => void) {
    setBusy(true);
    try {
      const result = await run();
      if (!result.ok) {
        undo?.();
        return void message.error(result.error);
      }
      changed();
    } finally {
      setBusy(false);
    }
  }

  const facts = details?.facts;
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
        {facts?.originalLanguage && facts.originalLanguage !== "en" && (
          <>
            <dt>Language</dt>
            <dd>{language(facts.originalLanguage)}</dd>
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
            <dt>Popularity</dt>
            <dd>
              #{item.catalogRank.toLocaleString("en-US")}
              {facts && (facts.imdbVotes || facts.boxOffice) ? (
                <span className="muted">
                  {" · "}
                  {[facts.imdbVotes ? `${compact(facts.imdbVotes)} IMDb votes` : null, facts.boxOffice ? `${compact(facts.boxOffice, true)} box office` : null]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              ) : null}
            </dd>
          </>
        )}
        <dt>My tier</dt>
        <dd>
          {details === null ? (
            <Skeleton.Input size="small" active />
          ) : (
            <>
              <Select<MediaTier>
                aria-label="My tier"
                size="small"
                value={details.tier ?? "UNSORTED"}
                disabled={busy}
                onChange={(tier) => save(() => triageAction(slug, item.id, tier))}
                style={{ width: 160 }}
                options={[...ANSWER_TIERS, "UNSORTED" as const].map((t) => ({ value: t, label: TIER_LABELS[t] }))}
              />
              {details.rank !== null && <div className="muted media-detail-note">#{details.rank.toLocaleString("en-US")} in my ranking</div>}
            </>
          )}
        </dd>
        <dt>Wish list</dt>
        <dd>
          {details !== null && (
            <>
              <Checkbox
                checked={details.wanted}
                disabled={busy}
                onChange={(e) => {
                  // Ticked at once; untouched again if it couldn't be saved.
                  const wanted = e.target.checked;
                  setDetails({ ...details, wanted });
                  save(
                    () => setWantAction(slug, item.id, wanted),
                    () => setDetails((d) => ({ ...d!, wanted: !wanted }))
                  );
                }}
              >
                Want it
              </Checkbox>
              {wishNote(details, ownership !== null) && <div className="muted media-detail-note">{wishNote(details, ownership !== null)}</div>}
            </>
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
              changed();
            }}
          />
          {details?.lastChange && (
            <div className="muted media-detail-note">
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
      <div className="media-detail-links">
        {item.tmdbId !== null && (
          <a href={def.sourceUrl(item.tmdbId)} target="_blank" rel="noopener noreferrer">
            Open on {def.sourceName}
          </a>
        )}
        {item.imdbId !== null && (
          <a href={`https://www.imdb.com/title/${item.imdbId}/`} target="_blank" rel="noopener noreferrer">
            Open on IMDb
          </a>
        )}
      </div>
    </div>
  );
}
