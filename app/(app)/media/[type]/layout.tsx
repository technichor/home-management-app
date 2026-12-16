import { notFound } from "next/navigation";
import MediaNav from "@/components/MediaNav";
import { enabledMediaTypes, mediaTypeBySlug } from "@/lib/media/types";

export default async function MediaTypeLayout({ children, params }: { children: React.ReactNode; params: Promise<{ type: string }> }) {
  const { type } = await params;
  const def = mediaTypeBySlug(type);
  if (!def) notFound();
  return (
    <>
      <MediaNav slug={type} plural={def.plural} categories={enabledMediaTypes().map((t) => ({ slug: t.slug, label: t.label }))} />
      {children}
      <p className="media-credit">{def.credit}</p>
    </>
  );
}
