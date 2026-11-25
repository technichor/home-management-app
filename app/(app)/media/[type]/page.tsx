import { redirect } from "next/navigation";

/** A category opens on its catalog. */
export default async function MediaTypePage({ params }: { params: Promise<{ type: string }> }) {
  const { type } = await params;
  redirect(`/media/${type}/catalog`);
}
