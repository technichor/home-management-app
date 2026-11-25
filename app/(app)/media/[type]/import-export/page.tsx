import { pageMediaMember } from "@/lib/media/access";
import { pageMediaType } from "@/lib/media/pageType";
import { recentImports } from "@/lib/media/ownershipImport";
import ImportExportClient from "./ImportExportClient";

/** Household ownership by file: import (with a preview first), the exports, and the history of imports. */
export default async function MediaImportExportPage({ params }: { params: Promise<{ type: string }> }) {
  const def = await pageMediaType(params);
  const me = await pageMediaMember();
  return <ImportExportClient type={def.type} slug={def.slug} history={await recentImports(me.householdId, def)} />;
}
