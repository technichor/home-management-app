"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const SECTIONS = [
  { label: "Catalog", path: "catalog" },
  { label: "Rank", path: "rank" },
  { label: "My lists", path: "lists" },
  { label: "Import/Export", path: "import-export" },
];

/**
 * Media's sub-nav: a category switcher (only once there is more than one category), then the category's sections.
 */
export default function MediaNav({ slug, categories }: { slug: string; categories: { slug: string; label: string }[] }) {
  const pathname = usePathname();
  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`);

  return (
    <>
      {categories.length > 1 && (
        <nav className="subnav" aria-label="Media categories">
          {categories.map((c) => (
            <Link key={c.slug} href={`/media/${c.slug}`} aria-current={c.slug === slug ? "page" : undefined}>
              {c.label}
            </Link>
          ))}
        </nav>
      )}
      <nav className="subnav" aria-label="Section">
        {SECTIONS.map((s) => {
          const href = `/media/${slug}/${s.path}`;
          return (
            <Link key={s.path} href={href} aria-current={isActive(href) ? "page" : undefined}>
              {s.label}
            </Link>
          );
        })}
      </nav>
    </>
  );
}
