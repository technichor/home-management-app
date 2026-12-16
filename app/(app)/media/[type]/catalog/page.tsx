import { renderBrowse, type BrowsePageProps } from "../browse";

/** Edit media → Catalog: the whole catalog, with an ownership control and a list button on every item. */
export default async function MediaCatalogPage(props: BrowsePageProps) {
  return renderBrowse("all", props, true);
}
