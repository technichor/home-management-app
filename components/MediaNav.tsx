"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { CheckOutlined, EditOutlined } from "@ant-design/icons";

const EDIT_SECTIONS = [
  { label: "Catalog", path: "catalog" },
  { label: "Rank", path: "rank" },
  { label: "Import/Export", path: "import-export" },
];

/**
 * Media's sub-nav: a category switcher (only once there is more than one category), then the category's sections.
 * The main sections are for looking (my favorites, collection, wish list, everything, my lists); "Edit media" opens the
 * sections for changing things (the catalog's ownership, ranking, import and export), and "Done editing" comes back.
 */
export default function MediaNav({ slug, plural, categories }: { slug: string; plural: string; categories: { slug: string; label: string }[] }) {
  const pathname = usePathname();
  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`);
  const href = (path: string) => `/media/${slug}/${path}`;
  const editing = EDIT_SECTIONS.some((s) => isActive(href(s.path)));
  const sections = editing
    ? EDIT_SECTIONS
    : [
        { label: "My favorites", path: "favorites" },
        { label: "My collection", path: "collection" },
        { label: "My wish list", path: "wishlist" },
        { label: `All ${plural}`, path: "all" },
        { label: "My lists", path: "lists" },
      ];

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
      <div className="media-nav-row">
        <nav className="subnav" aria-label={editing ? "Edit media" : "Section"}>
          {sections.map((s) => (
            <Link key={s.path} href={href(s.path)} aria-current={isActive(href(s.path)) ? "page" : undefined}>
              {s.label}
            </Link>
          ))}
        </nav>
        {editing ? (
          <Link className="media-mode-link" href={href("favorites")}>
            <CheckOutlined /> Done editing
          </Link>
        ) : (
          <Link className="media-mode-link" href={href("catalog")}>
            <EditOutlined /> Edit media
          </Link>
        )}
      </div>
    </>
  );
}
