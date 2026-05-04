import "./globals.css";
import { ToastProvider } from "./toast-provider";

export const metadata = {
  title: "BTB Intelligence",
  description: "TikTok competitor intelligence dashboard"
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="vi">
      <body><ToastProvider>{children}</ToastProvider></body>
    </html>
  );
}
