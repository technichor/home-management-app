import { describe, it, expect } from "vitest";
import { catalogScore, NON_ENGLISH, NO_BOX_OFFICE } from "@/lib/media/catalogScore";

const movie = (over: Partial<Parameters<typeof catalogScore>[0]> = {}) => ({ imdbVotes: 100_000, boxOffice: 100_000_000, originalLanguage: "en", year: 2026, ...over });

describe("catalogScore", () => {
  it("is null without an IMDb vote count", () => {
    expect(catalogScore(movie({ imdbVotes: null }), 2030)).toBeNull();
  });

  it("combines votes and box office as a geometric mean, the box office in thousands of dollars", () => {
    // 2026 seen from 2030: no recency boost; four years of 3% inflation.
    expect(catalogScore(movie(), 2030)).toBeCloseTo(Math.sqrt(100_000 * 100_000 * 1.03 ** 4), 6);
  });

  it("inflates at most INFLATION_YEARS", () => {
    expect(catalogScore(movie({ year: 1915, boxOffice: 1_000_000 }), 2026)).toBeCloseTo(Math.sqrt(100_000 * 1000 * 1.03 ** 30), 6);
  });

  it("boosts this year's votes and doesn't inflate this year's dollars", () => {
    expect(catalogScore(movie(), 2026)).toBeCloseTo(Math.sqrt(250_000 * 100_000), 6);
  });

  it("treats an undated movie as current for inflation and unboosted", () => {
    expect(catalogScore(movie({ year: null }), 2030)).toBeCloseTo(100_000, 6);
  });

  it("uses votes alone, scaled down, without a box office figure (none, or not fetched yet)", () => {
    expect(catalogScore(movie({ boxOffice: 0 }), 2030)).toBeCloseTo(100_000 * Math.sqrt(NO_BOX_OFFICE), 6);
    expect(catalogScore(movie({ boxOffice: null }), 2030)).toBeCloseTo(100_000 * Math.sqrt(NO_BOX_OFFICE), 6);
  });

  it("counts a film not originally in English less; an unknown language counts in full", () => {
    const en = catalogScore(movie(), 2030) as number;
    expect(catalogScore(movie({ originalLanguage: "zh" }), 2030)).toBeCloseTo(en * NON_ENGLISH, 6);
    expect(catalogScore(movie({ originalLanguage: null }), 2030)).toBeCloseTo(en, 6);
  });

  it("ranks a big sequel that few rate above a cult film with more votes but little box office", () => {
    const sequel = catalogScore(movie({ imdbVotes: 30_000, boxOffice: 250_000_000, year: 1996 }), 2026) as number;
    const cult = catalogScore(movie({ imdbVotes: 60_000, boxOffice: 2_000_000, year: 1996 }), 2026) as number;
    expect(sequel).toBeGreaterThan(cult);
  });
});
