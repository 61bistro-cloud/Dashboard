import type { Metadata, Viewport } from "next";
import { Inter, Sarabun } from "next/font/google";
import "./globals.css";
import { NextIntlClientProvider } from "next-intl";
import { getUi } from "@/lib/i18n/server";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
  axes: ["opsz"],
});

const sarabun = Sarabun({
  subsets: ["thai"],
  variable: "--font-thai",
  display: "swap",
  weight: ["300", "400", "500", "600", "700"],
});

const appName = "Kamlai P&L Tracker";

const baseMetadata: Metadata = {
  title: appName,
  applicationName: appName,
  description:
    "ระบบติดตามกำไรขาดทุนสำหรับธุรกิจ — ภาพรวม รายรับ รายจ่าย ต้นทุน ยอดขาย และกระทบยอด",
  appleWebApp: { capable: true, statusBarStyle: "default", title: appName },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // Let content extend under the iPhone notch / home indicator; we pad with
  // env(safe-area-inset-*) where needed.
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#0a0a0a" },
  ],
};

// Runs before React hydrates → sets data-theme from localStorage or system preference.
// Avoids FOUC (flash of light theme on dark-mode users).
const themeInitScript = `
(function() {
  try {
    var saved = localStorage.getItem('theme');
    var systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    var theme = saved || (systemDark ? 'dark' : 'light');
    document.documentElement.setAttribute('data-theme', theme);
  } catch (e) {
    document.documentElement.setAttribute('data-theme', 'light');
  }
})();
`;

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { uiLocale } = await getUi();
  return (
    <html
      lang={uiLocale}
      className={`${inter.variable} ${sarabun.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="min-h-screen antialiased">
        <NextIntlClientProvider locale={uiLocale} messages={{}}>
          {children}
        </NextIntlClientProvider>
      </body>
    </html>
  );
}

export async function generateMetadata(): Promise<Metadata> {
  const { ui, uiLocale } = await getUi();
  const description = ui(String(baseMetadata.description));
  return {
    ...baseMetadata,
    description,
    openGraph: {
      type: "website",
      siteName: appName,
      title: appName,
      description,
      locale: uiLocale === "th" ? "th_TH" : "en_US",
    },
    twitter: {
      card: "summary",
      title: appName,
      description,
    },
  };
}
