import type { Metadata } from 'next';
import '@fontsource-variable/nunito';
import '@fontsource/dancing-script/latin-700.css';
import './globals.css';
export const metadata: Metadata = { title: 'Just Us · a little world for two', description: 'A private corner for two people.', robots: { index: false, follow: false } };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
 return <html lang="en"><body>{children}</body></html>;
}
