"use client";

import { useState } from "react";
import { App, Button, Checkbox, Popover, Radio, Space } from "antd";
import { CheckOutlined, PlusOutlined } from "@ant-design/icons";
import type { MediaFormat, MediaPlatform, MediaType } from "@prisma/client";
import { ownershipLabel, shortOwnership, type OwnershipView } from "@/lib/media/ownership";
import { FORMAT_LABELS, PLATFORM_LABELS, mediaTypeDef } from "@/lib/media/types";
import { setOwnershipAction } from "@/app/(app)/media/actions";

/**
 * The household's ownership of one item. One tap marks it owned and opens where it's owned (several platforms, and a
 * disc's format); "Not owned" undoes it. Every change is saved at once, for the whole household. Compact (on a
 * poster) shows only the best format; the full where is in its accessible name and the popover.
 */
export default function MediaOwnershipControl({
  type,
  slug,
  itemId,
  title,
  ownership,
  onChange,
  compact = false,
}: {
  type: MediaType;
  slug: string;
  itemId: string;
  title: string;
  ownership: OwnershipView | null;
  onChange: (ownership: OwnershipView | null) => void;
  compact?: boolean;
}) {
  const { message } = App.useApp();
  const def = mediaTypeDef(type);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  async function save(change: { owned: boolean; ownedOn?: MediaPlatform[]; discFormat?: MediaFormat | null }) {
    setBusy(true);
    try {
      const result = await setOwnershipAction(slug, itemId, change);
      if (!result.ok) return message.error(result.error);
      onChange(result.ownership);
      return true;
    } finally {
      setBusy(false);
    }
  }

  const ownedOn = ownership?.ownedOn ?? [];
  const discFormat = ownership?.bestFormat && ownership.bestFormat !== "DIGITAL" ? ownership.bestFormat : null;

  const editor = (
    <Space orientation="vertical" size="small" className="media-own-editor">
      <div className="muted">Where does the household own it?</div>
      <Checkbox.Group<MediaPlatform>
        aria-label={`Where ${title} is owned`}
        value={ownedOn}
        disabled={busy}
        onChange={(where) => save({ owned: true, ownedOn: where, discFormat: where.includes("DISC") ? discFormat : null })}
        options={def.platforms.map((p) => ({ value: p, label: PLATFORM_LABELS[p] }))}
        style={{ display: "flex", flexDirection: "column", gap: 4 }}
      />
      {ownedOn.includes("DISC") && (
        <Radio.Group
          aria-label="Disc format"
          value={discFormat}
          disabled={busy}
          onChange={(e) => save({ owned: true, ownedOn, discFormat: e.target.value as MediaFormat })}
          options={def.discFormats.map((f) => ({ value: f, label: FORMAT_LABELS[f] }))}
        />
      )}
      <Button
        size="small"
        danger
        disabled={busy}
        onClick={async () => {
          if (await save({ owned: false })) setOpen(false);
        }}
      >
        Not owned
      </Button>
    </Space>
  );

  if (!ownership) {
    return (
      <Button
        size="small"
        icon={<PlusOutlined />}
        loading={busy}
        aria-label={`Mark ${title} owned`}
        onClick={async (e) => {
          e.stopPropagation();
          if (await save({ owned: true, ownedOn: [] })) setOpen(true);
        }}
      >
        Own
      </Button>
    );
  }

  return (
    <Popover open={open} onOpenChange={setOpen} trigger="click" content={editor} title={title}>
      <Button size="small" type="primary" ghost icon={<CheckOutlined />} aria-label={`${title}: owned, ${ownershipLabel(ownership)}`} onClick={(e) => e.stopPropagation()}>
        {compact ? shortOwnership(ownership) : ownershipLabel(ownership)}
      </Button>
    </Popover>
  );
}
