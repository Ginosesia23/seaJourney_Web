'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

import { useTheme } from 'next-themes';

import {
  CALENDAR_COLOR_STYLE_STORAGE_KEY,
  DEFAULT_CALENDAR_COLOR_STYLE,
  getCalendarColorStyle,
  parseCalendarColorStyle,
  setCalendarAppearance,
  setCalendarColorStyle,
  type CalendarAppearance,
  type CalendarColorStyle,
} from '@/lib/calendar-state-colors';
import { useSupabase } from '@/supabase';

type CalendarColorStyleContextValue = {
  style: CalendarColorStyle;
  appearance: CalendarAppearance;
  setStyle: (style: CalendarColorStyle) => void;
  /** Bumps when style or appearance changes — use in deps if you cache colors. */
  colorRevision: number;
};

const CalendarColorStyleContext = createContext<CalendarColorStyleContextValue>({
  style: DEFAULT_CALENDAR_COLOR_STYLE,
  appearance: 'light',
  setStyle: () => {},
  colorRevision: 0,
});

function readDocumentAppearance(): CalendarAppearance {
  if (typeof document === 'undefined') return 'light';
  return document.documentElement.classList.contains('dark') ? 'dark' : 'light';
}

function readStoredStyle(): CalendarColorStyle {
  if (typeof window === 'undefined') return DEFAULT_CALENDAR_COLOR_STYLE;
  try {
    return (
      parseCalendarColorStyle(window.localStorage.getItem(CALENDAR_COLOR_STYLE_STORAGE_KEY)) ??
      DEFAULT_CALENDAR_COLOR_STYLE
    );
  } catch {
    return DEFAULT_CALENDAR_COLOR_STYLE;
  }
}

function resolveAppearance(resolvedTheme: string | undefined): CalendarAppearance {
  if (resolvedTheme === 'light' || resolvedTheme === 'dark') return resolvedTheme;
  return readDocumentAppearance();
}

export function CalendarColorStyleProvider({
  children,
  userId,
  initialStyle,
}: {
  children: ReactNode;
  userId?: string | null;
  initialStyle?: CalendarColorStyle | null;
}) {
  const { session } = useSupabase();
  const { resolvedTheme } = useTheme();
  const [style, setStyleState] = useState<CalendarColorStyle>(
    () => initialStyle ?? readStoredStyle(),
  );
  const [appearance, setAppearanceState] = useState<CalendarAppearance>(() =>
    resolveAppearance(resolvedTheme),
  );
  const [colorRevision, setColorRevision] = useState(0);

  // Keep module globals + React state aligned with the chosen style.
  useEffect(() => {
    const next = initialStyle ?? readStoredStyle();
    setCalendarColorStyle(next);
    setStyleState(next);
  }, [initialStyle, userId]);

  useEffect(() => {
    setCalendarColorStyle(style);
    setColorRevision((n) => n + 1);
  }, [style]);

  // Keep module globals + React state aligned with the app theme.
  useEffect(() => {
    const next = resolveAppearance(resolvedTheme);
    setCalendarAppearance(next);
    setAppearanceState(next);
    setColorRevision((n) => n + 1);
  }, [resolvedTheme]);

  useEffect(() => {
    const root = document.documentElement;
    const sync = () => {
      const next: CalendarAppearance = root.classList.contains('dark') ? 'dark' : 'light';
      setCalendarAppearance(next);
      setAppearanceState((prev) => (prev === next ? prev : next));
      setColorRevision((n) => n + 1);
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(root, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  const setStyle = useCallback(
    (next: CalendarColorStyle) => {
      setCalendarColorStyle(next);
      setStyleState(next);
      try {
        window.localStorage.setItem(CALENDAR_COLOR_STYLE_STORAGE_KEY, next);
      } catch {
        // Ignore quota / private mode.
      }
      if (!userId || !session?.access_token) return;
      void fetch('/api/account/calendar-color-style', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ style: next }),
      }).catch(() => {
        // localStorage still holds the choice if the column is not applied yet.
      });
    },
    [session?.access_token, userId],
  );

  const value = useMemo(
    () => ({ style, appearance, setStyle, colorRevision }),
    [appearance, colorRevision, setStyle, style],
  );

  return (
    <CalendarColorStyleContext.Provider value={value}>
      {children}
    </CalendarColorStyleContext.Provider>
  );
}

export function useCalendarColorStyle(): CalendarColorStyleContextValue {
  return useContext(CalendarColorStyleContext);
}

export function useCalendarColorStyleValue(): CalendarColorStyle {
  return useCalendarColorStyle().style || getCalendarColorStyle();
}
