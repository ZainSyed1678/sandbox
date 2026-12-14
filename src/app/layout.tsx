import type { Metadata } from "next";
import type { ReactNode } from "react";
import { THEME_SCRIPT } from "../store/theme";
import "./globals.css";

export const metadata: Metadata = {
  title: "System Design Sandbox",
  description: "Draw an architecture, push users through it, and see where and why it breaks.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    // The script sets data-theme before React loads, so the attribute differs from the server's.
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
