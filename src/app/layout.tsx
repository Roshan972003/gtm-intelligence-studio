import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { brand } from "@/config/brand";
import { AppShell } from "@/components/shell/app-shell";
import { ThemeProvider } from "@/components/shell/theme";
import { runtime } from "@/config/runtime";
import { QuickAddProvider } from "@/components/crm/quick-add";

const inter = Inter({ variable: "--font-inter", subsets: ["latin"] });   // closest match to SF Pro on devices that do not ship it

export const maxDuration = 300;   // seconds: research + drafting continue after the response via after() on serverless hosts

export const metadata: Metadata = { title: { default: brand.name, template: `%s · ${brand.shortName}` }, description: brand.tagline };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" suppressHydrationWarning className={`${inter.variable} h-full`}>
      <body>
        <ThemeProvider>
          <QuickAddProvider><AppShell brandName={brand.name} dryRun={runtime.dryRun}>{children}</AppShell></QuickAddProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
