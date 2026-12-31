import type { Metadata } from 'next';
import '@fontsource-variable/inter';
import '@fontsource-variable/plus-jakarta-sans';
import './globals.css';
import { Navbar } from '@/components/Navbar';
import { Footer } from '@/components/Footer';
import { AiAssistantWidget } from '@/components/AiAssistantWidget';
import { getCurrentSession } from '@/lib/auth';

export const metadata: Metadata = {
  title: {
    default: 'PROTEGE+ | Proteção inteligente. Conquistas planejadas.',
    template: '%s | PROTEGE+',
  },
  description:
    'Marketplace brasileiro de seguros, consórcios e soluções financeiras por meio de parceiros autorizados pela SUSEP e Banco Central. Compare coberturas, simule consórcios e gerencie sua proteção com transparência.',
  keywords: [
    'seguros Brasil',
    'comparador de seguros',
    'simulador de consórcio',
    'marketplace de seguros',
    'consórcio imóveis',
    'SUSEP',
    'PROTEGE+',
  ],
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const session = await getCurrentSession();

  return (
    <html lang="pt-BR">
      <body className="min-h-screen flex flex-col bg-[#F6F8FB] text-[#0B1F3A] antialiased">
        <Navbar session={session} />
        <main className="flex-1">{children}</main>
        <Footer />
        <AiAssistantWidget />
      </body>
    </html>
  );
}
