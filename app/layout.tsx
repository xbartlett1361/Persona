import "./globals.css";
import { Inter } from "next/font/google";

// Inter only (500 body, 700 emphasis, 900 headings), served from this app.
const inter = Inter({ subsets: ["latin"], weight: ["500", "700", "900"], variable: "--font-inter", display: "swap" });

export const metadata = { title: "Persona", robots: { index: false, follow: false } };
export const viewport = { width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={inter.variable}>
      <body>{children}</body>
    </html>
  );
}
