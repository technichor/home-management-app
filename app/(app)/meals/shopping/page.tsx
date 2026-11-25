import { pageHouseholdId } from "@/lib/auth";
import { loadShopping } from "@/lib/shopping";
import ShoppingList from "./ShoppingList";

export default async function ShoppingPage() {
  const householdId = await pageHouseholdId();
  const { listId, items } = await loadShopping(householdId);
  return <ShoppingList items={items} variant="page" exportHref={`/lists/${listId}/export`} />;
}
