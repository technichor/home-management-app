import { pageMediaMember } from "@/lib/media/access";

// Everything under /media is for people who have turned Media on (lib/media/access.ts); anyone else goes to Account.
export default async function MediaLayout({ children }: { children: React.ReactNode }) {
  await pageMediaMember();
  return children;
}
