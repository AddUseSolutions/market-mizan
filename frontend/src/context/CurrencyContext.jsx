import { createContext, useContext, useMemo, useState } from "react";
import { readPreferredCurrency, writePreferredCurrency } from "../utils/currencyPreference";

const CurrencyContext = createContext({
  currency: "USD",
  setCurrency: () => {}
});

export function CurrencyProvider({ children }) {
  const [currency, setCurrencyState] = useState(() => readPreferredCurrency("USD"));
  const value = useMemo(
    () => ({
      currency,
      setCurrency(next) {
        setCurrencyState(writePreferredCurrency(next));
      }
    }),
    [currency]
  );
  return <CurrencyContext.Provider value={value}>{children}</CurrencyContext.Provider>;
}

export function useDisplayCurrency() {
  return useContext(CurrencyContext);
}

export function CurrencyToggle({ className = "" }) {
  const { currency, setCurrency } = useDisplayCurrency();
  return (
    <div className={`inline-flex rounded-full border border-line bg-surface p-0.5 text-xs font-semibold ${className}`}>
      {["USD", "ETB"].map((code) => (
        <button
          key={code}
          type="button"
          className={`rounded-full px-3 py-1 ${currency === code ? "bg-primary text-white" : "text-muted"}`}
          onClick={() => setCurrency(code)}
          aria-pressed={currency === code}
        >
          {code}
        </button>
      ))}
    </div>
  );
}
