import { cn } from "../utils/cn";
import { useLanguage } from "../context/LanguageContext";
import { errorKey } from "./options";

/**
 * Labelled form row. Use `group` for button groups (Choice, NumberPair): a <label> would
 * forward clicks to its first control and give every button the whole label as its name.
 */
export function Field({ label, hint, error, children, className, group = false }) {
  const { t } = useLanguage();
  const Tag = group ? "div" : "label";
  return (
    <Tag
      className={cn("flex flex-col gap-1.5 text-sm", className)}
      {...(group ? { role: "group", "aria-label": typeof label === "string" ? label : undefined } : {})}
    >
      {label ? <span className="font-semibold text-primary">{label}</span> : null}
      {children}
      {hint && !error ? <span className="text-xs text-muted">{hint}</span> : null}
      {error ? (
        <span className="text-xs font-medium text-destructive" role="alert">
          {t(errorKey(error))}
        </span>
      ) : null}
    </Tag>
  );
}

/** Pill buttons; `multi` toggles an array value. */
export function Choice({ options, value, onChange, multi = false, render, className, columns }) {
  const selected = multi ? value || [] : [value];
  return (
    <div className={cn("flex flex-wrap gap-2", columns && "grid", columns, className)}>
      {options.map((opt) => {
        const on = selected.includes(opt);
        return (
          <button
            key={opt}
            type="button"
            aria-pressed={on}
            onClick={() => {
              if (!multi) return onChange(opt);
              onChange(on ? selected.filter((v) => v !== opt) : [...selected, opt]);
            }}
            className={cn(
              "rounded-full border px-3 py-1.5 text-sm font-medium transition-colors",
              on ? "border-primary bg-primary text-white" : "border-line bg-white text-text hover:border-primary"
            )}
          >
            {render ? render(opt) : opt}
          </button>
        );
      })}
    </div>
  );
}

export function NumberPair({ min, max, onMin, onMax, errorMin, errorMax, placeholderMin, placeholderMax, labelMin, labelMax, step }) {
  const { t } = useLanguage();
  const liveMaxErr =
    min !== "" && min != null && max !== "" && max != null && Number.isFinite(Number(min)) && Number(max) < Number(min);
  const input =
    "w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20";
  return (
    <div className="grid grid-cols-2 gap-2">
      <label className="block">
        <span className="mb-1 block text-xs font-semibold text-muted">{labelMin || t("p1_from_min")}</span>
        <input
          type="number"
          inputMode="numeric"
          min="0"
          step={step}
          className={cn(input, errorMin && "border-destructive")}
          placeholder={placeholderMin || t("p1_min")}
          aria-label={labelMin || t("p1_from_min")}
          value={min ?? ""}
          onChange={(e) => onMin(e.target.value)}
        />
        {errorMin ? <span className="text-xs text-destructive">{t(errorKey(errorMin))}</span> : null}
      </label>
      <label className="block">
        <span className="mb-1 block text-xs font-semibold text-muted">{labelMax || t("p1_to_max")}</span>
        <input
          type="number"
          inputMode="numeric"
          min="0"
          step={step}
          className={cn(input, (errorMax || liveMaxErr) && "border-destructive")}
          placeholder={placeholderMax || t("p1_max")}
          aria-label={labelMax || t("p1_to_max")}
          value={max ?? ""}
          onChange={(e) => onMax(e.target.value)}
        />
        {errorMax || liveMaxErr ? (
          <span className="text-xs text-destructive">{t(errorKey(errorMax || "max_lt_min"))}</span>
        ) : null}
      </label>
    </div>
  );
}

export function Check({ checked, onChange, children }) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5 text-sm">
      <input
        type="checkbox"
        className="mt-0.5 h-4 w-4 rounded border-line text-primary focus:ring-primary"
        checked={Boolean(checked)}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>{children}</span>
    </label>
  );
}
