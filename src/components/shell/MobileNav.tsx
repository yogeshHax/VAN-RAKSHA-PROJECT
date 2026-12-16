"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/format";

const LINKS = [
  { href: "/", label: "Overview" },
  { href: "/monitoring", label: "Monitoring Map" },
  { href: "/incidents", label: "Incidents" },
  { href: "/forest", label: "Forest Zones" },
  { href: "/network", label: "Organisations" },
  { href: "/research", label: "Research" },
  { href: "/data", label: "Data Sources" },
  { href: "/authorisation", label: "Authorisation" },
];

/** Scrollable navigation strip for small screens. */
export function MobileNav() {
  const pathname = usePathname();
  return (
    <nav className="flex gap-1.5 overflow-x-auto border-b-2 border-ink bg-surface-2 px-3 py-2 lg:hidden">
      {LINKS.map((l) => {
        const active = l.href === "/" ? pathname === "/" : pathname.startsWith(l.href);
        return (
          <Link
            key={l.href}
            href={l.href}
            className={cn(
              "shrink-0 whitespace-nowrap border-2 px-2 py-1 font-mono text-[9px] uppercase tracking-[0.08em] transition-colors",
              active ? "border-ink bg-ink text-surface" : "border-transparent text-ink-2 hover:border-ink"
            )}
          >
            {l.label}
          </Link>
        );
      })}
    </nav>
  );
}
