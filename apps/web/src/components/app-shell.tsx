"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { CalendarDays, UserRound } from "lucide-react";
import { cn } from "@/lib/utils";

const destinations = [
  { href: "/players", label: "Players", title: "Player leaderboard", icon: UserRound },
  { href: "/games", label: "Games", title: "Games", icon: CalendarDays },
];

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const current = destinations.find(
    ({ href }) => pathname === href || pathname.startsWith(`${href}/`),
  );

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <header className="app-header">
        <Link className="app-wordmark" href="/" aria-label="Courtside home">
          courtside
        </Link>
        <h1 className="app-title">{current?.title ?? "Courtside"}</h1>
        <p className="app-context">
          <span>KLS</span>
          <span aria-hidden="true">·</span>
          <span>2026–27</span>
        </p>
      </header>
      <nav className="app-navigation" aria-label="Main navigation">
        {destinations.map(({ href, label, icon: Icon }) => {
          const active = current?.href === href;

          return (
            <Link
              key={href}
              href={href}
              className={cn("nav-link", active && "is-active")}
              aria-label={label}
              aria-current={active ? "page" : undefined}
            >
              <Icon size={20} strokeWidth={1.5} aria-hidden="true" />
              <span className="nav-label">{label}</span>
            </Link>
          );
        })}
      </nav>
      <main id="main-content" className="page-surface" tabIndex={-1}>
        {children}
      </main>
    </div>
  );
}
