import { pageMediaType } from "@/lib/media/pageType";

// A placeholder until this section is built (docs/domains/media.md, build plan).
export default async function MediaRankPage({ params }: { params: Promise<{ type: string }> }) {
  const def = await pageMediaType(params);
  return (
    <div className="media-section">
      <h2>
        {def.label}: Rank
      </h2>
      <p className="muted">{`Ranking opens once the ${def.plural} catalog is ready.`}</p>
    </div>
  );
}
