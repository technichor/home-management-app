import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("next/navigation", () => ({
  redirect: vi.fn((to: string) => {
    throw new Error(`REDIRECT:${to}`);
  }),
  notFound: vi.fn(() => {
    throw new Error("NOT_FOUND");
  }),
}));
vi.mock("@/lib/auth", () => ({
  pageMember: vi.fn(async () => ({ id: "u1", householdId: "h1" })),
  requireMember: vi.fn(async () => ({ id: "u1", householdId: "h1" })),
}));
vi.mock("@/lib/db", () => ({ prisma: { mediaUserSettings: { findUnique: vi.fn() } } }));

import { prisma } from "@/lib/db";
import { mediaEnabledFor, pageMediaMember, requireMediaMember } from "@/lib/media/access";
import { pageMediaType } from "@/lib/media/pageType";

const on = () => vi.mocked(prisma.mediaUserSettings.findUnique).mockResolvedValue({ enabledAt: new Date() } as any);

beforeEach(() => vi.mocked(prisma.mediaUserSettings.findUnique).mockReset());

describe("mediaEnabledFor", () => {
  it("is off with no settings row, or with the date cleared; on once turned on", async () => {
    vi.mocked(prisma.mediaUserSettings.findUnique).mockResolvedValue(null);
    expect(await mediaEnabledFor("u1")).toBe(false);
    vi.mocked(prisma.mediaUserSettings.findUnique).mockResolvedValue({ enabledAt: null } as any);
    expect(await mediaEnabledFor("u1")).toBe(false);
    on();
    expect(await mediaEnabledFor("u1")).toBe(true);
    expect(vi.mocked(prisma.mediaUserSettings.findUnique).mock.calls[0][0]).toEqual({ where: { userId: "u1" }, select: { enabledAt: true } });
  });
});

describe("pageMediaMember", () => {
  it("sends someone without Media to the Account page to turn it on", async () => {
    await expect(pageMediaMember()).rejects.toThrow("REDIRECT:/account#media");
  });
  it("lets someone with Media on through", async () => {
    on();
    expect(await pageMediaMember()).toEqual({ id: "u1", householdId: "h1" });
  });
});

describe("requireMediaMember", () => {
  it("refuses someone without Media", async () => {
    await expect(requireMediaMember()).rejects.toThrow("Media is turned off for you");
  });
  it("returns the member with Media on", async () => {
    on();
    expect(await requireMediaMember()).toEqual({ id: "u1", householdId: "h1" });
  });
});

describe("pageMediaType", () => {
  it("finds the category from its address, and is a 404 for anything else", async () => {
    expect((await pageMediaType(Promise.resolve({ type: "movies" }))).type).toBe("MOVIE");
    await expect(pageMediaType(Promise.resolve({ type: "tv" }))).rejects.toThrow("NOT_FOUND");
  });
});
