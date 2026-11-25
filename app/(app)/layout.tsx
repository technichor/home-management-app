import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { totalUnread } from "@/lib/messaging";
import { mediaEnabledFor } from "@/lib/media/access";
import AppNav from "@/components/AppNav";
import { logoutAction } from "@/app/login/actions";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await currentUser();
  if (!user) redirect("/login");
  const household = user.household;
  if (!household || household.deletedAt) redirect("/onboarding");

  const [unreadMessages, mediaEnabled] = await Promise.all([totalUnread(user.id), mediaEnabledFor(user.id)]);

  return (
    <div className="app-shell">
      <AppNav householdName={household.displayName} isSuperuser={user.isSuperuser} mediaEnabled={mediaEnabled} unreadMessages={unreadMessages} logoutAction={logoutAction} />
      <main className="app-main">
        <div className="app-container">{children}</div>
      </main>
    </div>
  );
}
