import "./style.css";
export const metadata = {
  icons: { icon: "/ku-logo.webp" },
  title: "OncoGraph KU · がん薬物療法ナレッジグラフ",
  description:
    "がん種・レジメン・薬剤・コードの関係を出典とともに確認する研究用参照ツール",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ja">
      <body>{children}</body>
    </html>
  );
}
