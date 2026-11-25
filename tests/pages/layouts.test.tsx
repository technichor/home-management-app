// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({
  usePathname: () => "/contacts",
  useRouter: () => ({ push: vi.fn() }),
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
  notFound: vi.fn(() => {
    throw new Error("NOT_FOUND");
  }),
}));
vi.mock("@/lib/auth", async (orig) => {
  // The layout reads the per-render currentUser; it is the same lookup as getSessionUser, which the tests control.
  const getSessionUser = vi.fn();
  return { ...(await orig<typeof import("@/lib/auth")>()), getSessionUser, currentUser: () => getSessionUser() };
});
vi.mock("@ant-design/nextjs-registry", () => ({
  AntdRegistry: ({ children }: any) => <>{children}</>,
}));
vi.mock("@/app/(app)/contacts/import/ImportClient", () => ({
  default: () => <div>import client</div>,
}));
vi.mock("@/app/login/actions", () => ({ logoutAction: vi.fn() }));
const cookieValue = vi.hoisted(() => ({ scheme: undefined as string | undefined }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (name === "scheme" && cookieValue.scheme ? { value: cookieValue.scheme } : undefined) }),
}));
vi.mock("next/font/google", () => ({ Outfit: () => ({ variable: "font-outfit" }) }));
vi.mock("@/lib/messaging", () => ({ totalUnread: vi.fn().mockResolvedValue(0) }));
vi.mock("@/lib/media/access", () => ({ mediaEnabledFor: vi.fn().mockResolvedValue(false) }));

import { getSessionUser } from "@/lib/auth";
import { totalUnread } from "@/lib/messaging";
import { mediaEnabledFor } from "@/lib/media/access";
import RootLayout, { metadata, viewport } from "@/app/layout";
import RootPage from "@/app/page";
import AppLayout from "@/app/(app)/layout";
import ContactsLayout from "@/app/(app)/contacts/layout";
import ListsLayout from "@/app/(app)/lists/layout";
import MealsLayout from "@/app/(app)/meals/layout";
import ImportPage from "@/app/(app)/contacts/import/page";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("RootLayout", () => {
  it("wraps children in an html document", async () => {
    const html = renderToStaticMarkup(await RootLayout({ children: <p>hello</p> }));
    expect(html).toContain('<html lang="en" data-theme="light" class="font-outfit">');
    expect(html).toContain("<p>hello</p>");
    expect(html).toContain("--accent:#0F7A3D");
    expect(html).toContain("prefers-color-scheme: dark");
    expect(html).toContain('document.cookie=\"tz=\"'); // the browser's time zone, for "today" (lib/today.ts)
  });

  it("starts in dark when the saved scheme cookie says so", async () => {
    cookieValue.scheme = "dark";
    const html = renderToStaticMarkup(await RootLayout({ children: <p>hello</p> }));
    cookieValue.scheme = undefined;
    expect(html).toContain('data-theme="dark"');
    expect(metadata.title).toBe("Domata");
    expect(metadata.description).toBe("Your family's home directory");
  });

  it("points at the brand's icons, manifest and link-preview image", () => {
    expect(metadata.icons).toEqual({
      icon: [
        { url: "/favicon.ico", sizes: "48x48" },
        { url: "/favicon.svg", type: "image/svg+xml" },
      ],
      apple: "/apple-touch-icon.png",
    });
    expect(metadata.manifest).toBe("/site.webmanifest");
    expect(metadata.openGraph?.images).toEqual([{ url: "/og-image.png", width: 1200, height: 630 }]);
    expect(viewport.themeColor).toEqual([
      { media: "(prefers-color-scheme: light)", color: "#F3F1EE" },
      { media: "(prefers-color-scheme: dark)", color: "#26262B" },
    ]);
  });
});

describe("RootPage", () => {
  it("redirects a signed-in user with a household to their contacts", async () => {
    vi.mocked(getSessionUser).mockResolvedValue({ id: "u1", household: { deletedAt: null } } as any);
    await expect(RootPage()).rejects.toThrow("REDIRECT:/home");
  });

  it("sends a signed-in user without a household to onboarding", async () => {
    vi.mocked(getSessionUser).mockResolvedValue({ id: "u1", household: null } as any);
    await expect(RootPage()).rejects.toThrow("REDIRECT:/onboarding");
  });

  it("offers login and signup to a visitor with no session", async () => {
    vi.mocked(getSessionUser).mockResolvedValue(null);
    render(await RootPage());
    expect(screen.getByRole("link", { name: "Log in" })).toHaveAttribute("href", "/login");
    expect(screen.getByRole("link", { name: "Create an account" })).toHaveAttribute("href", "/signup");
    expect(screen.getByRole("heading", { level: 1, name: "Domata" })).toBeInTheDocument();
  });
});

describe("AppLayout", () => {
  const household = { id: "h1", displayName: "The Smiths", deletedAt: null };

  it("sends a signed-out visitor to log in", async () => {
    vi.mocked(getSessionUser).mockResolvedValue(null);
    await expect(AppLayout({ children: null })).rejects.toThrow("REDIRECT:/login");
  });

  it("sends a user with no household, or a deleted one, to onboarding", async () => {
    vi.mocked(getSessionUser).mockResolvedValue({ id: "u", household: null } as any);
    await expect(AppLayout({ children: null })).rejects.toThrow("REDIRECT:/onboarding");
    vi.mocked(getSessionUser).mockResolvedValue({ id: "u", household: { ...household, deletedAt: new Date() } } as any);
    await expect(AppLayout({ children: null })).rejects.toThrow("REDIRECT:/onboarding");
  });

  it("shows the Admin link to a superuser and not to anyone else", async () => {
    vi.mocked(getSessionUser).mockResolvedValue({ id: "u", household, isSuperuser: true } as any);
    const { unmount } = render(await AppLayout({ children: null }));
    expect(screen.getAllByRole("link", { name: "Admin" }).length).toBeGreaterThan(0);
    unmount();
    vi.mocked(getSessionUser).mockResolvedValue({ id: "u", household, isSuperuser: false } as any);
    render(await AppLayout({ children: null }));
    expect(screen.queryByRole("link", { name: "Admin" })).toBeNull();
  });

  it("shows the user's unread message count on the nav", async () => {
    vi.mocked(getSessionUser).mockResolvedValue({ id: "u9", household } as any);
    vi.mocked(totalUnread).mockResolvedValueOnce(4);
    render(await AppLayout({ children: null }));
    expect(totalUnread).toHaveBeenCalledWith("u9");
    expect(screen.getAllByLabelText("4 unread messages").length).toBeGreaterThan(0);
  });

  it("shows Media in the nav only to someone who has turned it on", async () => {
    vi.mocked(getSessionUser).mockResolvedValue({ id: "u7", household } as any);
    const { unmount } = render(await AppLayout({ children: null }));
    expect(mediaEnabledFor).toHaveBeenCalledWith("u7");
    expect(screen.queryByRole("link", { name: "Media" })).toBeNull();
    unmount();
    vi.mocked(mediaEnabledFor).mockResolvedValueOnce(true);
    render(await AppLayout({ children: null }));
    expect(screen.getAllByRole("link", { name: "Media" })[0]).toHaveAttribute("href", "/media");
  });

  it("renders the nav and children for a member", async () => {
    vi.mocked(getSessionUser).mockResolvedValue({ id: "u", household } as any);
    render(await AppLayout({ children: <p>page body</p> }));
    expect(screen.getAllByText("The Smiths").length).toBeGreaterThan(0);
    expect(screen.getByText("page body")).toBeInTheDocument();
  });
});

describe("small layouts and pages", () => {
  it("ContactsLayout renders the contacts nav above its children", async () => {
    render(await ContactsLayout({ children: <p>kids</p> }));
    expect(screen.getByRole("link", { name: "People" })).toBeInTheDocument();
    expect(screen.getByText("kids")).toBeInTheDocument();
  });

  it("MealsLayout renders the meals nav above its children", () => {
    render(<MealsLayout><p>kids</p></MealsLayout>);
    expect(screen.getByRole("link", { name: "Planner" })).toBeInTheDocument();
    expect(screen.getByText("kids")).toBeInTheDocument();
  });

  it("ListsLayout renders the lists nav above its children", async () => {
    render(await ListsLayout({ children: <p>kids</p> }));
    expect(screen.getByRole("link", { name: "Archived" })).toBeInTheDocument();
    expect(screen.getByText("kids")).toBeInTheDocument();
  });

  it("ImportPage renders the import client", async () => {
    render(await ImportPage());
    expect(screen.getByText("import client")).toBeInTheDocument();
  });
});
