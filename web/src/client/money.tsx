import { createContext, useContext, useState, type ReactNode } from "react";

type Currency = "USD" | "CNY";
type Preference = { currency: Currency; rate: number };
const storageKey = "aegispi:v2:display-currency";
const defaults: Preference = { currency: "CNY", rate: 7.2 };

function validPreference(value: Preference) {
  return (value.currency === "CNY" || value.currency === "USD") &&
    Number.isFinite(value.rate) && value.rate >= 0.01 && value.rate <= 1000;
}

function read(): Preference {
  try {
    const value = JSON.parse(localStorage.getItem(storageKey) ?? "null") as Preference | null;
    if (value && validPreference(value)) return value;
  } catch { /* Use display defaults. */ }
  return defaults;
}

const MoneyContext = createContext({ preference: defaults, save: (_value: Preference) => {} });
export function MoneyProvider({ children }: { children: ReactNode }) {
  const [preference, setPreference] = useState(read);
  return <MoneyContext.Provider value={{ preference, save: (next) => {
    if (!validPreference(next)) return;
    setPreference(next);
    try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* Apply within this tab. */ }
  } }}>{children}</MoneyContext.Provider>;
}

export function useMoney() {
  const { preference, save } = useContext(MoneyContext);
  const exchange = preference.currency === "CNY" ? preference.rate : 1;
  const symbol = preference.currency === "CNY" ? "¥" : "$";
  return {
    ...preference, save, symbol,
    toMu: (input: string) => {
      if (!/^\d+(?:\.\d+)?$/.test(input.trim())) return NaN;
      const mu = Math.round(Number(input) * 1_000_000 / exchange);
      return Number.isSafeInteger(mu) ? mu : NaN;
    },
    input: (mu: number | undefined) => currencyInput(mu, exchange),
    format: (mu: number, compact = false) => {
      const value = mu / 1_000_000 * exchange;
      const maxFractionDigits = compact && Math.abs(value) >= 0.1 ? 2 : 6;
      return symbol + value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: maxFractionDigits });
    },
  };
}

export function currencyInput(mu: number | undefined, exchange: number) {
  if (mu === undefined || !Number.isSafeInteger(mu)) return "";
  const value = mu / 1_000_000 * exchange;
  const cents = value.toFixed(2);
  return Math.round(Number(cents) * 1_000_000 / exchange) === mu
    ? String(Number(cents)) : value.toFixed(10).replace(/\.?0+$/, "");
}

export function exactMoney(mu: number) {
  return `$${(mu / 1_000_000).toFixed(6)} · ${mu.toLocaleString("en-US")} μUSD`;
}

export function Money({ mu, compact = false }: { mu: number; compact?: boolean }) {
  const money = useMoney();
  return <span title={exactMoney(mu)}>{money.format(mu, compact)}</span>;
}
