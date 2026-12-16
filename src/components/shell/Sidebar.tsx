"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { LayoutDashboard, Map, FolderSearch, Trees, Building2, FlaskConical, Database } from "lucide-react";
import { cn } from "@/lib/format";

const SECTIONS: { label: string; items: { href: string; label: string; icon: any }[] }[] = [
  {
    label: "Workspace",
    items: [
      { href: "/", label: "Overview", icon: LayoutDashboard },
      { href: "/monitoring", label: "Monitoring Map", icon: Map },
      { href: "/incidents", label: "Incidents", icon: FolderSearch },
      { href: "/forest", label: "Forest Zones", icon: Trees },
      { href: "/network", label: "Organisations", icon: Building2 },
      { href: "/research", label: "Research", icon: FlaskConical },
      { href: "/data", label: "Data Sources", icon: Database },
    ],
  },
];

export function Sidebar() {
  const pathname = usePathname();
  return (
    <aside className="hidden w-[236px] shrink-0 flex-col border-r-2 border-ink bg-surface lg:flex">
      <div className="flex h-[64px] items-center gap-2.5 border-b-2 border-ink px-4">
        <span className="grid h-8 w-8 place-items-center border-2 border-ink bg-ink text-surface">
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8">
            <path d="M12 21v-6" />
            <path d="M12 15 6 9l3-1-1-4 4 2 4-2-1 4 3 1-6 6Z" />
          </svg>
        </span>
        <div className="leading-none">
          <div className="display text-[13.5px] font-extrabold tracking-[0.06em] text-ink">VAN-RAKSHA</div>
          <div className="mt-1 font-mono text-[8px] uppercase tracking-[0.14em] text-ink-3">Incident investigation</div>
        </div>
      </div>

      <nav className="flex-1 overflow-y-auto py-4">
        {SECTIONS.map((section) => (
          <div key={section.label} className="px-3 pb-4">
            <div className="px-2 pb-1.5 font-mono text-[8.5px] uppercase tracking-[0.16em] text-ink-3">{section.label}</div>
            {section.items.map((item) => {
              const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    "mb-1 flex items-center gap-2.5 border-2 px-2.5 py-2 text-[12px] transition-all",
                    active
                      ? "border-ink bg-ink font-semibold text-surface shadow-hard-sm"
                      : "border-transparent text-ink-2 hover:border-ink hover:bg-surface-2"
                  )}
                >
                  <Icon className="h-[14px] w-[14px] shrink-0" />
                  <span className="flex-1 leading-tight">{item.label}</span>
                </Link>
              );
            })}
          </div>
        ))}
      </nav>

      <div className="border-t-2 border-ink bg-surface-2 px-4 py-3">
        <div className="flex items-center justify-between font-mono text-[9px] uppercase tracking-[0.1em] text-ink-3">
          <span>Regions</span>
          <span className="text-ink">IN-DL · IN-KA</span>
        </div>
        <div className="mt-1.5 flex items-center justify-between font-mono text-[9px] uppercase tracking-[0.1em] text-ink-3">
          <span>Build</span>
          <span className="text-ink">0.1.0 research</span>
        </div>
      </div>
    </aside>
  );
}
