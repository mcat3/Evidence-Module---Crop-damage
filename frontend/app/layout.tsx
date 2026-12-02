import "@fontsource-variable/inter";
import type { Metadata, Viewport } from "next";

import IconStyle from "@/components/IconStyle";
import { Toaster } from "@/components/Notifications";
import SiteHeader from "@/components/SiteHeader";
import UpdateNotice from "@/components/UpdateNotice";
import { TooltipProvider } from "@/components/ui/tooltip";
import "./globals.css";

export const metadata: Metadata = {
  title: "PSR", // the browser tab's name on every page
  description: "Satellite evidence for crop loss and mining activity.",
  icons: { icon: "/sputnik.svg" },
};

export const viewport: Viewport = { themeColor: "#fcfcfc", colorScheme: "light" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <a className="skip-link" href="#content">Skip to content</a>
        <IconStyle>
          <TooltipProvider delayDuration={300}>
            <SiteHeader />
            <div id="content" tabIndex={-1}>{children}</div>
            <UpdateNotice />
            <Toaster />
          </TooltipProvider>
        </IconStyle>
      </body>
    </html>
  );
}
