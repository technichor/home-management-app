import { ownershipLabel, type Ownership } from "@/lib/media/ownership";

/** Where the household owns an item, as a small badge ("4K disc · Movies Anywhere"); nothing when it isn't owned. */
export default function MediaOwnershipBadge({ ownership }: { ownership: Ownership | null | undefined }) {
  if (!ownership) return null;
  return <span className="media-owned-badge">{ownershipLabel(ownership)}</span>;
}
