import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ChainSentinel",
  description: "EVM 智能合约安全监控控制台"
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="zh-CN"><body>{children}</body></html>;
}
