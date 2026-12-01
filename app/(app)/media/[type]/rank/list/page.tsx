import { redirect } from "next/navigation";

/** The old "My ranking" address: the board is the ranking now. */
export default async function MediaRankingListPage({ params }: { params: Promise<{ type: string }> }) {
  redirect(`/media/${(await params).type}/rank`);
}
