import type { ReactNode } from 'react';
import './style.css';
import { ThemeProvider } from './design-system/theme';

export const metadata = { title: 'ArchPilot', description: 'AWS architecture projects' };
export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="vi" data-theme="dark"><body><ThemeProvider>{children}</ThemeProvider></body></html>;
}
