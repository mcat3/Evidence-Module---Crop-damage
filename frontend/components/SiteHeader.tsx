"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const APPS = [
  { href: "/agriculture", label: "Agriculture" },
  { href: "/mining", label: "Mining" },
];

export default function SiteHeader() {
  const pathname = usePathname();
  if (pathname === "/mining" || pathname === "/agriculture") return null; // their icon strips have these links
  return (
    <header className="site-header">
      <Link href="/" className="site-name">PSR Labs</Link>
      <nav className="site-nav" aria-label="Apps">
        {APPS.map(({ href, label }) => (
          <Link key={href} href={href} aria-current={pathname === href ? "page" : undefined}>{label}</Link>
        ))}
      </nav>
    </header>
  );
}
