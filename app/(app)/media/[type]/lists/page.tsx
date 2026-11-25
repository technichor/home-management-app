import { pageMediaType } from "@/lib/media/pageType";

// A placeholder until this section is built (docs/domains/media.md, build plan).
export default async function MediaListsPage({ params }: { params: Promise<{ type: string }> }) {
  const def = await pageMediaType(params);
  return (
    <div className="media-section">
      <h2>
        {def.label}: My lists
      </h2>
      <p className="muted">{`Your ${def.singular} lists will be here.`}</p>
    </div>
  );
}
