import "./globals.css";

export const metadata = {
  title: "AV-AR Management System",
  description: "Accounts receivable monitoring, collections and SOA management",
};

// Sets the saved theme before the page paints (dark by default), so there's no flash.
const themeScript = `try{var t=localStorage.getItem('av-theme');if(t!=='light')document.documentElement.classList.add('dark')}catch(e){document.documentElement.classList.add('dark')}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="font-sans antialiased">{children}</body>
    </html>
  );
}
