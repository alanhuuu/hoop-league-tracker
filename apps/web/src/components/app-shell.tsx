"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { CalendarDays, UserRound } from "lucide-react";
import { LiquiBackdrop, LiquiGlass, LiquiThemeProvider } from "@liqui-design/glass";
import { courtsideGlassTheme } from "@/components/ui/liqui/material";
import { cn } from "@/lib/utils";
import { AccountControl } from "@/components/account-control";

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
    <LiquiThemeProvider theme={courtsideGlassTheme} injectTokens={false}>
      <LiquiBackdrop className="app-shell" backdrop={<div className="app-backdrop" aria-hidden="true" />}>
        <a className="skip-link" href="#main-content">
          Skip to content
        </a>
        <header className="app-header">
          <Link className="app-wordmark" href="/" aria-label="Courtside home">
            courtside
          </Link>
          <h1 className="app-title">{current?.title ?? (pathname === "/sign-in" ? "Sign in" : "Courtside")}</h1>
          <div className="app-header-actions">
            <p className="app-context">
              <span>KLS</span>
              <span aria-hidden="true">·</span>
              <span>2026–27</span>
            </p>
            <AccountControl />
          </div>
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
          <LiquiGlass
            className="page-glass"
            contentClassName="page-glass-content"
            material="frost"
            radius={18}
            corner="round"
            frost={0.86}
            blur={3}
            bezel={18}
          >
            {children}
          </LiquiGlass>
        </main>
      </LiquiBackdrop>
    </LiquiThemeProvider>
  );
}
