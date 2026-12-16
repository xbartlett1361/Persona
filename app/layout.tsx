import "./globals.css";
import { Inter } from "next/font/google";
import localFont from "next/font/local";

// Inter only (500 body, 700 emphasis, 900 headings), served from this app.
const inter = Inter({ subsets: ["latin"], weight: ["500", "700", "900"], variable: "--font-inter", display: "swap" });
// The "persona" wordmark: Quicksand, the logo's lettering (SIL Open Font License, cards/fonts/OFL-Quicksand.txt).
const word = localFont({ src: "../cards/fonts/quicksand-latin-400-normal.woff2", weight: "400", variable: "--font-word", display: "swap" });

export const metadata = { title: "Persona", robots: { index: false, follow: false } };
export const viewport = { width: "device-width", initialScale: 1, themeColor: "#040406" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${word.variable}`}>
      <body>{children}</body>
    </html>
  );
}
