import { renderBrowse, type BrowsePageProps } from "../browse";

/** My wish list: what I love, like or want that the household doesn't own. */
export default async function MediaWishListPage(props: BrowsePageProps) {
  return renderBrowse("wishlist", props);
}
