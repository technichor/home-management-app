import Image from "next/image";
import { posterUrl } from "@/lib/media/tmdb";

/**
 * A poster at a fixed 2:3 shape, or a plain tile with the title when there is none. Served by TMDB at the size asked
 * for, so it isn't run through Next's image optimizer.
 */
export default function MediaPoster({ path, title, width = 120 }: { path: string | null; title: string; width?: number }) {
  const height = Math.round(width * 1.5);
  if (!path) {
    return (
      <div className="media-poster media-poster-empty" style={{ width, height }} aria-hidden>
        {title}
      </div>
    );
  }
  return <Image className="media-poster" src={posterUrl(path, width > 185 ? "w342" : "w185")} alt="" width={width} height={height} unoptimized loading="lazy" />;
}
