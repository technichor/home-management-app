"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { App, Button, Card, Popconfirm, Space, Typography } from "antd";
import { disableMediaAction, enableMediaAction } from "@/app/(app)/account/mediaActions";

/**
 * The Media opt-in, on the Account page. Media is off until a person turns it on here; turning it on opens a short
 * welcome, and turning it off hides Media again while keeping their rankings and lists.
 */
export default function MediaOptInCard({ enabled, categories }: { enabled: boolean; categories: string[] }) {
  const router = useRouter();
  const { message } = App.useApp();
  const [busy, setBusy] = useState(false);
  const what = categories.join(", ").toLowerCase();

  async function turnOn() {
    setBusy(true);
    try {
      const result = await enableMediaAction();
      if (!result.ok) return message.error(result.error);
      router.push("/media/welcome");
    } finally {
      setBusy(false);
    }
  }

  async function turnOff() {
    setBusy(true);
    try {
      const result = await disableMediaAction();
      if (!result.ok) return message.error(result.error);
      message.success("Media is off. Your rankings and lists are kept.");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card size="small" title="Media" id="media">
      <Space orientation="vertical" size="middle" style={{ width: "100%" }}>
        {enabled ? (
          <>
            <Typography.Text>
              Media is on for you: rank {what}, keep lists of them, and see which ones the household owns.
            </Typography.Text>
            <div>
              <Popconfirm
                title="Turn Media off?"
                description="It disappears from your menu. Your rankings and lists are kept for when you turn it on again."
                okText="Turn off"
                onConfirm={turnOff}
              >
                <Button loading={busy}>Turn Media off</Button>
              </Popconfirm>
            </div>
          </>
        ) : (
          <>
            <Typography.Text type="secondary">
              Rank {what} by what you like, keep lists such as &ldquo;My top 100&rdquo;, and track which ones the household owns. It&apos;s
              off unless you turn it on, and only for you.
            </Typography.Text>
            <div>
              <Button type="primary" loading={busy} onClick={turnOn}>
                Turn on Media
              </Button>
            </div>
          </>
        )}
      </Space>
    </Card>
  );
}
