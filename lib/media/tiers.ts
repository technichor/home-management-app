import type { MediaTier } from "@prisma/client";

// The tiers of a person's ranking (docs/domains/media.md, Personal ranking). Plain constants, safe in the browser.

/** The ranked tiers, top band first: every Love it is above every Like it, above every It's fine. */
export const ACTIVE_TIERS = ["LOVE", "LIKE", "OKAY"] as const satisfies readonly MediaTier[];
export type ActiveTier = (typeof ACTIVE_TIERS)[number];
export const isActiveTier = (tier: MediaTier): tier is ActiveTier => (ACTIVE_TIERS as readonly MediaTier[]).includes(tier);
export const tierIndex = (tier: ActiveTier) => ACTIVE_TIERS.indexOf(tier);

/** Answered but not ranked: no position, never compared. */
export const UNRANKED_TIERS = ["NOT_FOR_ME", "NOT_SEEN"] as const satisfies readonly MediaTier[];

/** Every answer triage (and the board's "Change tier") can give. */
export const ANSWER_TIERS = [...ACTIVE_TIERS, ...UNRANKED_TIERS] as const;
export type AnswerTier = (typeof ANSWER_TIERS)[number];
export const isAnswerTier = (tier: unknown): tier is AnswerTier => (ANSWER_TIERS as readonly unknown[]).includes(tier);

export const TIER_LABELS: Record<MediaTier, string> = {
  LOVE: "Love it",
  LIKE: "Like it",
  OKAY: "It's fine",
  NOT_FOR_ME: "Not for me",
  NOT_SEEN: "Haven't seen it",
  // The old combined answer, until migration 0040 has converted it to NOT_SEEN.
  SKIP: "Haven't seen it",
  UNSORTED: "Not sorted yet",
};

/** The tiers a filter for one answer matches: Haven't seen includes the old combined answer, until migration 0040. */
export const tiersFor = (tier: AnswerTier): MediaTier[] => (tier === "NOT_SEEN" ? ["NOT_SEEN", "SKIP"] : [tier]);
