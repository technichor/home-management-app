import { renderBrowse, type BrowsePageProps } from "../browse";

/** Every item in the category's catalog. */
export default async function MediaAllPage(props: BrowsePageProps) {
  return renderBrowse("all", props);
}
