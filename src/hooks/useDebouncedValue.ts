import { useEffect, useState } from 'react';

/**
 * P-07: Lightweight debounce hook (default 150ms) so Korean/Japanese/English IME
 * composition is never interrupted while search filtering stays crisp.
 */
export function useDebouncedValue<T>(value: T, delayMs: number = 150): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}
