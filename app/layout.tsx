import "./globals.css";
import { THEME_BOOT_SCRIPT } from "@/lib/themes";

export const metadata = {
  title: "AV-AR Management System",
  description: "Accounts receivable monitoring, collections and SOA management",
};


export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="midnight" className="dark" suppressHydrationWarning>
      <head>
        {/* Sets the saved theme before the page paints, so there is no flash */}
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
      </head>
      <body className="font-sans antialiased">{children}</body>
    </html>
  );
}
