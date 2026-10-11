import { useLayoutEffect, useState } from 'react';

type Theme = 'light' | 'dark';
const preferenceKey = 'quill:theme';

function readTheme(): Theme {
  try {
    const saved = localStorage.getItem(preferenceKey);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // The theme still works for this session when storage is unavailable.
  }
  return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', theme === 'dark' ? '#171d19' : '#f7f6f2');
}

export function initializeTheme() {
  applyTheme(readTheme());
}

export function useTheme() {
  const [theme, setTheme] = useState(readTheme);
  useLayoutEffect(() => applyTheme(theme), [theme]);
  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    try {
      localStorage.setItem(preferenceKey, next);
    } catch {
      // Saving this browser preference is optional.
    }
    setTheme(next);
  };
  return { theme, toggleTheme };
}
