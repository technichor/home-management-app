import { renderBrowse, type BrowsePageProps } from "../browse";

/** My collection: what the household owns. */
export default async function MediaCollectionPage(props: BrowsePageProps) {
  return renderBrowse("collection", props);
}
