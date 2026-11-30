"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const APPS = [
  { href: "/agri", label: "Agri" },
  { href: "/mining", label: "Mining" },
];

export default function SiteHeader() {
  const pathname = usePathname();
  if (pathname === "/mining") return null; // its icon strip has these links
  return (
    <header className="site-header">
      <Link href="/" className="site-name">Solaris</Link>
      <nav className="site-nav" aria-label="Apps">
        {APPS.map(({ href, label }) => (
          <Link key={href} href={href} aria-current={pathname === href ? "page" : undefined}>{label}</Link>
        ))}
      </nav>
    </header>
  );
}
