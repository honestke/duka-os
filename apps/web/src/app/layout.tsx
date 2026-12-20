import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Duka OS",
  description: "Point of sale, stock and M-Pesa payments for Kenyan shops",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
