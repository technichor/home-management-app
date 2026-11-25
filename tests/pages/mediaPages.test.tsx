// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("next/navigation", () => ({
  usePathname: () => "/media/movies/catalog",
  notFound: vi.fn(() => {
    throw new Error("NOT_FOUND");
  }),
  redirect: vi.fn((to: string) => {
    throw new Error(`REDIRECT:${to}`);
  }),
}));
vi.mock("@/lib/media/access", () => ({ pageMediaMember: vi.fn(async () => ({ id: "u1", householdId: "h1" })) }));

import { pageMediaMember } from "@/lib/media/access";
import MediaLayout from "@/app/(app)/media/layout";
import MediaPage from "@/app/(app)/media/page";
import MediaWelcomePage from "@/app/(app)/media/welcome/page";
import MediaTypeLayout from "@/app/(app)/media/[type]/layout";
import MediaTypePage from "@/app/(app)/media/[type]/page";
import MediaCatalogPage from "@/app/(app)/media/[type]/catalog/page";
import MediaRankPage from "@/app/(app)/media/[type]/rank/page";
import MediaListsPage from "@/app/(app)/media/[type]/lists/page";
import MediaImportExportPage from "@/app/(app)/media/[type]/import-export/page";

const movies = () => Promise.resolve({ type: "movies" });

beforeEach(() => vi.clearAllMocks());

describe("Media pages", () => {
  it("are all behind the opt-in", async () => {
    render(await MediaLayout({ children: <p>inside</p> }));
    expect(pageMediaMember).toHaveBeenCalled();
    expect(screen.getByText("inside")).toBeInTheDocument();
    vi.mocked(pageMediaMember).mockRejectedValueOnce(new Error("REDIRECT:/account#media"));
    await expect(MediaLayout({ children: null })).rejects.toThrow("REDIRECT:/account#media");
  });

  it("/media opens the first category, and a category opens on its catalog", async () => {
    expect(() => MediaPage()).toThrow("REDIRECT:/media/movies");
    await expect(MediaTypePage({ params: movies() })).rejects.toThrow("REDIRECT:/media/movies/catalog");
  });

  it("the welcome says what Media does and starts ranking movies", () => {
    render(<MediaWelcomePage />);
    expect(screen.getByRole("heading", { name: "Welcome to Media" })).toBeInTheDocument();
    expect(screen.getByText(/Which do you like more\?/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Start ranking movies" })).toHaveAttribute("href", "/media/movies/rank");
  });

  it("a category's layout shows its sections; an unknown category is a 404", async () => {
    render(await MediaTypeLayout({ children: <p>body</p>, params: movies() }));
    expect(screen.getByRole("link", { name: "Catalog" })).toHaveAttribute("href", "/media/movies/catalog");
    expect(screen.getByText("body")).toBeInTheDocument();
    await expect(MediaTypeLayout({ children: null, params: Promise.resolve({ type: "tv" }) })).rejects.toThrow("NOT_FOUND");
  });

  it.each([
    ["Catalog", MediaCatalogPage],
    ["Rank", MediaRankPage],
    ["My lists", MediaListsPage],
    ["Import/Export", MediaImportExportPage],
  ])("%s has a page for movies, and is a 404 for an unknown category", async (title, Page) => {
    render(await Page({ params: movies() }));
    expect(screen.getByRole("heading", { name: `Movies: ${title}` })).toBeInTheDocument();
    await expect(Page({ params: Promise.resolve({ type: "nope" }) })).rejects.toThrow("NOT_FOUND");
  });
});
