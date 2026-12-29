import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "NeoTaste Deal Capacity Editor | Restaurant Promotion Platform",
  description:
    "Partner deal capacity editor with PostgreSQL-backed idempotent updates, sold-out protection, and full multi-tenant restaurant promotion workflows."
};

export default function RootLayout({
  children
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
