import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { AppShell } from "@/components/app-shell";
import { SavedPlayersProvider } from "@/components/saved-players-provider";
import "./globals.css";

export const metadata: Metadata = {
  title: "Courtside",
  description: "Serbian basketball league tracker",
};

export const viewport: Viewport = {
  colorScheme: "only light",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en">
      <body>
        <SavedPlayersProvider><AppShell>{children}</AppShell></SavedPlayersProvider>
      </body>
    </html>
  );
}
