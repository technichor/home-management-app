"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Button } from "antd";
import { DownloadOutlined } from "@ant-design/icons";

/** The Rank section's three views, and the ranking export. */
export default function MediaRankTabs({ slug }: { slug: string }) {
  const pathname = usePathname();
  const base = `/media/${slug}/rank`;
  const tabs = [
    { label: "Sort", href: base },
    { label: "Compare", href: `${base}/compare` },
    { label: "My ranking", href: `${base}/list` },
  ];
  return (
    <div className="media-rank-tabs">
      <nav className="subnav" aria-label="Rank">
        {tabs.map((t) => (
          <Link key={t.href} href={t.href} aria-current={pathname === t.href ? "page" : undefined}>
            {t.label}
          </Link>
        ))}
      </nav>
      <Button size="small" icon={<DownloadOutlined />} href={`${base}/export`}>
        Export my ranking
      </Button>
    </div>
  );
}
