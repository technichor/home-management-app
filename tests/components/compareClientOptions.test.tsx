// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "antd";
import CompareClient, { type CompareItem } from "@/components/CompareClient";

// The options Media uses: its own question and cards, keys, "haven't seen" and focus modes. (The basics are in
// CompareClient.test.tsx.)
const item = (n: number, over: Partial<CompareItem> = {}): CompareItem => ({ id: `i${n}`, text: `Item ${n}`, detail: null, rating: 1500, comparisonCount: 0, ...over });
const compare = vi.fn();
const dismiss = vi.fn();
type Props = React.ComponentProps<typeof CompareClient<CompareItem>>;
const setup = (over: Partial<Props> = {}) =>
  render(
    <App>
      <CompareClient items={[item(1), item(2), item(3)]} compare={compare} backHref="/x" keyboard question="Which do you like more?" sortedNoun="ranking" {...over} />
    </App>
  );
const shown = () => [...document.querySelectorAll(".compare-card")].map((c) => c.textContent);

beforeEach(() => {
  vi.clearAllMocks();
  compare.mockResolvedValue({ ok: true, a: 1516, b: 1484 });
});

describe("CompareClient's options", () => {
  it("asks its own question, and says the ranking is re-sorted", () => {
    setup();
    expect(screen.getByRole("heading", { name: "Which do you like more?" })).toBeInTheDocument();
    expect(screen.getByText("You can stop at any time. The ranking is re-sorted after every answer.")).toBeInTheDocument();
  });

  it.each([
    ["ArrowLeft", "A"],
    ["ArrowRight", "B"],
    ["ArrowDown", "EQUAL"],
  ])("%s answers %s", async (key, outcome) => {
    setup();
    fireEvent.keyDown(window, { key });
    await waitFor(() => expect(compare).toHaveBeenCalledWith(expect.any(String), expect.any(String), outcome));
  });

  it("S skips the pair without saving; other keys, keys while typing and keys while saving do nothing", async () => {
    setup({ items: [item(1), item(2), item(3), item(4)] });
    const before = shown();
    fireEvent.keyDown(window, { key: "S" });
    await waitFor(() => expect(shown()).not.toEqual(before));
    fireEvent.keyDown(window, { key: "s" });
    fireEvent.keyDown(window, { key: "q" });
    const input = document.createElement("input");
    document.body.appendChild(input);
    fireEvent.keyDown(input, { key: "ArrowLeft" });
    expect(compare).not.toHaveBeenCalled();

    let release!: () => void;
    compare.mockImplementationOnce(() => new Promise((r) => (release = () => r({ ok: true, a: 1, b: 2 }))));
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    await waitFor(() => expect(screen.getByRole("button", { name: "About equal" })).toBeDisabled());
    fireEvent.keyDown(window, { key: "ArrowRight" });
    release();
    await waitFor(() => expect(screen.getByRole("button", { name: "About equal" })).toBeEnabled());
    expect(compare).toHaveBeenCalledTimes(1);
  });

  it("without keyboard on, keys do nothing", () => {
    setup({ keyboard: false });
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(compare).not.toHaveBeenCalled();
    expect(screen.queryByText(/Keys:/)).toBeNull();
  });

  it("draws its own cards", () => {
    setup({ renderCard: (i) => <span className="custom">Custom {i.text}</span> });
    expect(document.querySelectorAll(".custom")).toHaveLength(2);
  });

  it("an item can leave the comparison (recording none); with too few left, it says so", async () => {
    dismiss.mockResolvedValueOnce({ ok: false, error: "Couldn't skip it" }).mockResolvedValue({ ok: true });
    setup({ items: [item(1), item(2)], dismiss: { label: "Haven't seen this one", run: dismiss } });
    await userEvent.click(screen.getAllByRole("button", { name: "Haven't seen this one" })[0]);
    expect(await screen.findByText("Couldn't skip it")).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole("button", { name: "Haven't seen this one" })[0]);
    expect(await screen.findByText("Prioritizing needs at least two unchecked items.")).toBeInTheDocument();
    expect(compare).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(compare).not.toHaveBeenCalled();
  });

  it("focus modes narrow the pairs, and say so when there aren't enough in one", async () => {
    const items = [item(1, { rating: 1600 }), item(2, { rating: 1550 }), item(3, { rating: 1400 })];
    setup({
      items,
      emptyText: "Not enough to compare",
      focusModes: [
        { key: "all", label: "All", select: (all) => all },
        { key: "top", label: "Top 2", select: (all) => [...all].sort((a, b) => b.rating - a.rating).slice(0, 2) },
        { key: "one", label: "Just one", select: (all) => all.slice(0, 1) },
      ],
    });
    await userEvent.click(screen.getByText("Top 2"));
    expect(shown().sort()).toEqual(["Item 1", "Item 2"]);
    await userEvent.click(screen.getByText("Just one"));
    expect(screen.getByText("Not enough to compare")).toBeInTheDocument();
    await userEvent.click(screen.getByText("All"));
    expect(shown()).toHaveLength(2);
  });
});
