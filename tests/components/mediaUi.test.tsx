// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "antd";

const router = { push: vi.fn(), refresh: vi.fn() };
let pathname = "/media/movies/catalog";
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => pathname }));
vi.mock("@/app/(app)/account/mediaActions", () => ({ enableMediaAction: vi.fn(), disableMediaAction: vi.fn() }));

import MediaOptInCard from "@/components/MediaOptInCard";
import MediaNav from "@/components/MediaNav";
import { disableMediaAction, enableMediaAction } from "@/app/(app)/account/mediaActions";

beforeEach(() => {
  vi.clearAllMocks();
  pathname = "/media/movies/catalog";
});

const card = (enabled: boolean) =>
  render(
    <App>
      <MediaOptInCard enabled={enabled} categories={["Movies"]} />
    </App>
  );

describe("MediaOptInCard", () => {
  it("while off, says what Media is and turns it on, then opens the welcome", async () => {
    vi.mocked(enableMediaAction).mockResolvedValue({ ok: true });
    card(false);
    expect(screen.getByText(/Rank movies by what you like/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Turn on Media" }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/media/welcome"));
  });

  it("says why it couldn't be turned on, and stays put", async () => {
    vi.mocked(enableMediaAction).mockResolvedValue({ ok: false, error: "Something went wrong" });
    card(false);
    await userEvent.click(screen.getByRole("button", { name: "Turn on Media" }));
    expect(await screen.findByText("Something went wrong")).toBeInTheDocument();
    expect(router.push).not.toHaveBeenCalled();
  });

  it("while on, turns it off after a confirmation that the data is kept", async () => {
    vi.mocked(disableMediaAction).mockResolvedValue({ ok: true });
    card(true);
    expect(screen.getByText(/Media is on for you/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Turn Media off" }));
    expect(await screen.findByText(/Your rankings and lists are kept for when you turn it on again/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Turn off" }));
    await waitFor(() => expect(disableMediaAction).toHaveBeenCalled());
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
  });

  it("says why it couldn't be turned off", async () => {
    vi.mocked(disableMediaAction).mockResolvedValue({ ok: false, error: "Try again" });
    card(true);
    await userEvent.click(screen.getByRole("button", { name: "Turn Media off" }));
    await userEvent.click(await screen.findByRole("button", { name: "Turn off" }));
    expect(await screen.findByText("Try again")).toBeInTheDocument();
    expect(router.refresh).not.toHaveBeenCalled();
  });
});

describe("MediaNav", () => {
  it("shows the category's sections, marking the current one", () => {
    render(<MediaNav slug="movies" categories={[{ slug: "movies", label: "Movies" }]} />);
    const links = screen.getAllByRole("link");
    expect(links.map((l) => l.textContent)).toEqual(["Catalog", "Rank", "My lists", "Import/Export"]);
    expect(links.map((l) => l.getAttribute("href"))).toEqual([
      "/media/movies/catalog",
      "/media/movies/rank",
      "/media/movies/lists",
      "/media/movies/import-export",
    ]);
    expect(screen.getByRole("link", { name: "Catalog" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Rank" })).not.toHaveAttribute("aria-current");
  });

  it("marks a section as current on its inner pages too", () => {
    pathname = "/media/movies/rank/compare";
    render(<MediaNav slug="movies" categories={[{ slug: "movies", label: "Movies" }]} />);
    expect(screen.getByRole("link", { name: "Rank" })).toHaveAttribute("aria-current", "page");
  });

  it("hides the category switcher while there is one category, and shows it once there are more", () => {
    const { unmount } = render(<MediaNav slug="movies" categories={[{ slug: "movies", label: "Movies" }]} />);
    expect(screen.queryByRole("navigation", { name: "Media categories" })).toBeNull();
    unmount();
    render(
      <MediaNav
        slug="tv"
        categories={[
          { slug: "movies", label: "Movies" },
          { slug: "tv", label: "TV" },
        ]}
      />
    );
    expect(screen.getByRole("link", { name: "TV" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Movies" })).not.toHaveAttribute("aria-current");
    expect(screen.getByRole("link", { name: "Catalog" })).toHaveAttribute("href", "/media/tv/catalog");
  });
});
