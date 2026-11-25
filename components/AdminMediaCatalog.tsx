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
  ratingsBatchAction,
  resetRatingsAction,
  seedBatchAction,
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
  const [job, setJob] = useState<null | "seed" | "ratings">(null);
  const [progress, setProgress] = useState<string | null>(null);
  const stop = useRef(false);
  const [size, setSize] = useState<number | null>(status.targetSize);
  const [addId, setAddId] = useState<number | null>(null);
  const [found, setFound] = useState<Found[] | null>(null);
  const [query, setQuery] = useState("");

  /** Call `batch` until `finished` says so, Stop is pressed, or it fails. */
  async function loop<T extends object>(which: "seed" | "ratings", batch: () => Promise<ActionResult<T>>, describe: (r: T) => { text: string; finished: boolean }) {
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
            top {s.targetSize.toLocaleString("en-US")} by vote count; running it again adds new ones and refreshes the rest.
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
