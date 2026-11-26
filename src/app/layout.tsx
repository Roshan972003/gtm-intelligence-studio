import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { brand } from "@/config/brand";
import { AppShell } from "@/components/shell/app-shell";
import { ThemeProvider } from "@/components/shell/theme";
import { runtime } from "@/config/runtime";
import { QuickAddProvider } from "@/components/crm/quick-add";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = { title: { default: brand.name, template: `%s · ${brand.shortName}` }, description: brand.tagline };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" suppressHydrationWarning className={`${geistSans.variable} ${geistMono.variable} h-full`}>
      <body>
        <ThemeProvider>
          <QuickAddProvider><AppShell brandName={brand.name} dryRun={runtime.dryRun}>{children}</AppShell></QuickAddProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
