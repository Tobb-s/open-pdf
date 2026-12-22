import { toolMetadata } from '@/lib/i18n/metadata';

export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }) {
  return toolMetadata('sign', (await params).lang);
}

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
