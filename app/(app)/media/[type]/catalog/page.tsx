import { pageMediaType } from "@/lib/media/pageType";

// A placeholder until this section is built (docs/domains/media.md, build plan).
export default async function MediaCatalogPage({ params }: { params: Promise<{ type: string }> }) {
  const def = await pageMediaType(params);
  return (
    <div className="media-section">
      <h2>
        {def.label}: Catalog
      </h2>
      <p className="muted">{`The ${def.plural} catalog is being set up. Once it's ready you can browse it here, mark what the household owns and add ${def.plural} to lists.`}</p>
    </div>
  );
}
