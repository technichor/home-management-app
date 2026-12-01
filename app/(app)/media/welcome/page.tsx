import Link from "next/link";
import { Button } from "antd";
import { enabledMediaTypes } from "@/lib/media/types";

/** Shown once Media is turned on: what it does, and where to start. */
export default function MediaWelcomePage() {
  const first = enabledMediaTypes()[0];
  return (
    <div className="media-welcome">
      <h2>Welcome to Media</h2>
      <p>Media is yours alone until you share something from it. Here&apos;s what it does:</p>
      <ul>
        <li>
          <strong>Rank</strong> {first.plural}: sort each one into Love it, Like it, It&apos;s fine, Not for me or Haven&apos;t
          seen, then drag them into order on your ranking board. Your ranking is private.
        </li>
        <li>
          <strong>Lists</strong> such as &ldquo;My top 100&rdquo; or &ldquo;Movie night&rdquo;, which you can share like any other list.
        </li>
        <li>
          <strong>Ownership</strong>: mark which {first.plural} the household owns, on disc or digitally. Everyone in the
          household who uses Media sees the same.
        </li>
      </ul>
      <Link href={`/media/${first.slug}/rank/sort`}>
        <Button type="primary" size="large">
          Start ranking {first.plural}
        </Button>
      </Link>
    </div>
  );
}
