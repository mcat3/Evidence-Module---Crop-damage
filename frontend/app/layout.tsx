import "@fontsource-variable/inter";
import type { Metadata, Viewport } from "next";

import SiteHeader from "@/components/SiteHeader";
import UpdateNotice from "@/components/UpdateNotice";
import { TooltipProvider } from "@/components/ui/tooltip";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Solaris", template: "%s · Solaris" },
  description: "Satellite evidence for crop loss and mining activity.",
  icons: { icon: "/favicon.svg" },
};

export const viewport: Viewport = { themeColor: "#fcfcfc", colorScheme: "light" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <a className="skip-link" href="#content">Skip to content</a>
        <TooltipProvider delayDuration={300}>
          <SiteHeader />
          <div id="content" tabIndex={-1}>{children}</div>
          <UpdateNotice />
        </TooltipProvider>
      </body>
    </html>
  );
}
