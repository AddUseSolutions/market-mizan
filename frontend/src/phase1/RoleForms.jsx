import { useState } from "react";
import { Input, Select, Textarea } from "../components/ui";
import { useLanguage } from "../context/LanguageContext";
import { Field, Choice, NumberPair } from "./fields";
import {
  PROPERTY_TYPES,
  TIMINGS,
  FURNISHING,
  SUBCITIES,
  LISTING_VOLUMES,
  AGENT_CHANNELS,
  AGENT_FOCUS,
  AGENT_PROPERTY_TYPES,
  SP_CATEGORIES
} from "./options";

/** Seeker step 5 / search profile editor. value = API-shaped search profile fields. */
export function SeekerForm({ value, onChange, errors = {} }) {
  const { t } = useLanguage();
  const v = value;
  const set = (k) => (x) => onChange({ ...v, [k]: x });
  return (
    <div className="flex flex-col gap-4">
      <Field group label={t("p1_seeker_mode")} error={errors.mode}>
        <Choice options={["rent", "buy"]} value={v.mode} onChange={set("mode")} render={(o) => t(`p1_mode_${o}`)} />
      </Field>
      <Field group label={t("p1_seeker_types")} error={errors.propertyTypes}>
        <Choice multi options={PROPERTY_TYPES} value={v.propertyTypes} onChange={set("propertyTypes")} render={(o) => t(`p1_type_${o}`)} />
      </Field>
      <Field group label={t("p1_seeker_areas")} error={errors.areas}>
        <Choice multi options={SUBCITIES} value={v.areas} onChange={set("areas")} />
      </Field>
      <Field group label={t("p1_seeker_bedrooms")}>
        <NumberPair
          labelMin={t("p1_bedrooms_min")}
          labelMax={t("p1_bedrooms_max")}
          min={v.bedroomsMin}
          max={v.bedroomsMax}
          onMin={set("bedroomsMin")}
          onMax={set("bedroomsMax")}
          errorMin={errors.bedroomsMin}
          errorMax={errors.bedroomsMax}
        />
      </Field>
      <Field group label={t("p1_seeker_budget")} hint={t("p1_seeker_budget_hint")}>
        <div className="flex flex-col gap-2">
          <Choice options={["ETB", "USD"]} value={v.currency} onChange={set("currency")} />
          <NumberPair
            min={v.budgetMin}
            max={v.budgetMax}
            onMin={set("budgetMin")}
            onMax={set("budgetMax")}
            errorMin={errors.budgetMin}
            errorMax={errors.budgetMax}
            step="100"
            labelMin={t("p1_budget_min")}
            labelMax={t("p1_budget_max")}
            placeholderMin={`${t("p1_min")}${v.mode === "rent" ? ` (${t("p1_budget_rent_note")})` : ""}`}
            placeholderMax={`${t("p1_max")}${v.mode === "rent" ? ` (${t("p1_budget_rent_note")})` : ""}`}
          />
        </div>
      </Field>
      <Field group label={t("p1_seeker_timing")} error={errors.timing}>
        <Choice options={TIMINGS} value={v.timing} onChange={set("timing")} render={(o) => t(`p1_timing_${o}`)} />
      </Field>
      <Field group label={t("p1_seeker_furnishing")} error={errors.furnishing}>
        <Choice options={FURNISHING} value={v.furnishing} onChange={set("furnishing")} render={(o) => t(`p1_furn_${o}`)} />
      </Field>
    </div>
  );
}

export const EMPTY_SEARCH = {
  mode: "rent",
  propertyTypes: [],
  areas: [],
  bedroomsMin: 1,
  bedroomsMax: 3,
  budgetMin: "",
  budgetMax: "",
  currency: "ETB",
  timing: "",
  furnishing: "any"
};

/** API row → form value */
export function searchFromRow(row) {
  return {
    name: row.name || "",
    mode: row.mode,
    propertyTypes: row.property_types || [],
    areas: row.areas || [],
    bedroomsMin: row.bedrooms_min ?? "",
    bedroomsMax: row.bedrooms_max ?? "",
    budgetMin: row.budget_min != null ? Number(row.budget_min) : "",
    budgetMax: row.budget_max != null ? Number(row.budget_max) : "",
    currency: row.currency || "ETB",
    timing: row.timing || "",
    furnishing: row.furnishing || "any"
  };
}

export function OwnerForm({ value, onChange }) {
  const { t } = useLanguage();
  const set = (k) => (x) => onChange({ ...value, [k]: x });
  return (
    <div className="flex flex-col gap-4">
      <Field group label={t("p1_owner_intent")}>
        <Choice options={["rent_out", "sell"]} value={value.intent} onChange={set("intent")} render={(o) => t(`p1_intent_${o}`)} />
      </Field>
      <Field group label={t("p1_owner_type")}>
        <Choice options={PROPERTY_TYPES} value={value.propertyType} onChange={set("propertyType")} render={(o) => t(`p1_type_${o}`)} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("p1_owner_area")}>
          <Select value={value.area || ""} onChange={(e) => set("area")(e.target.value)}>
            <option value="">—</option>
            {SUBCITIES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t("p1_owner_neighbourhood")}>
          <Input value={value.neighbourhood || ""} maxLength={80} onChange={(e) => set("neighbourhood")(e.target.value)} />
        </Field>
      </div>
      <Field group label={t("p1_owner_relationship")}>
        <Choice options={["owner", "family", "mandate"]} value={value.relationship} onChange={set("relationship")} render={(o) => t(`p1_rel_${o}`)} />
      </Field>
    </div>
  );
}

export function AgentForm({ value, onChange }) {
  const { t } = useLanguage();
  const set = (k) => (x) => onChange({ ...value, [k]: x });
  const independent = value.agencyName === "Independent agent";
  return (
    <div className="flex flex-col gap-4">
      <Field group label={t("p1_agent_agency")}>
        <Input
          aria-label={t("p1_agent_agency")}
          value={independent ? "" : value.agencyName || ""}
          disabled={independent}
          maxLength={120}
          onChange={(e) => set("agencyName")(e.target.value)}
        />
        <label className="mt-1 flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={independent}
            onChange={(e) => set("agencyName")(e.target.checked ? "Independent agent" : "")}
          />
          {t("p1_agent_independent")}
        </label>
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("p1_agent_position")}>
          <Input value={value.position || ""} maxLength={80} onChange={(e) => set("position")(e.target.value)} />
        </Field>
        <Field label={t("p1_agent_license")} hint={t("p1_agent_license_upload_note")}>
          <Input value={value.licenseNumber || ""} maxLength={60} onChange={(e) => set("licenseNumber")(e.target.value)} />
        </Field>
      </div>
      <Field label={t("p1_agent_office")}>
        <Input value={value.officeAddress || ""} maxLength={200} onChange={(e) => set("officeAddress")(e.target.value)} />
      </Field>
      <Field group label={t("p1_agent_areas")}>
        <Choice multi options={SUBCITIES} value={value.areasServed} onChange={set("areasServed")} />
      </Field>
      <Field group label={t("p1_agent_focus")}>
        <Choice multi options={AGENT_FOCUS} value={value.focus} onChange={set("focus")} render={(o) => t(`p1_agent_focus_${o}`)} />
      </Field>
      <Field group label={t("p1_agent_types")}>
        <Choice
          multi
          options={AGENT_PROPERTY_TYPES}
          value={value.propertyTypes}
          onChange={set("propertyTypes")}
          render={(o) => t(`p1_agent_type_${o}`)}
        />
      </Field>
      <Field group label={t("p1_agent_client_budget")} hint={t("p1_agent_client_budget_hint")}>
        <div className="flex flex-col gap-2">
          <Choice options={["ETB", "USD"]} value={value.budgetCurrency || "ETB"} onChange={set("budgetCurrency")} />
          <NumberPair
            min={value.clientBudgetMin ?? ""}
            max={value.clientBudgetMax ?? ""}
            onMin={set("clientBudgetMin")}
            onMax={set("clientBudgetMax")}
            step="1000"
            labelMin={t("p1_budget_min")}
            labelMax={t("p1_budget_max")}
          />
        </div>
      </Field>
      {(value.focus || []).includes("rent") || !(value.focus || []).length ? (
        <Field group label={t("p1_agent_rental_duration")}>
          <NumberPair
            min={value.rentalMonthsMin ?? ""}
            max={value.rentalMonthsMax ?? ""}
            onMin={set("rentalMonthsMin")}
            onMax={set("rentalMonthsMax")}
            labelMin={t("p1_months_min")}
            labelMax={t("p1_months_max")}
          />
        </Field>
      ) : null}
      <Field group label={t("p1_agent_volume")}>
        <Choice options={LISTING_VOLUMES} value={value.listingVolume} onChange={set("listingVolume")} />
      </Field>
      <Field group label={t("p1_agent_channels")}>
        <Choice multi options={AGENT_CHANNELS} value={value.currentChannels} onChange={set("currentChannels")} />
      </Field>
      <Field group label={t("p1_agent_feed")} hint={value.wantsFeed === "yes" ? t("p1_agent_feed_yes") : null}>
        <Choice options={["yes", "no"]} value={value.wantsFeed} onChange={set("wantsFeed")} render={(o) => t(`p1_${o}`)} />
      </Field>
    </div>
  );
}

export function DeveloperForm({ value, onChange }) {
  const { t } = useLanguage();
  const set = (k) => (x) => onChange({ ...value, [k]: x });
  return (
    <div className="flex flex-col gap-4">
      <Field label={t("p1_dev_company")}>
        <Input value={value.companyName || ""} maxLength={120} onChange={(e) => set("companyName")(e.target.value)} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("p1_dev_contact")}>
          <Input value={value.contactPerson || ""} maxLength={80} onChange={(e) => set("contactPerson")(e.target.value)} />
        </Field>
        <Field label={t("p1_dev_position")}>
          <Input value={value.position || ""} maxLength={80} onChange={(e) => set("position")(e.target.value)} />
        </Field>
      </div>
      <Field label={t("p1_dev_projects")}>
        <Textarea
          rows={3}
          value={value.projects || ""}
          maxLength={500}
          placeholder={t("p1_dev_projects_ph")}
          onChange={(e) => set("projects")(e.target.value)}
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("p1_dev_sales_phone")}>
          <Input type="tel" value={value.salesPhone || ""} maxLength={30} onChange={(e) => set("salesPhone")(e.target.value)} />
        </Field>
        <Field label={t("p1_dev_sales_email")}>
          <Input type="email" value={value.salesEmail || ""} maxLength={120} onChange={(e) => set("salesEmail")(e.target.value)} />
        </Field>
      </div>
      <p className="text-xs text-muted">{t("p1_agent_license_upload_note")}</p>
    </div>
  );
}

export function ServiceProviderForm({ value, onChange }) {
  const { t } = useLanguage();
  const set = (k) => (x) => onChange({ ...value, [k]: x });
  return (
    <div className="flex flex-col gap-4">
      <Field group label={t("p1_sp_category")}>
        <Choice options={SP_CATEGORIES} value={value.category} onChange={set("category")} render={(o) => t(`p1_sp_cat_${o}`)} />
      </Field>
      <Field label={t("p1_dev_company")}>
        <Input value={value.companyName || ""} maxLength={120} onChange={(e) => set("companyName")(e.target.value)} />
      </Field>
      <Field label={t("p1_dev_contact")}>
        <Input value={value.contactPerson || ""} maxLength={80} onChange={(e) => set("contactPerson")(e.target.value)} />
      </Field>
      <Field group label={t("p1_agent_areas")}>
        <Choice multi options={SUBCITIES} value={value.areasServed} onChange={set("areasServed")} />
      </Field>
      <Field label={t("p1_sp_license")}>
        <Input value={value.licenseNumber || ""} maxLength={60} onChange={(e) => set("licenseNumber")(e.target.value)} />
      </Field>
    </div>
  );
}

export const ROLE_FORMS = {
  owner: OwnerForm,
  agent: AgentForm,
  developer: DeveloperForm,
  service_provider: ServiceProviderForm
};

/** Small helper for keeping a form value in state. */
export function useFormValue(initial) {
  return useState(initial);
}
