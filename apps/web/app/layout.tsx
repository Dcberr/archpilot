import type { ReactNode } from 'react';
import './style.css';

export const metadata = { title: 'ArchPilot', description: 'AWS architecture projects' };
export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="vi"><body>{children}</body></html>;
}
