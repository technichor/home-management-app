import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: vi.fn().mockResolvedValue({}) }));
vi.mock("iron-session", () => ({ getIronSession: vi.fn() }));
vi.mock("@/lib/auth", async () => (await import("../helpers/fakeAuth")).fakeAuth);
vi.mock("@/lib/db", () => ({
  prisma: { mediaUserSettings: { findUnique: vi.fn(), upsert: vi.fn(), updateMany: vi.fn() } },
}));

import { getIronSession } from "iron-session";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { disableMediaAction, enableMediaAction } from "@/app/(app)/account/mediaActions";

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getIronSession).mockResolvedValue({ householdId: "h1" } as any);
  vi.mocked(prisma.mediaUserSettings.findUnique).mockResolvedValue(null);
});

describe("enableMediaAction", () => {
  it("turns Media on for the signed-in person only, and refreshes the nav", async () => {
    expect(await enableMediaAction()).toEqual({ ok: true });
    expect(prisma.mediaUserSettings.findUnique).toHaveBeenCalledWith({ where: { userId: "u1" } });
    const arg = vi.mocked(prisma.mediaUserSettings.upsert).mock.calls[0][0];
    expect(arg.where).toEqual({ userId: "u1" });
    expect(arg.create).toEqual({ userId: "u1", enabledAt: expect.any(Date) });
    expect(arg.update).toEqual({ enabledAt: expect.any(Date) });
    expect(revalidatePath).toHaveBeenCalledWith("/", "layout");
  });

  it("turns it back on after it was turned off", async () => {
    vi.mocked(prisma.mediaUserSettings.findUnique).mockResolvedValue({ enabledAt: null } as any);
    await enableMediaAction();
    expect(prisma.mediaUserSettings.upsert).toHaveBeenCalled();
  });

  it("leaves it as it is when it's already on", async () => {
    vi.mocked(prisma.mediaUserSettings.findUnique).mockResolvedValue({ enabledAt: new Date("2026-11-01") } as any);
    expect(await enableMediaAction()).toEqual({ ok: true });
    expect(prisma.mediaUserSettings.upsert).not.toHaveBeenCalled();
  });

  it("refuses a signed-out caller", async () => {
    vi.mocked(getIronSession).mockResolvedValue({} as any);
    await expect(enableMediaAction()).rejects.toThrow("Not authenticated");
    expect(prisma.mediaUserSettings.upsert).not.toHaveBeenCalled();
  });
});

describe("disableMediaAction", () => {
  it("turns Media off for the signed-in person, keeping their data", async () => {
    expect(await disableMediaAction()).toEqual({ ok: true });
    expect(prisma.mediaUserSettings.updateMany).toHaveBeenCalledWith({ where: { userId: "u1" }, data: { enabledAt: null } });
    expect(revalidatePath).toHaveBeenCalledWith("/", "layout");
  });

  it("refuses a signed-out caller", async () => {
    vi.mocked(getIronSession).mockResolvedValue({} as any);
    await expect(disableMediaAction()).rejects.toThrow("Not authenticated");
  });
});
