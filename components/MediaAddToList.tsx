"use client";

import { useState } from "react";
import { App, Button, Checkbox, Input, Popover, Space, Spin } from "antd";
import { UnorderedListOutlined } from "@ant-design/icons";
import { addToMediaListAction, createMediaListAction, listsForItemAction, removeFromMediaListAction } from "@/app/(app)/media/listActions";

type ListOption = { id: string; name: string; has: boolean };

/**
 * "Add to list" for one catalog item: the person's lists of its category that they can change, ticked where it's on
 * them already (tick to add, untick to take it off), and a new list with it on.
 */
export default function MediaAddToList({ slug, itemId, title, label = false }: { slug: string; itemId: string; title: string; label?: boolean }) {
  const { message } = App.useApp();
  const [lists, setLists] = useState<ListOption[] | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    const result = await listsForItemAction(slug, itemId);
    if (!result.ok) return message.error(result.error);
    setLists(result.lists);
  }

  async function toggle(list: ListOption, on: boolean) {
    setBusy(true);
    try {
      const change = on ? addToMediaListAction : removeFromMediaListAction;
      const result = await change(list.id, itemId);
      if (!result.ok) return message.error(result.error);
      // (The lists are loaded: they're what was ticked.)
      setLists((all) => (all as ListOption[]).map((l) => (l.id === list.id ? { ...l, has: on } : l)));
    } finally {
      setBusy(false);
    }
  }

  async function create() {
    setBusy(true);
    try {
      const made = await createMediaListAction(slug, name);
      if (!made.ok) return message.error(made.error);
      const added = await addToMediaListAction(made.id, itemId);
      if (!added.ok) return message.error(added.error);
      setLists((all) => [{ id: made.id, name: name.trim(), has: true }, ...(all as ListOption[])]);
      setName("");
    } finally {
      setBusy(false);
    }
  }

  const content =
    lists === null ? (
      <Spin size="small" />
    ) : (
      <Space orientation="vertical" size="small" style={{ minWidth: 220 }}>
        {lists.length === 0 && <span className="muted">You have no lists of these yet.</span>}
        {lists.map((l) => (
          <Checkbox key={l.id} checked={l.has} disabled={busy} onChange={(e) => toggle(l, e.target.checked)}>
            {l.name}
          </Checkbox>
        ))}
        <Space.Compact style={{ width: "100%" }}>
          <Input aria-label="New list name" placeholder="New list" value={name} onChange={(e) => setName(e.target.value)} onPressEnter={() => name.trim() && create()} maxLength={120} />
          <Button disabled={!name.trim() || busy} onClick={create}>
            Add
          </Button>
        </Space.Compact>
      </Space>
    );

  return (
    <Popover trigger="click" title={`Lists for ${title}`} content={content} onOpenChange={(open) => open && load()}>
      <Button size="small" icon={<UnorderedListOutlined />} aria-label={`Add ${title} to a list`} onClick={(e) => e.stopPropagation()}>
        {label ? "Lists" : null}
      </Button>
    </Popover>
  );
}
