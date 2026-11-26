import { BotMessageSquare, Compass, Inbox, LayoutDashboard, PenLine, ScrollText, Settings, Users, type LucideIcon } from "lucide-react";

export type NavStatus = "live" | "planned";
/** `also` = other routes that belong to this section (they keep working; the section just stays highlighted). */
export type NavItem = { href: string; label: string; icon: LucideIcon; status: NavStatus; phase: number; blurb: string; also?: string[] };

export const NAV: NavItem[] = [
  { href: "/", label: "Home", icon: LayoutDashboard, status: "live", phase: 1, blurb: "Start here: research a contact and generate outreach." },
  { href: "/contacts", label: "Contacts", icon: Users, status: "live", phase: 2, blurb: "People and companies, campaigns and imports.", also: ["/prospects", "/companies", "/campaigns", "/import", "/duplicates"] },
  { href: "/outreach", label: "Outreach", icon: PenLine, status: "live", phase: 4, blurb: "Research, draft, edit and approve email and LinkedIn messages.", also: ["/research"] },
  { href: "/conversations", label: "Inbox", icon: Inbox, status: "planned", phase: 6, blurb: "Capture and classify replies. Not built yet." },
  { href: "/discovery", label: "Insights", icon: Compass, status: "planned", phase: 7, blurb: "What you are learning from conversations. Not built yet.", also: ["/analytics", "/experiments"] },
  { href: "/chat", label: "AI Chat", icon: BotMessageSquare, status: "planned", phase: 8, blurb: "Ask questions answered from your stored evidence. Not built yet." },
  { href: "/instructions", label: "AI Instructions", icon: ScrollText, status: "live", phase: 1, blurb: "Tell the AI about your product and how to write." },
  { href: "/settings", label: "Settings", icon: Settings, status: "live", phase: 1, blurb: "AI provider, senders and safety." },
];
export const matchesNav = (n: NavItem, path: string) => (n.href === "/" ? path === "/" : [n.href, ...(n.also ?? [])].some((h) => path === h || path.startsWith(`${h}/`)));
