import { notFound } from "next/navigation";
import { mediaTypeBySlug, type MediaTypeDef } from "@/lib/media/types";

/** The category a Media page is for, from its /media/<slug> address; an unknown or disabled one is a 404. */
export async function pageMediaType(params: Promise<{ type: string }>): Promise<MediaTypeDef> {
  const def = mediaTypeBySlug((await params).type);
  if (!def) notFound();
  return def;
}
