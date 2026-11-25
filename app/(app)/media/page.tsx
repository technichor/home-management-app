import { redirect } from "next/navigation";
import { enabledMediaTypes } from "@/lib/media/types";

/** /media opens the first category. */
export default function MediaPage() {
  redirect(`/media/${enabledMediaTypes()[0].slug}`);
}
