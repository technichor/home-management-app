// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within, waitFor } from "@testing-library/react";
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
  const one = [{ slug: "movies", label: "Movies" }];

  it("shows the views and my lists, marking the current one, with a way into Edit media", () => {
    pathname = "/media/movies/favorites";
    render(<MediaNav slug="movies" plural="movies" categories={one} />);
    const nav = screen.getByRole("navigation", { name: "Section" });
    const links = within(nav).getAllByRole("link");
    expect(links.map((l) => l.textContent)).toEqual(["My favorites", "My collection", "My wish list", "All movies", "My lists"]);
    expect(links.map((l) => l.getAttribute("href"))).toEqual([
      "/media/movies/favorites",
      "/media/movies/collection",
      "/media/movies/wishlist",
      "/media/movies/all",
      "/media/movies/lists",
    ]);
    expect(screen.getByRole("link", { name: "My favorites" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "My collection" })).not.toHaveAttribute("aria-current");
    expect(screen.getByRole("link", { name: /Edit media/ })).toHaveAttribute("href", "/media/movies/catalog");
  });

  it("in Edit media, shows its sections (current on inner pages too) and Done back to the views", () => {
    pathname = "/media/movies/rank/compare";
    render(<MediaNav slug="movies" plural="movies" categories={one} />);
    const nav = screen.getByRole("navigation", { name: "Edit media" });
    expect(within(nav).getAllByRole("link").map((l) => l.textContent)).toEqual(["Catalog", "Rank", "Import/Export"]);
    expect(screen.getByRole("link", { name: "Rank" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: /Done/ })).toHaveAttribute("href", "/media/movies/favorites");
    expect(screen.queryByRole("link", { name: /Edit media/ })).toBeNull();
  });

  it("hides the category switcher while there is one category, and shows it once there are more", () => {
    const { unmount } = render(<MediaNav slug="movies" plural="movies" categories={one} />);
    expect(screen.queryByRole("navigation", { name: "Media categories" })).toBeNull();
    unmount();
    render(
      <MediaNav
        slug="tv"
        plural="shows"
        categories={[
          { slug: "movies", label: "Movies" },
          { slug: "tv", label: "TV" },
        ]}
      />
    );
    expect(screen.getByRole("link", { name: "TV" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Movies" })).not.toHaveAttribute("aria-current");
    expect(screen.getByRole("link", { name: "All shows" })).toHaveAttribute("href", "/media/tv/all");
  });
});
