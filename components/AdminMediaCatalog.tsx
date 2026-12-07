"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Alert, App, Button, Card, Input, InputNumber, Space, Table, Tag } from "antd";
import type { CatalogStatus } from "@/lib/media/catalog";
import type { ActionResult } from "@/lib/actionResult";
import {
  addItemAction,
  cancelSeedAction,
  findItemsAction,
  boxOfficeBatchAction,
  imdbBatchAction,
  ratingsBatchAction,
  readImdbAction,
  resetRatingsAction,
  seedBatchAction,
  setImdbTargetSizeAction,
  setRetiredAction,
  setTargetSizeAction,
} from "@/app/admin/media/actions";

type Found = { id: string; title: string; year: number | null; tmdbId: number | null; catalogRank: number | null; retiredAt: Date | null; addedManually: boolean };

const when = (d: Date | null) => (d ? new Date(d).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" }) : "never");

/**
 * One category's catalog upkeep. The seed and the critic-score backfill run as a series of short requests, one batch
 * after another, while this page is open; each batch is saved, so stopping (or closing the page) loses nothing.
 */
export default function AdminMediaCatalog({
  slug,
  label,
  singular,
  plural,
  status,
}: {
  slug: string;
  label: string;
  singular: string;
  plural: string;
  status: CatalogStatus;
}) {
  const router = useRouter();
  const { message } = App.useApp();
  const [job, setJob] = useState<null | "seed" | "ratings" | "imdb-read" | "imdb-add" | "box-office">(null);
  const [progress, setProgress] = useState<string | null>(null);
  const stop = useRef(false);
  const [size, setSize] = useState<number | null>(status.targetSize);
  const [imdbSize, setImdbSize] = useState<number | null>(status.imdb.targetSize);
  const [addId, setAddId] = useState<number | null>(null);
  const [found, setFound] = useState<Found[] | null>(null);
  const [query, setQuery] = useState("");

  /** Call `batch` until `finished` says so, Stop is pressed, or it fails. */
  async function loop<T extends object>(which: "seed" | "ratings" | "imdb-add" | "box-office", batch: () => Promise<ActionResult<T>>, describe: (r: T) => { text: string; finished: boolean }) {
    setJob(which);
    stop.current = false;
    try {
      for (;;) {
        const result = await batch();
        if (!result.ok) {
          message.error(result.error);
          break;
        }
        const { text, finished } = describe(result);
        setProgress(text);
        if (finished || stop.current) break;
      }
    } finally {
      setJob(null);
      router.refresh();
    }
  }

  const seed = () =>
    loop(
      "seed",
      () => seedBatchAction(slug),
      (r) =>
        r.done
          ? { text: `Seed finished: ${r.added} added, ${r.refreshed} refreshed in the last batch; ${r.removed} removed and ${r.retired} retired as no longer in the top list.`, finished: true }
          : { text: `Seeding: page ${(r.nextPage as number) - 1} of ${r.lastPage} done (${r.added} added, ${r.refreshed} refreshed in this batch).`, finished: false }
    );

  const ratings = () =>
    loop(
      "ratings",
      () => ratingsBatchAction(slug),
      (r) =>
        r.limitReached
          ? { text: `OMDb's daily limit is reached; ${r.remaining.toLocaleString("en-US")} left. Run it again tomorrow.`, finished: true }
          : { text: r.remaining === 0 ? "Every critic score has been fetched." : `Fetching critic scores: ${r.remaining.toLocaleString("en-US")} left.`, finished: r.remaining === 0 }
    );

  const addFromImdb = () =>
    loop(
      "imdb-add",
      () => imdbBatchAction(slug),
      (r) => ({
        text:
          r.remaining === 0
            ? `Every ${singular} from IMDb's list has been added, and the catalog ranked again (${r.added} added, ${r.matched} already here and ${r.notFound} not on ${status.sourceName} in the last batch).`
            : `Adding from IMDb's list: ${r.remaining.toLocaleString("en-US")} left (${r.added} added, ${r.matched} already here and ${r.notFound} not on ${status.sourceName} in this batch).`,
        finished: r.remaining === 0,
      })
    );

  const boxOffice = () =>
    loop(
      "box-office",
      () => boxOfficeBatchAction(slug),
      (r) => ({
        text:
          r.remaining === 0
            ? "Every box office figure has been fetched, and the catalog ranked again."
            : `Fetching box office: ${r.remaining.toLocaleString("en-US")} left.`,
        finished: r.remaining === 0 || r.fetched === 0,
      })
    );

  async function readImdb() {
    setJob("imdb-read");
    try {
      const result = await readImdbAction(slug);
      if (!result.ok) return void message.error(result.error);
      setProgress(
        `Read IMDb: ${result.inCatalog.toLocaleString("en-US")} of its top ${plural} are in the catalog and ${result.queued.toLocaleString("en-US")} are waiting to be added; ${result.reranked.toLocaleString("en-US")} ranks changed.`
      );
    } finally {
      setJob(null);
      router.refresh();
    }
  }

  async function simple(call: () => Promise<ActionResult>, done: string) {
    const result = await call();
    if (!result.ok) return message.error(result.error);
    message.success(done);
    router.refresh();
  }

  async function add() {
    const result = await addItemAction(slug, addId as number);
    if (!result.ok) return message.error(result.error);
    message.success(`${result.existed ? "Updated" : "Added"} ${result.title}${result.year ? ` (${result.year})` : ""}`);
    setAddId(null);
    router.refresh();
  }

  async function find(text: string) {
    setQuery(text);
    const result = await findItemsAction(slug, text);
    if (!result.ok) return message.error(result.error);
    setFound(result.items);
  }

  async function retire(item: Found, retired: boolean) {
    const result = await setRetiredAction(slug, item.id, retired);
    if (!result.ok) return message.error(result.error);
    await find(query);
    router.refresh();
  }

  const s = status;
  const busy = job !== null;

  return (
    <Card title={label} size="small">
      <Space orientation="vertical" size="middle" style={{ width: "100%" }}>
        {!s.configured.source && <Alert type="warning" showIcon title={`${s.sourceName} isn't set up: add TMDB_READ_TOKEN to the environment to seed the catalog.`} />}
        {!s.configured.ratings && <Alert type="warning" showIcon title="OMDb isn't set up: add OMDB_API_KEY to the environment to fetch critic scores." />}

        <div className="admin-media-stats">
          <span>
            <strong>{s.active.toLocaleString("en-US")}</strong> {plural} in the catalog
          </span>
          <span>
            <strong>{s.retired.toLocaleString("en-US")}</strong> retired
          </span>
          <span>
            Critic scores: <strong>{s.ratings.fetched.toLocaleString("en-US")}</strong> fetched, {s.ratings.pending.toLocaleString("en-US")} to go
            {s.ratings.noImdbId > 0 && `, ${s.ratings.noImdbId.toLocaleString("en-US")} without an IMDb id`}
          </span>
        </div>

        <div>
          <strong>Seed from {s.sourceName}</strong>
          <div className="muted">
            {s.seed ? `A seed is part way through: next is page ${s.seed.nextPage} of ${s.seed.lastPage}.` : `Last finished: ${when(s.lastSeedFinishedAt)}.`} Takes the
            top {s.targetSize.toLocaleString("en-US")} by {s.sourceName} vote count; running it again adds new ones and refreshes the rest. It never removes
            what is in IMDb&apos;s list.
          </div>
          <Space wrap style={{ marginTop: 8 }}>
            <Button type="primary" onClick={seed} disabled={busy || !s.configured.source} loading={job === "seed"}>
              {s.seed ? "Continue the seed" : "Seed / refresh the catalog"}
            </Button>
            {s.seed && !busy && <Button onClick={() => simple(() => cancelSeedAction(slug), "Seed stopped")}>Cancel the seed</Button>}
            <span>Catalog size</span>
            <InputNumber aria-label="Catalog size" min={20} max={10000} step={100} value={size} onChange={setSize} disabled={busy} />
            <Button disabled={busy || size === null || size === s.targetSize} onClick={() => simple(() => setTargetSizeAction(slug, size as number), "Catalog size saved")}>
              Save size
            </Button>
          </Space>
        </div>

        <div>
          <strong>Rank by IMDb votes and box office</strong>
          <div className="muted">
            Reads IMDb&apos;s public data files (about 15 to 40 seconds): ranks the catalog by IMDb votes combined with box office, which is the order Sort
            new and &quot;Most voted&quot; use (this year&apos;s {plural} count their votes × 2.5, last year&apos;s × 1.5 and the year before&apos;s × 1.15
            since their votes are still coming in; {plural} not originally in English count less); and adds IMDb&apos;s top {s.imdb.targetSize.toLocaleString("en-US")} that aren&apos;t in the catalog yet. Last read: {when(s.imdb.readAt)}.{" "}
            {s.imdb.listed.toLocaleString("en-US")} of the catalog are in IMDb&apos;s list
            {s.imdb.queued > 0 && `; ${s.imdb.queued.toLocaleString("en-US")} are waiting to be added`}.
          </div>
          <Space wrap style={{ marginTop: 8 }}>
            <Button onClick={readImdb} disabled={busy} loading={job === "imdb-read"}>
              Read IMDb and rank
            </Button>
            {s.imdb.queued > 0 && (
              <Button type="primary" onClick={addFromImdb} disabled={busy || !s.configured.source} loading={job === "imdb-add"}>
                Add the {s.imdb.queued.toLocaleString("en-US")} waiting
              </Button>
            )}
            <span>IMDb&apos;s top</span>
            <InputNumber aria-label="IMDb list size" min={20} max={10000} step={100} value={imdbSize} onChange={setImdbSize} disabled={busy} />
            <Button disabled={busy || imdbSize === null || imdbSize === s.imdb.targetSize} onClick={() => simple(() => setImdbTargetSizeAction(slug, imdbSize as number), "IMDb list size saved")}>
              Save list size
            </Button>
          </Space>
          <div className="muted" style={{ marginTop: 8 }}>
            Box office and original language from {s.sourceName}: {s.boxOffice.fetched.toLocaleString("en-US")} fetched
            {s.boxOffice.pending > 0 && `, ${s.boxOffice.pending.toLocaleString("en-US")} waiting (new, or a recent release due its monthly refresh)`}.
          </div>
          {s.boxOffice.pending > 0 && (
            <Button style={{ marginTop: 8 }} onClick={boxOffice} disabled={busy || !s.configured.source} loading={job === "box-office"}>
              Fetch box office
            </Button>
          )}
        </div>

        <div>
          <strong>Critic scores from OMDb</strong>
          <div className="muted">About 1,000 a day on the free key; it stops at the limit and carries on from there next time.</div>
          <Space wrap style={{ marginTop: 8 }}>
            <Button onClick={ratings} disabled={busy || !s.configured.ratings} loading={job === "ratings"}>
              Fetch critic scores
            </Button>
            <Button disabled={busy} onClick={() => simple(() => resetRatingsAction(slug), "Every critic score will be fetched again")}>
              Fetch all again
            </Button>
          </Space>
        </div>

        {busy && (
          <Button danger onClick={() => (stop.current = true)}>
            Stop after this batch
          </Button>
        )}
        {progress && <Alert type="info" title={progress} />}

        <div>
          <strong>Add a {singular} by {s.sourceName} id</strong>
          <Space wrap style={{ display: "flex", marginTop: 8 }}>
            <InputNumber aria-label={`${s.sourceName} id`} min={1} value={addId} onChange={setAddId} placeholder="e.g. 949" style={{ width: 160 }} />
            <Button disabled={!addId || !s.configured.source} onClick={add}>
              Add
            </Button>
          </Space>
        </div>

        <div>
          <strong>Find, retire or restore</strong>
          <Input.Search aria-label={`Find a ${singular}`} placeholder="Title" allowClear onSearch={find} style={{ maxWidth: 360, display: "block", marginTop: 8 }} />
          {found && (
            <Table<Found>
              size="small"
              style={{ marginTop: 8 }}
              rowKey="id"
              pagination={false}
              dataSource={found}
              locale={{ emptyText: `No ${singular} matches "${query}"` }}
              columns={[
                { title: "Title", render: (_, f) => `${f.title}${f.year ? ` (${f.year})` : ""}` },
                { title: "Rank", render: (_, f) => f.catalogRank ?? "—" },
                { title: s.sourceName, dataIndex: "tmdbId" },
                {
                  title: "",
                  render: (_, f) => (
                    <Space>
                      {f.addedManually && <Tag>Added by hand</Tag>}
                      {f.retiredAt ? (
                        <>
                          <Tag color="orange">Retired</Tag>
                          <Button size="small" onClick={() => retire(f, false)}>
                            Restore
                          </Button>
                        </>
                      ) : (
                        <Button size="small" onClick={() => retire(f, true)}>
                          Retire
                        </Button>
                      )}
                    </Space>
                  ),
                },
              ]}
            />
          )}
        </div>
      </Space>
    </Card>
  );
}
