import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { omdbConfigured, omdbScores, parseScore } from "@/lib/media/omdb";

const fetchMock = vi.fn();
const answer = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body });

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
  vi.stubEnv("OMDB_API_KEY", "key");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("parseScore", () => {
  it("reads percentages, plain numbers and out-of scores; N/A and blanks are no score", () => {
    expect(parseScore("88%")).toBe(88);
    expect(parseScore("76")).toBe(76);
    expect(parseScore("8.3")).toBe(8.3);
    expect(parseScore("76/100")).toBe(76);
    expect(parseScore("N/A")).toBeNull();
    expect(parseScore("")).toBeNull();
    expect(parseScore(undefined)).toBeNull();
    expect(parseScore("great")).toBeNull();
  });
});

describe("omdbScores", () => {
  it("is set up only with a key", () => {
    expect(omdbConfigured()).toBe(true);
    vi.stubEnv("OMDB_API_KEY", "");
    expect(omdbConfigured()).toBe(false);
  });

  it("looks a movie up by IMDb id with the key and reads RT, Metascore and IMDb", async () => {
    delete process.env.OMDB_API;
    fetchMock.mockResolvedValue(
      answer({ Response: "True", Ratings: [{ Source: "Internet Movie Database", Value: "8.3/10" }, { Source: "Rotten Tomatoes", Value: "88%" }], Metascore: "76", imdbRating: "8.3" })
    );
    expect(await omdbScores("tt0113277")).toEqual({ rtCriticScore: 88, metascore: 76, imdbRating: 8.3 });
    const url = new URL(String(fetchMock.mock.calls[0][0]));
    expect(url.origin).toBe("https://www.omdbapi.com");
    expect(url.searchParams.get("apikey")).toBe("key");
    expect(url.searchParams.get("i")).toBe("tt0113277");
  });

  it("can be pointed at a stand-in, and copes with a movie with no ratings at all", async () => {
    vi.stubEnv("OMDB_API", "http://localhost:9998/");
    fetchMock.mockResolvedValue(answer({ Response: "True", Metascore: "N/A", imdbRating: "N/A" }));
    expect(await omdbScores("tt1")).toEqual({ rtCriticScore: null, metascore: null, imdbRating: null });
    expect(new URL(String(fetchMock.mock.calls[0][0])).origin).toBe("http://localhost:9998");
  });

  it("gives no scores for a movie OMDb doesn't know", async () => {
    fetchMock.mockResolvedValue(answer({ Response: "False", Error: "Incorrect IMDb ID." }));
    expect(await omdbScores("tt0")).toEqual({ rtCriticScore: null, metascore: null, imdbRating: null });
    fetchMock.mockResolvedValue(answer({ Response: "False" }));
    expect(await omdbScores("tt0")).toEqual({ rtCriticScore: null, metascore: null, imdbRating: null });
  });

  it("says when the day's limit is reached", async () => {
    fetchMock.mockResolvedValue(answer({ Response: "False", Error: "Request limit reached!" }, 401));
    expect(await omdbScores("tt1")).toBe("LIMIT");
  });

  it("says what went wrong: no key, a refused key, an unreadable answer, or no connection", async () => {
    vi.stubEnv("OMDB_API_KEY", "");
    await expect(omdbScores("tt1")).rejects.toThrow("OMDb isn't set up: OMDB_API_KEY is missing");
    vi.stubEnv("OMDB_API_KEY", "key");
    fetchMock.mockResolvedValueOnce(answer({ Response: "False", Error: "Invalid API key!" }, 401));
    await expect(omdbScores("tt1")).rejects.toThrow("OMDb refused the key (check OMDB_API_KEY)");
    fetchMock.mockResolvedValueOnce({ ok: false, status: 502, json: async () => Promise.reject(new Error("not json")) });
    await expect(omdbScores("tt1")).rejects.toThrow("OMDb answered 502");
    fetchMock.mockRejectedValueOnce(new Error("down"));
    await expect(omdbScores("tt1")).rejects.toThrow("OMDb couldn't be reached");
  });
});
