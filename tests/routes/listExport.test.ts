import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/auth", () => ({ getSessionUser: vi.fn() }));
vi.mock("@/lib/today", () => ({ pageTodayOrUtc: vi.fn(async () => "2026-11-25") }));
vi.mock("@/lib/db", () => ({ prisma: { list: { findUnique: vi.fn() } } }));

import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { GET } from "@/app/(app)/lists/[id]/export/route";

const me = { id: "u1", householdId: "h1", role: "MEMBER", household: { id: "h1", deletedAt: null } };
const item = (text: string, over: object = {}) => ({ text, quantity: null, notes: null, url: null, checked: false, ...over });
const list = (over: object = {}) => ({
  id: "l1",
  name: "Groceries",
  householdId: "h1",
  kind: "STANDARD",
  ownerUserId: "u1",
  sharedWithHousehold: false,
  shares: [],
  items: [item("Milk"), item("Eggs", { checked: true })],
  ...over,
});
const get = (id = "l1") => GET(new Request(`http://localhost/lists/${id}/export`), { params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getSessionUser).mockResolvedValue(me as any);
  vi.mocked(prisma.list.findUnique).mockResolvedValue(list() as any);
});

describe("GET /lists/[id]/export", () => {
  it("downloads the list's items in order, with a date-stamped name", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("Content-Disposition")).toBe('attachment; filename="groceries-2026-11-25.csv"');
    expect(await res.text()).toBe("text,quantity,notes,url,checked,position\r\nMilk,,,,false,1\r\nEggs,,,,true,2");
    expect(vi.mocked(prisma.list.findUnique).mock.calls[0][0]).toMatchObject({
      where: { id: "l1" },
      include: { items: { orderBy: { position: "asc" } } },
    });
  });

  it.each(["GROCERY", "TODO"])("exports the household's own %s list", async (kind) => {
    vi.mocked(prisma.list.findUnique).mockResolvedValue(list({ kind, ownerUserId: null }) as any);
    expect((await get()).status).toBe(200);
  });

  it("lets someone the list is shared with (even view-only) export it", async () => {
    vi.mocked(prisma.list.findUnique).mockResolvedValue(list({ householdId: "h2", ownerUserId: "u9", shares: [{ userId: "u1", canEdit: false }] }) as any);
    expect((await get()).status).toBe(200);
  });

  it("is not found for a list the person can't see, or one that doesn't exist", async () => {
    vi.mocked(prisma.list.findUnique).mockResolvedValue(list({ householdId: "h2", ownerUserId: "u9" }) as any);
    expect((await get()).status).toBe(404);
    vi.mocked(prisma.list.findUnique).mockResolvedValue(list({ kind: "TODO", householdId: "h2", ownerUserId: null }) as any);
    expect((await get()).status).toBe(404);
    vi.mocked(prisma.list.findUnique).mockResolvedValue(null);
    expect((await get("nope")).status).toBe(404);
  });

  it("refuses a signed-out visitor, or one with no active household", async () => {
    vi.mocked(getSessionUser).mockResolvedValue(null);
    expect((await get()).status).toBe(401);
    vi.mocked(getSessionUser).mockResolvedValue({ ...me, householdId: null } as any);
    expect((await get()).status).toBe(401);
    vi.mocked(getSessionUser).mockResolvedValue({ ...me, household: null } as any);
    expect((await get()).status).toBe(401);
    vi.mocked(getSessionUser).mockResolvedValue({ ...me, household: { id: "h1", deletedAt: new Date() } } as any);
    expect((await get()).status).toBe(401);
    expect(prisma.list.findUnique).not.toHaveBeenCalled();
  });
});
