"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Alert, App, Button, Card, Checkbox, Space, Table, Upload } from "antd";
import { DownloadOutlined, UploadOutlined } from "@ant-design/icons";
import type { MediaType } from "@prisma/client";
import { ownershipToCSV } from "@/lib/media/csv";
import { ownershipLabel } from "@/lib/media/ownership";
import type { ImportChange, ImportPlan } from "@/lib/media/ownershipImport";
import { mediaTypeDef } from "@/lib/media/types";
import { applyOwnershipImportAction, previewOwnershipImportAction } from "@/app/(app)/media/actions";

type HistoryRow = { id: string; fileName: string; at: string; by: string | null; counts: ImportPlan["counts"] };

const SHOWN = 8;

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

const when = (iso: string) => new Date(iso).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });

/**
 * Importing household ownership: choose a file, see in plain words what it would change (nothing changes until
 * Apply), then apply it. Also the exports and the import history.
 */
export default function ImportExportClient({ type, slug, history }: { type: MediaType; slug: string; history: HistoryRow[] }) {
  const router = useRouter();
  const { message } = App.useApp();
  const def = mediaTypeDef(type);
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [treatMissing, setTreatMissing] = useState(false);
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function preview(next: { name: string; text: string }, missing: boolean) {
    setBusy(true);
    setError(null);
    setPlan(null);
    try {
      const result = await previewOwnershipImportAction(slug, next.text, missing);
      if (!result.ok) return setError(result.error);
      setPlan(result.plan);
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    setBusy(true);
    try {
      const result = await applyOwnershipImportAction(slug, (file as { text: string }).text, (file as { name: string }).name, treatMissing);
      if (!result.ok) return message.error(result.error);
      const c = result.counts;
      message.success(`Import applied: ${c.owned} newly owned, ${c.changed} changed, ${c.notOwned} now not owned.`);
      setFile(null);
      setPlan(null);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  const changes = plan?.changes ?? [];
  const total = plan ? plan.counts.owned + plan.counts.changed + plan.counts.notOwned : 0;
  const list = (kind: ImportChange["kind"], title: string) => {
    const of = changes.filter((c) => c.kind === kind);
    if (of.length === 0) return null;
    return (
      <div>
        <strong>
          {title} ({of.length})
        </strong>
        <ul className="media-import-list">
          {of.slice(0, SHOWN).map((c) => (
            <li key={c.itemId}>
              {c.title}
              {c.year ? ` (${c.year})` : ""}
              {kind !== "notOwned" && <span className="muted"> · {ownershipLabel(c)}</span>}
            </li>
          ))}
          {of.length > SHOWN && <li className="muted">and {of.length - SHOWN} more</li>}
        </ul>
      </div>
    );
  };

  return (
    <Space orientation="vertical" size="large" style={{ width: "100%", maxWidth: 820 }}>
      <Card size="small" title="Import household ownership">
        <Space orientation="vertical" size="middle" style={{ width: "100%" }}>
          <div className="muted">
            A CSV with <code>tmdb_id</code> (or <code>imdb_id</code>), <code>status</code> (OWNED or NOT_OWNED), <code>owned_on</code> and{" "}
            <code>best_format</code>, such as the personal tool&apos;s <code>export-domata</code> file. You&apos;ll see what it changes before anything does.
          </div>
          <Space wrap>
            <Upload
              accept=".csv,text/csv"
              maxCount={1}
              showUploadList={false}
              beforeUpload={async (f) => {
                const next = { name: f.name, text: await f.text() };
                setFile(next);
                preview(next, treatMissing);
                return false;
              }}
            >
              <Button icon={<UploadOutlined />} loading={busy && !plan}>
                {file ? file.name : "Choose CSV file"}
              </Button>
            </Upload>
            <Checkbox
              checked={treatMissing}
              onChange={(e) => {
                setTreatMissing(e.target.checked);
                if (file) preview(file, e.target.checked);
              }}
            >
              Treat {def.plural} missing from this file as not owned
            </Checkbox>
          </Space>

          {error && <Alert type="error" showIcon title={error} />}

          {plan && (
            <>
              <Alert
                type={total ? "info" : "success"}
                showIcon
                title={
                  total
                    ? `This import would change ${total} ${total === 1 ? def.singular : def.plural}: ${plan.counts.owned} newly owned, ${plan.counts.changed} with a different format or place, ${plan.counts.notOwned} now not owned. ${plan.counts.unchanged} unchanged.`
                    : `Nothing would change: all ${plan.counts.unchanged} ${def.plural} in the file match what the household has.`
                }
              />
              {list("owned", "Newly owned")}
              {list("changed", "Format or place changes")}
              {list("notOwned", "Now not owned")}
              {plan.counts.notInCatalog > 0 && (
                <Alert
                  type="warning"
                  showIcon
                  title={`${plan.counts.notInCatalog} ${plan.counts.notInCatalog === 1 ? "row isn't" : "rows aren't"} in the catalog and will be skipped.`}
                  description="Download them to ask a superuser to add them (Admin → Media, add by TMDB id)."
                  action={
                    <Button
                      size="small"
                      icon={<DownloadOutlined />}
                      onClick={() =>
                        download(
                          `${def.fileStem}-not-in-catalog.csv`,
                          ownershipToCSV(plan.notInCatalog.map((r) => ({ mediaType: def.type, tmdbId: r.tmdbId, imdbId: r.imdbId, title: r.title, year: r.year, status: r.status, ownedOn: r.ownedOn, bestFormat: r.bestFormat })))
                        )
                      }
                    >
                      Download
                    </Button>
                  }
                />
              )}
              {plan.errors.length > 0 && (
                <Alert
                  type="error"
                  showIcon
                  title={`${plan.errors.length} ${plan.errors.length === 1 ? "row has a problem" : "rows have problems"} and will be skipped`}
                  description={
                    <ul className="media-import-list">
                      {plan.errors.map((e, i) => (
                        <li key={i}>
                          Row {e.row}, column {e.column}: {e.message}
                        </li>
                      ))}
                    </ul>
                  }
                />
              )}
              <Space>
                <Button type="primary" disabled={total === 0} loading={busy} onClick={apply}>
                  {total ? `Apply ${total} ${total === 1 ? "change" : "changes"}` : "Nothing to apply"}
                </Button>
                <Button
                  disabled={busy}
                  onClick={() => {
                    setFile(null);
                    setPlan(null);
                  }}
                >
                  Cancel
                </Button>
              </Space>
            </>
          )}
        </Space>
      </Card>

      <Card size="small" title="Export">
        <Space wrap>
          <Button icon={<DownloadOutlined />} href={`/media/${slug}/import-export/ownership`}>
            Household ownership
          </Button>
          <Button icon={<DownloadOutlined />} href={`/media/${slug}/rank/export`}>
            My ranking
          </Button>
        </Space>
      </Card>

      <Card size="small" title="Recent imports">
        <Table<HistoryRow>
          size="small"
          rowKey="id"
          pagination={false}
          dataSource={history}
          locale={{ emptyText: "No imports yet." }}
          columns={[
            { title: "When", render: (_, h) => when(h.at) },
            { title: "Who", render: (_, h) => h.by ?? "—" },
            { title: "File", dataIndex: "fileName" },
            {
              title: "What changed",
              render: (_, h) =>
                `${h.counts.owned} owned, ${h.counts.changed} changed, ${h.counts.notOwned} not owned, ${h.counts.unchanged} unchanged` +
                (h.counts.notInCatalog ? `, ${h.counts.notInCatalog} not in catalog` : "") +
                (h.counts.invalid ? `, ${h.counts.invalid} invalid` : ""),
            },
          ]}
        />
      </Card>
    </Space>
  );
}
