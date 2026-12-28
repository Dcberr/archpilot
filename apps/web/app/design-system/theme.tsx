'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Button } from './components';

type Theme = 'light' | 'dark';
const ThemeContext = createContext<{ theme: Theme; setTheme: (theme: Theme) => void }>({ theme: 'dark', setTheme: () => {} });
const storageKey = 'archpilot-theme';

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setValue] = useState<Theme>('dark');
  useEffect(() => {
    try {
      const stored = localStorage.getItem(storageKey);
      if (stored === 'light' || stored === 'dark') setValue(stored);
    } catch { /* A restricted browser can still use the current session theme. */ }
  }, []);
  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  function setTheme(next: Theme) {
    setValue(next);
    try { localStorage.setItem(storageKey, next); } catch { /* Preference is best-effort. */ }
  }
  return <ThemeContext.Provider value={{ theme, setTheme }}>{children}</ThemeContext.Provider>;
}

export function useTheme() { return useContext(ThemeContext); }

export function ThemeToggle() {
  const { theme, setTheme } = useTheme();
  return <Button type="button" variant="ghost" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
    aria-label={theme === 'dark' ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'}>
    {theme === 'dark' ? 'Sáng' : 'Tối'}
  </Button>;
}
