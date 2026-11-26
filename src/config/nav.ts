import { Megaphone, BarChart3, Beaker, BotMessageSquare, Building2, Compass, FlaskConical, LayoutDashboard, MessagesSquare, PenLine, ScrollText, Settings, Users, type LucideIcon } from "lucide-react";

export type NavStatus = "live" | "planned";
export type NavItem = { href: string; label: string; icon: LucideIcon; status: NavStatus; phase: number; blurb: string };

export const NAV: NavItem[] = [
  { href: "/", label: "Overview", icon: LayoutDashboard, status: "live", phase: 1, blurb: "Workspace status and setup progress." },
  { href: "/prospects", label: "Prospects", icon: Users, status: "live", phase: 2, blurb: "Prospect intelligence profiles, Quick Add, CSV import, duplicate detection, suppression." },
  { href: "/companies", label: "Companies", icon: Building2, status: "live", phase: 2, blurb: "Company intelligence profiles that research and outreach attach to." },
  { href: "/campaigns", label: "Campaigns", icon: Megaphone, status: "live", phase: 2, blurb: "Customer discovery initiatives with their own objectives, questions and instructions." },
  { href: "/research", label: "Research Studio", icon: Compass, status: "live", phase: 3, blurb: "Persistent, evidence-backed public research with source excerpts, confidence and verification." },
  { href: "/outreach", label: "Outreach Studio", icon: PenLine, status: "planned", phase: 4, blurb: "Personalised email and LinkedIn drafts with rationale, variants and quality checks." },
  { href: "/conversations", label: "Conversations", icon: MessagesSquare, status: "planned", phase: 6, blurb: "Unified inbox, manual reply entry, classification and suppression." },
  { href: "/discovery", label: "Customer Discovery", icon: Beaker, status: "planned", phase: 7, blurb: "Evidence-linked findings, pain points and hypothesis tracking." },
  { href: "/analytics", label: "GTM Analytics", icon: BarChart3, status: "planned", phase: 8, blurb: "Funnel, response and customer-intelligence charts with sample sizes." },
  { href: "/chat", label: "AI Intelligence Chat", icon: BotMessageSquare, status: "planned", phase: 8, blurb: "Ask questions answered strictly from stored evidence." },
  { href: "/experiments", label: "Experiments", icon: FlaskConical, status: "planned", phase: 5, blurb: "Subject-line, strategy and CTA tests with honest statistics." },
  { href: "/instructions", label: "Master Instructions", icon: ScrollText, status: "live", phase: 1, blurb: "Everything the AI must consider when writing and analysing." },
  { href: "/settings", label: "Settings", icon: Settings, status: "live", phase: 1, blurb: "Runtime configuration and safety status." },
];
