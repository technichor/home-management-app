import { renderBrowse, type BrowsePageProps } from "../browse";

/** My favorites: what I've ranked, in my order. */
export default async function MediaFavoritesPage(props: BrowsePageProps) {
  return renderBrowse("favorites", props);
}
