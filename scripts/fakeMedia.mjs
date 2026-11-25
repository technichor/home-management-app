// A stand-in for TMDB and OMDb for the browser tests, so the movie catalog can be seeded without real keys. A fixed set
// of 60 most-voted movies (3 pages of 20): the first is Heat (TMDB 949), the rest "Movie 2" to "Movie 60". Each has an
// IMDb id ("tt" + its TMDB id) and critic scores. TMDB id 5000 ("Extra Film") exists but isn't in the top list, for
// "add by id". OMDb is served under /omdb/.
import { createServer } from "node:http";

const movie = (n) =>
  n === 1
    ? { id: 949, title: "Heat", release_date: "1995-12-15", vote_average: 7.9, genre_ids: [28, 80] }
    : { id: 1000 + n, title: `Movie ${n}`, release_date: `${1960 + (n % 60)}-06-01`, vote_average: 6 + (n % 30) / 10, genre_ids: [18] };
const TOP = Array.from({ length: 60 }, (_, i) => ({ ...movie(i + 1), poster_path: null, vote_count: 100_000 - i * 100 }));
const EXTRA = { id: 5000, title: "Extra Film", release_date: "2001-03-03", vote_average: 6.5, vote_count: 50, genre_ids: [18], poster_path: null };
const GENRES = [
  { id: 18, name: "Drama" },
  { id: 28, name: "Action" },
  { id: 80, name: "Crime" },
];

export function startFakeMedia(port) {
  const server = createServer((req, res) => {
    const url = new URL(req.url, `http://localhost:${port}`);
    const send = (status, body) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };
    const path = url.pathname;
    if (path.startsWith("/3/")) {
      if (req.headers.authorization !== "Bearer e2e-tmdb") return send(401, { status_message: "Invalid API key" });
      if (path === "/3/genre/movie/list") return send(200, { genres: GENRES });
      if (path === "/3/discover/movie") {
        const page = Number(url.searchParams.get("page") ?? 1);
        return send(200, { page, results: TOP.slice((page - 1) * 20, page * 20), total_pages: 3, total_results: TOP.length });
      }
      const m = path.match(/^\/3\/movie\/(\d+)$/);
      const found = m && [...TOP, EXTRA].find((x) => x.id === Number(m[1]));
      if (found) {
        return send(200, { ...found, genres: GENRES.filter((g) => found.genre_ids.includes(g.id)), imdb_id: `tt${found.id}`, runtime: found.id === 949 ? 170 : 100 + (found.id % 40) });
      }
      return send(404, { status_message: "The resource you requested could not be found." });
    }
    if (path === "/omdb/") {
      if (url.searchParams.get("apikey") !== "e2e-omdb") return send(401, { Response: "False", Error: "Invalid API key!" });
      const id = Number((url.searchParams.get("i") ?? "").replace(/^tt/, ""));
      if (id === 949) return send(200, { Response: "True", Ratings: [{ Source: "Rotten Tomatoes", Value: "88%" }], Metascore: "76", imdbRating: "8.3" });
      if (!id) return send(200, { Response: "False", Error: "Incorrect IMDb ID." });
      return send(200, { Response: "True", Ratings: [{ Source: "Rotten Tomatoes", Value: `${40 + (id % 60)}%` }], Metascore: "N/A", imdbRating: "7.0" });
    }
    send(404, {});
  });
  return new Promise((resolve) => server.listen(port, () => resolve(server)));
}
