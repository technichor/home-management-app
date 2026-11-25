import { BankOutlined, CalendarOutlined, CheckSquareOutlined, CoffeeOutlined, ContactsOutlined, FileTextOutlined, HomeOutlined, MessageOutlined, PlayCircleOutlined, ToolOutlined, UnorderedListOutlined } from "@ant-design/icons";
import type { ReactNode } from "react";

export type NavModule = { key: string; label: string; href: string; icon: ReactNode; optIn?: boolean };

/**
 * The app's modules, in nav order. Add a module by adding one entry (and its pages under /<key>).
 * The first five show in the phone tab bar; any more appear under "More". An `optIn` module shows only to people who have
 * turned it on (Media, on the Account page).
 */
export const MODULES: NavModule[] = [
  { key: "home", label: "Home", href: "/home", icon: <HomeOutlined aria-hidden /> },
  { key: "todo", label: "To-do", href: "/todo", icon: <CheckSquareOutlined aria-hidden /> },
  { key: "lists", label: "Lists", href: "/lists", icon: <UnorderedListOutlined aria-hidden /> },
  { key: "media", label: "Media", href: "/media", icon: <PlayCircleOutlined aria-hidden />, optIn: true },
  { key: "messages", label: "Messages", href: "/messages", icon: <MessageOutlined aria-hidden /> },
  { key: "meals", label: "Meals", href: "/meals", icon: <CoffeeOutlined aria-hidden /> },
  { key: "contacts", label: "Contacts", href: "/contacts", icon: <ContactsOutlined aria-hidden /> },
  { key: "calendar", label: "Calendar", href: "/calendar", icon: <CalendarOutlined aria-hidden /> },
  { key: "maintenance", label: "Maintenance", href: "/maintenance", icon: <ToolOutlined aria-hidden /> },
  { key: "accounts", label: "Accounts", href: "/accounts", icon: <BankOutlined aria-hidden /> },
  { key: "documents", label: "Documents", href: "/documents", icon: <FileTextOutlined aria-hidden /> },
];

export const TAB_BAR_COUNT = 5;

/** The modules this person sees: every module, less the opt-in ones they haven't turned on. */
export const modulesFor = (optedIn: { media: boolean }) => MODULES.filter((m) => !m.optIn || optedIn[m.key as keyof typeof optedIn]);
