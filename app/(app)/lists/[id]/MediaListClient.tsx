"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Alert, App, Button, Empty, Modal, Segmented, Select, Tag, Upload } from "antd";
import { DeleteOutlined, DownloadOutlined, HolderOutlined, ShareAltOutlined, SwapOutlined, UploadOutlined } from "@ant-design/icons";
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { MediaListOrder, MediaType } from "@prisma/client";
import MediaPoster from "@/components/MediaPoster";
import MediaOwnershipBadge from "@/components/MediaOwnershipBadge";
import { VISIBILITY_LABELS, type ListVisibility } from "@/lib/listAccess";
import { criticLabel, type MediaCard } from "@/lib/media/items";
import type { MediaListRow } from "@/lib/media/lists";
import { mediaTypeDef } from "@/lib/media/types";
import { reorderItemsAction, setSortModeAction } from "../actions";
import ListSharingModal, { type ShareCandidate, type ShareRow } from "./ListSharingModal";
import { addToMediaListAction, importMediaListAction, removeFromMediaListAction, searchCatalogAction, setMediaOrderAction } from "@/app/(app)/media/listActions";

/**
 * A media list (docs/domains/media.md, Media lists): catalog items with posters and the household's ownership, in the
 * list's order (following its owner's ranking, or its own: dragged, or pairwise). Items are added from the catalog,
 * never typed; there's nothing to check off.
 */
export default function MediaListClient({
  listId,
  listName,
  type,
  order,
  sortMode,
  canEdit,
  isOwner,
  ownerFirstName,
  visibility,
  ownerName,
  sharing,
  rows: serverRows,
}: {
  listId: string;
  listName: string;
  type: MediaType;
  order: MediaListOrder;
  sortMode: "MANUAL" | "PAIRWISE";
  canEdit: boolean;
  /** Only the owner chooses the order (it may follow their ranking). */
  isOwner: boolean;
  /** Whose ranking it follows ("Corey"). */
  ownerFirstName: string | null;
  visibility: ListVisibility;
  ownerName: string | null;
  sharing: { householdName: string; sharedWithHousehold: boolean; shares: ShareRow[]; candidates: ShareCandidate[]; publicUrl: string | null } | null;
  rows: MediaListRow[];
}) {
  const router = useRouter();
  const { message, modal } = App.useApp();
  const def = mediaTypeDef(type);
  const [rows, setRows] = useState(serverRows);
  const [prev, setPrev] = useState(serverRows);
  if (prev !== serverRows) {
    setPrev(serverRows);
    setRows(serverRows);
  }
  const [shareOpen, setShareOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importResult, setImportResult] = useState<string | null>(null);
  const [options, setOptions] = useState<MediaCard[]>([]);
  const draggable = canEdit && order === "LIST" && sortMode === "MANUAL";

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  /** Run an action that reports `{ ok, error }`, then reload the list. */
  async function run(call: () => Promise<{ ok: boolean; error?: string }>) {
    const result = await call();
    if (!result.ok) return message.error(result.error);
    router.refresh();
  }

  async function search(text: string) {
    const result = await searchCatalogAction(def.slug, text);
    if (result.ok) setOptions(result.items);
  }

  async function onDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return;
    const next = arrayMove(rows, rows.findIndex((r) => r.listItemId === active.id), rows.findIndex((r) => r.listItemId === over.id));
    setRows(next);
    try {
      await reorderItemsAction(listId, next.map((r) => r.listItemId));
    } catch (e) {
      setRows(rows);
      message.error(e instanceof Error ? e.message : "Something went wrong");
    }
  }

  function changeSortMode(mode: "MANUAL" | "PAIRWISE") {
    modal.confirm({
      title: mode === "PAIRWISE" ? "Rank this list two at a time?" : "Switch to dragging?",
      content:
        mode === "PAIRWISE"
          ? `The current order is kept, but every ${def.singular} starts equal; you rank them by comparing two at a time.`
          : "The current order is kept, and dragging is turned on.",
      okText: "Switch",
      onOk: async () => {
        try {
          await setSortModeAction(listId, mode);
          router.refresh();
        } catch (e) {
          message.error(e instanceof Error ? e.message : "Something went wrong");
        }
      },
    });
  }

  return (
    <div className="media-list">
      <div className="list-who">
        <Tag className="list-visibility" data-visibility={visibility}>
          {VISIBILITY_LABELS[visibility]}
        </Tag>
        <span>{def.label}</span>
        {ownerName && <span>{ownerName}&apos;s list</span>}
        {!canEdit && <span>View only</span>}
        {sharing && (
          <Button size="small" icon={<ShareAltOutlined />} onClick={() => setShareOpen(true)}>
            Share
          </Button>
        )}
        <Button size="small" icon={<DownloadOutlined />} href={`/lists/${listId}/export`}>
          Export CSV
        </Button>
        {canEdit && (
          <Button size="small" icon={<UploadOutlined />} onClick={() => setImportOpen(true)}>
            Import CSV
          </Button>
        )}
      </div>

      <div className="media-filters">
        {isOwner ? (
          <Segmented<MediaListOrder>
            aria-label="Order"
            value={order}
            onChange={(o) => run(() => setMediaOrderAction(listId, o))}
            options={[
              { value: "RANKING", label: "Follow my ranking" },
              { value: "LIST", label: "Own order" },
            ]}
          />
        ) : (
          <span className="muted">{order === "RANKING" ? `In ${ownerFirstName ?? "its owner"}'s ranking order` : "In the list's own order"}</span>
        )}
        {canEdit && order === "LIST" && (
          <Segmented
            aria-label="Own order"
            value={sortMode}
            onChange={(v) => changeSortMode(v as "MANUAL" | "PAIRWISE")}
            options={[
              { value: "MANUAL", label: "Drag" },
              { value: "PAIRWISE", label: "Pairwise" },
            ]}
          />
        )}
        {canEdit && order === "LIST" && sortMode === "PAIRWISE" && rows.length >= 2 && (
          <Link href={`/lists/${listId}/compare`}>
            <Button icon={<SwapOutlined />}>Prioritize</Button>
          </Link>
        )}
      </div>

      {canEdit && (
        <Select<string>
          showSearch
          aria-label={`Add a ${def.singular}`}
          placeholder={`Add a ${def.singular} from the catalog`}
          value={null}
          filterOption={false}
          onSearch={search}
          onSelect={(itemId) => run(() => addToMediaListAction(listId, itemId))}
          notFoundContent={null}
          options={options.map((o) => ({ value: o.id, label: `${o.title}${o.year ? ` (${o.year})` : ""}` }))}
          style={{ width: "100%", maxWidth: 480 }}
        />
      )}

      {rows.length === 0 ? (
        <Empty description={`No ${def.plural} on this list yet.${canEdit ? ` Add them here, or from any ${def.singular} in the catalog.` : ""}`} />
      ) : (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={rows.map((r) => r.listItemId)} strategy={verticalListSortingStrategy}>
            <ol className="media-list-rows" aria-label={listName}>
              {rows.map((row, i) => (
                <Row key={row.listItemId} row={row} rank={i + 1} draggable={draggable} canEdit={canEdit} onRemove={() => run(() => removeFromMediaListAction(listId, row.item.id))} />
              ))}
            </ol>
          </SortableContext>
        </DndContext>
      )}

      {sharing && <ListSharingModal open={shareOpen} onClose={() => setShareOpen(false)} listId={listId} {...sharing} />}

      <Modal
        title={`Import ${def.plural} into "${listName}"`}
        open={importOpen}
        footer={null}
        onCancel={() => {
          setImportOpen(false);
          setImportResult(null);
        }}
      >
        <p className="muted" style={{ marginTop: 0 }}>
          A CSV with a <code>tmdb_id</code> column (and, if you like, <code>title</code> and <code>year</code>). The {def.plural} are added to the end of the
          list; nothing on it changes.
        </p>
        <Upload
          accept=".csv,text/csv"
          maxCount={1}
          showUploadList={false}
          beforeUpload={async (file) => {
            const result = await importMediaListAction(listId, await file.text());
            if (!result.ok) {
              setImportResult(null);
              message.error(result.error);
              return false;
            }
            const parts = [`Added ${result.added}`];
            if (result.skipped) parts.push(`${result.skipped} already on the list`);
            if (result.unknown.length) parts.push(`not in the catalog: ${result.unknown.join(", ")}`);
            if (result.errors.length) parts.push(result.errors.map((e) => `row ${e.row}: ${e.column} ${e.message}`).join("; "));
            setImportResult(`${parts.join(". ")}.`);
            router.refresh();
            return false;
          }}
        >
          <Button icon={<UploadOutlined />}>Choose CSV file</Button>
        </Upload>
        {importResult && <Alert style={{ marginTop: 12 }} type="info" showIcon title={importResult} />}
      </Modal>
    </div>
  );
}

function Row({ row, rank, draggable, canEdit, onRemove }: { row: MediaListRow; rank: number; draggable: boolean; canEdit: boolean; onRemove: () => void }) {
  const { attributes, listeners, setNodeRef, transform, transition } = useSortable({ id: row.listItemId, disabled: !draggable });
  const { item } = row;
  return (
    <li ref={setNodeRef} className="media-list-row" style={{ transform: CSS.Translate.toString(transform), transition }}>
      {draggable && (
        <button type="button" className="media-ranking-handle" aria-label={`Drag ${item.title}`} {...attributes} {...listeners}>
          <HolderOutlined />
        </button>
      )}
      <span className="media-ranking-rank">{rank}</span>
      <MediaPoster path={item.posterPath} title={item.title} width={40} />
      <span className="media-ranking-title">
        {item.title}
        <span className="muted"> {[item.year, criticLabel(item)].filter(Boolean).join(" · ")}</span>
      </span>
      <MediaOwnershipBadge ownership={row.owned} />
      {canEdit && <Button type="text" size="small" icon={<DeleteOutlined />} aria-label={`Remove ${item.title}`} onClick={onRemove} />}
    </li>
  );
}
