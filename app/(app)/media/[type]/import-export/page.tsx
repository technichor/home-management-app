import { pageMediaType } from "@/lib/media/pageType";

// A placeholder until this section is built (docs/domains/media.md, build plan).
export default async function MediaImportExportPage({ params }: { params: Promise<{ type: string }> }) {
  const def = await pageMediaType(params);
  return (
    <div className="media-section">
      <h2>
        {def.label}: Import/Export
      </h2>
      <p className="muted">{`Importing and exporting household ownership will be here.`}</p>
    </div>
  );
}
