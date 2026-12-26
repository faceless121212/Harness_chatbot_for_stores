// Cart kept in localStorage: lines of { slug, size, qty }, one promo code and the chosen delivery country.
// Prices, stock checks and promo rules all come from the server quote (POST /api/cart/quote).
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export type CartLine = { slug: string; size: number; qty: number };
type CartData = { lines: CartLine[]; promoCode: string | null; country: string | null };

type CartValue = CartData & {
  count: number;
  add: (slug: string, size: number, qty?: number) => void;
  setQty: (slug: string, size: number, qty: number) => void;
  remove: (slug: string, size: number) => void;
  setPromoCode: (code: string | null) => void;
  setCountry: (code: string | null) => void;
  clear: () => void;
};

const KEY = 'lacehouse.cart.v1';
const EMPTY: CartData = { lines: [], promoCode: null, country: 'CZ' };

function load(): CartData {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return EMPTY;
    const d = JSON.parse(raw) as Partial<CartData>;
    const lines = Array.isArray(d.lines)
      ? d.lines.filter((l): l is CartLine => !!l && typeof l.slug === 'string' && Number.isFinite(l.size) && Number.isFinite(l.qty) && l.qty > 0)
      : [];
    return { lines, promoCode: typeof d.promoCode === 'string' ? d.promoCode : null, country: typeof d.country === 'string' ? d.country : EMPTY.country };
  } catch {
    return EMPTY;
  }
}

const CartContext = createContext<CartValue | null>(null);

export function CartProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<CartData>(load);

  useEffect(() => {
    try { localStorage.setItem(KEY, JSON.stringify(data)); } catch { /* storage full or blocked */ }
  }, [data]);

  // Keep several tabs in sync.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => { if (e.key === KEY) setData(load()); };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const add = useCallback((slug: string, size: number, qty = 1) => {
    setData((d) => {
      const i = d.lines.findIndex((l) => l.slug === slug && l.size === size);
      const lines = i >= 0
        ? d.lines.map((l, j) => (j === i ? { ...l, qty: l.qty + qty } : l))
        : [...d.lines, { slug, size, qty }];
      return { ...d, lines };
    });
  }, []);
  const setQty = useCallback((slug: string, size: number, qty: number) => {
    setData((d) => ({
      ...d,
      lines: qty <= 0
        ? d.lines.filter((l) => !(l.slug === slug && l.size === size))
        : d.lines.map((l) => (l.slug === slug && l.size === size ? { ...l, qty } : l)),
    }));
  }, []);
  const remove = useCallback((slug: string, size: number) => {
    setData((d) => ({ ...d, lines: d.lines.filter((l) => !(l.slug === slug && l.size === size)) }));
  }, []);
  const setPromoCode = useCallback((code: string | null) => setData((d) => ({ ...d, promoCode: code })), []);
  const setCountry = useCallback((code: string | null) => setData((d) => ({ ...d, country: code })), []);
  const clear = useCallback(() => setData((d) => ({ ...d, lines: [], promoCode: null })), []);

  const value = useMemo<CartValue>(() => ({
    ...data,
    count: data.lines.reduce((a, l) => a + l.qty, 0),
    add, setQty, remove, setPromoCode, setCountry, clear,
  }), [data, add, setQty, remove, setPromoCode, setCountry, clear]);

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartValue {
  const v = useContext(CartContext);
  if (!v) throw new Error('useCart must be used inside CartProvider');
  return v;
}
