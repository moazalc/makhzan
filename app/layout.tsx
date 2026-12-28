import type { Metadata } from "next";
import {
  IBM_Plex_Sans,
  IBM_Plex_Mono,
  IBM_Plex_Sans_Arabic,
  Noto_Naskh_Arabic,
} from "next/font/google";
import "./globals.css";
import { DirectionProvider } from "@/components/ui/direction";
import { I18nProvider } from "@/components/providers/i18n-provider";
import { Toaster } from "@/components/ui/toast";
import { getCurrencies } from "@/lib/fx";
import { getLocale } from "@/lib/i18n/locale";
import { getCalendar } from "@/lib/calendar/calendar";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getDirection } from "@/lib/i18n/config";
import { getTheme } from "@/lib/theme/theme";

// IBM Plex superfamily: Latin + Arabic are drawn as one system (shared
// metrics/weights), so the UI keeps a single voice across both scripts, with
// Plex Mono for codes and IDs. Swapped in via the --font-* tokens in globals.css.
const plexSans = IBM_Plex_Sans({
  variable: "--font-plex-sans",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

const plexMono = IBM_Plex_Mono({
  variable: "--font-plex-mono",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
});

const plexArabic = IBM_Plex_Sans_Arabic({
  variable: "--font-plex-arabic",
  subsets: ["arabic"],
  weight: ["400", "500", "600", "700"],
});

// Naskh is for PAPER, not for the app. The cash voucher is a سند — a half-sheet
// somebody signs at a counter — and it is set in a naskh face so it reads as a
// document rather than as software output (see voucher-document.tsx). Nothing
// on screen uses this variable, and nothing should: the UI is Plex.
//
// `next/font` self-hosts the files at build time, so adding it does not put a
// runtime dependency on Google in front of an air-gapped install.
const naskh = Noto_Naskh_Arabic({
  variable: "--font-naskh",
  subsets: ["arabic"],
  weight: ["400", "700"],
});

export const metadata: Metadata = {
  title: "Makhzan",
  description: "Makhzan ERP",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const locale = await getLocale();
  const calendar = await getCalendar();
  const dir = getDirection(locale);
  const dict = await getDictionary(locale);
  const theme = await getTheme();
  const currencies = await getCurrencies();

  return (
    <html
      lang={locale}
      dir={dir}
      className={`${plexSans.variable} ${plexMono.variable} ${plexArabic.variable} ${naskh.variable} h-full antialiased${theme === "dark" ? " dark" : ""}`}
    >
      <body className="min-h-full flex flex-col">
        <DirectionProvider direction={dir}>
          <I18nProvider value={{ locale, dir, dict, calendar, mainCurrency: currencies[0], currencies }}>
            <Toaster>{children}</Toaster>
          </I18nProvider>
        </DirectionProvider>
      </body>
    </html>
  );
}
