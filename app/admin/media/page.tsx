import { pageSuperuser } from "@/lib/auth";
import { catalogStatus } from "@/lib/media/catalog";
import { MEDIA_TYPES } from "@/lib/media/types";
import AdminMediaCatalog from "@/components/AdminMediaCatalog";

// Reading IMDb's data files (lib/media/imdb.ts) takes 15-40 seconds; the page's server actions may run up to this long.
export const maxDuration = 300;

/** The media catalogs' upkeep, per category: seed and size, critic-score backfill, add by id, retire. */
export default async function AdminMediaPage() {
  await pageSuperuser(); // the layout checks too; a page must never rely on that alone
  const categories = await Promise.all(MEDIA_TYPES.map(async (t) => ({ slug: t.slug, label: t.label, singular: t.singular, plural: t.plural, status: await catalogStatus(t) })));
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <h3 style={{ margin: 0, fontSize: 20, fontWeight: 600 }}>Media catalogs</h3>
      {categories.map((c) => (
        <AdminMediaCatalog key={c.slug} slug={c.slug} label={c.label} singular={c.singular} plural={c.plural} status={c.status} />
      ))}
    </div>
  );
}
