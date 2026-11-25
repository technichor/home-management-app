"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { App, Button, Empty, Input, Modal, Tag } from "antd";
import type { MediaListOrder, MediaType } from "@prisma/client";
import { VISIBILITY_LABELS, type ListVisibility } from "@/lib/listAccess";
import { mediaTypeDef } from "@/lib/media/types";
import { createMediaListAction } from "@/app/(app)/media/listActions";

export type MyListRow = { id: string; name: string; count: number; order: MediaListOrder; visibility: ListVisibility; owner: string | null; canEdit: boolean };

/** Media → My lists: the person's lists of this category (and those shared with them), and a new one. */
export default function MyListsClient({ type, slug, lists }: { type: MediaType; slug: string; lists: MyListRow[] }) {
  const router = useRouter();
  const { message } = App.useApp();
  const def = mediaTypeDef(type);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  async function create() {
    setBusy(true);
    try {
      const result = await createMediaListAction(slug, name);
      if (!result.ok) return message.error(result.error);
      router.push(`/lists/${result.id}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="media-catalog">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <span className="muted">
          Lists such as &ldquo;My top 100&rdquo; or &ldquo;Movie night&rdquo;. Add {def.plural} to them from the catalog, or save your top N from My ranking.
        </span>
        <Button type="primary" onClick={() => setCreating(true)}>
          New list
        </Button>
      </div>

      {lists.length === 0 ? (
        <Empty style={{ padding: "32px 0" }} description={`No ${def.singular} lists yet.`} />
      ) : (
        <div className="media-list-rows">
          {lists.map((l) => (
            <Link key={l.id} href={`/lists/${l.id}`} className="media-list-row" style={{ color: "inherit" }}>
              <span className="media-ranking-title">
                {l.name}
                <span className="muted"> · {l.count === 1 ? `1 ${def.singular}` : `${l.count} ${def.plural}`}</span>
              </span>
              <span className="muted" style={{ fontSize: 12 }}>
                {l.order === "RANKING" ? "Follows the ranking" : "Own order"}
                {l.owner && ` · ${l.owner}'s`}
                {!l.canEdit && " · View only"}
              </span>
              <Tag className="list-visibility" data-visibility={l.visibility}>
                {VISIBILITY_LABELS[l.visibility]}
              </Tag>
            </Link>
          ))}
        </div>
      )}

      <Modal title={`New ${def.singular} list`} open={creating} onOk={create} okText="Create" okButtonProps={{ loading: busy, disabled: !name.trim() }} onCancel={() => setCreating(false)} destroyOnHidden>
        <p className="muted">It starts out yours alone, following your ranking; you can share it and give it its own order.</p>
        <Input aria-label="List name" placeholder="e.g. Movie night" value={name} onChange={(e) => setName(e.target.value)} onPressEnter={() => name.trim() && create()} maxLength={120} autoFocus />
      </Modal>
    </div>
  );
}
