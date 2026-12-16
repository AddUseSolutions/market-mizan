import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import api from "../api";
import { Button } from "./ui";
import { draftFromProperty } from "./ListingDraftForm";
import { CANONICAL_SUBCITIES } from "../utils/areaOptions";
import { cn } from "../utils/cn";

/**
 * Inline editing on the listing detail page: the page itself turns into the form.
 *  - admin: saves straight to the live listing (PATCH /admin/properties/:id)
 *  - owner of a Market Mizan listing: submits a revision for approval
 *  - agency broker on a partner listing: title / status / price / area only
 */

function editModeFor(property, isAdmin) {
  if (isAdmin) return "admin";
  const needsReview =
    property?.listing_origin === "verified" || String(property?.source_website || "").includes("market-mizan");
  return needsReview ? "review" : "agency";
}

const AGENCY_FIELDS = new Set(["title", "listingMode", "priceEtb", "locationArea"]);
const REVIEW_FIELDS = new Set([
  "title",
  "listingMode",
  "propertyType",
  "priceEtb",
  "sizeM2",
  "landAreaM2",
  "bedrooms",
  "bathrooms",
  "locationArea",
  "description"
]);

function draftFrom(property) {
  const status = String(property?.property_status || "").toLowerCase();
  const feats = Array.isArray(property?.features) ? property.features : [];
  return {
    title: property?.title || "",
    listingMode: status.includes("sale") ? "for_sale" : "for_rent",
    propertyType: property?.property_type || "",
    priceEtb: property?.price_etb ?? "",
    sizeM2: property?.property_size_m2 ?? "",
    landAreaM2: property?.land_area_m2 ?? "",
    bedrooms: property?.bedrooms ?? "",
    bathrooms: property?.bathrooms ?? "",
    furnished: property?.furnished == null ? "" : property.furnished ? "yes" : "no",
    description: property?.description_original || property?.description || "",
    features: feats.join("\n"),
    locationArea: property?.canonical_area || property?.location_area || "",
    locationDistrict: property?.location_district || "",
    floor: property?.floor ?? "",
    garage: property?.garage ?? ""
  };
}

function toPayloadValue(key, value) {
  if (key === "furnished") return value === "" ? null : value === "yes";
  if (["priceEtb", "sizeM2", "landAreaM2", "bedrooms", "bathrooms", "floor", "garage"].includes(key)) {
    return value === "" || value == null ? null : Number(value);
  }
  return value;
}

export function useListingEditor(property, { isAdmin = false, onSaved } = {}) {
  const [searchParams, setSearchParams] = useSearchParams();
  const wantEdit = searchParams.get("edit") === "1" || searchParams.get("edit") === "true";
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(() => draftFrom(property));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const canEdit = Boolean(property?.can_edit && property?.property_id);
  const mode = editModeFor(property, isAdmin);
  const original = useMemo(() => draftFrom(property), [property]);

  useEffect(() => {
    setDraft(draftFrom(property));
    setError("");
  }, [property]);

  useEffect(() => {
    if (wantEdit && canEdit) setEditing(true);
  }, [wantEdit, canEdit]);

  const changedKeys = Object.keys(draft).filter((k) => String(draft[k] ?? "") !== String(original[k] ?? ""));

  function allowed(key) {
    if (mode === "admin") return true;
    if (mode === "review") return REVIEW_FIELDS.has(key);
    return AGENCY_FIELDS.has(key);
  }

  function set(key, value) {
    setDraft((d) => ({ ...d, [key]: value }));
  }

  function clearEditParam() {
    if (!wantEdit) return;
    const next = new URLSearchParams(searchParams);
    next.delete("edit");
    setSearchParams(next, { replace: true });
  }

  function start() {
    setNotice("");
    setError("");
    setDraft(draftFrom(property));
    setEditing(true);
  }

  function cancel() {
    setDraft(draftFrom(property));
    setError("");
    setEditing(false);
    clearEditParam();
  }

  async function save() {
    if (!changedKeys.length) {
      cancel();
      return;
    }
    setSaving(true);
    setError("");
    try {
      const id = encodeURIComponent(property.property_id);
      if (mode === "admin") {
        const body = {};
        for (const k of changedKeys) body[k] = toPayloadValue(k, draft[k]);
        await api.patch(`/admin/properties/${id}`, body);
        setNotice("Saved. The listing is updated.");
      } else if (mode === "review") {
        const base = draftFromProperty(property);
        const r = await api.post(`/properties/${id}/revision`, {
          ...base,
          title: draft.title,
          listingMode: draft.listingMode,
          propertyType: draft.propertyType,
          priceEtb: draft.priceEtb,
          sizeM2: draft.sizeM2,
          landAreaM2: draft.landAreaM2,
          bedrooms: draft.bedrooms,
          bathrooms: draft.bathrooms,
          locationArea: draft.locationArea,
          notes: draft.description
        });
        setNotice(r.data?.message || "Changes submitted. We review them before they go live.");
      } else {
        await api.patch(`/roles/agency/listings/${id}`, {
          title: draft.title,
          property_status: draft.listingMode === "for_sale" ? "For Sale" : "For Rent",
          price_etb: draft.priceEtb || null,
          location_area: draft.locationArea || null
        });
        setNotice("Saved.");
      }
      setEditing(false);
      clearEditParam();
      if (typeof onSaved === "function") onSaved();
    } catch (e) {
      setError(e.response?.data?.message || "Could not save the changes.");
    } finally {
      setSaving(false);
    }
  }

  return { canEdit, editing, mode, draft, set, allowed, start, cancel, save, saving, error, notice, changedKeys };
}

const inputBase =
  "w-full rounded-lg border border-dashed border-primary/50 bg-primary/5 px-2 py-1 text-text outline-none transition focus:border-solid focus:border-primary focus:bg-surface focus:ring-2 focus:ring-primary/20 disabled:cursor-not-allowed disabled:border-line disabled:bg-transparent disabled:opacity-60";

export function InlineInput({ ed, field, className, type = "text", ...rest }) {
  const changed = ed.changedKeys.includes(field);
  return (
    <input
      type={type}
      inputMode={type === "number" ? "decimal" : undefined}
      className={cn(inputBase, changed && "border-solid border-gold bg-gold/10", className)}
      value={ed.draft[field] ?? ""}
      disabled={!ed.allowed(field) || ed.saving}
      onChange={(e) => ed.set(field, e.target.value)}
      data-edit-field={field}
      {...rest}
    />
  );
}

export function InlineTextarea({ ed, field, className, rows = 6, ...rest }) {
  const changed = ed.changedKeys.includes(field);
  return (
    <textarea
      rows={rows}
      className={cn(inputBase, "leading-relaxed", changed && "border-solid border-gold bg-gold/10", className)}
      value={ed.draft[field] ?? ""}
      disabled={!ed.allowed(field) || ed.saving}
      onChange={(e) => ed.set(field, e.target.value)}
      data-edit-field={field}
      {...rest}
    />
  );
}

export function InlineSelect({ ed, field, options, className, placeholder = "—" }) {
  const changed = ed.changedKeys.includes(field);
  return (
    <select
      className={cn(inputBase, changed && "border-solid border-gold bg-gold/10", className)}
      value={ed.draft[field] ?? ""}
      disabled={!ed.allowed(field) || ed.saving}
      onChange={(e) => ed.set(field, e.target.value)}
      data-edit-field={field}
    >
      <option value="">{placeholder}</option>
      {options.map((o) => {
        const value = typeof o === "string" ? o : o.value;
        const label = typeof o === "string" ? o : o.label;
        return (
          <option key={value} value={value}>
            {label}
          </option>
        );
      })}
    </select>
  );
}

export const SUBCITY_OPTIONS = CANONICAL_SUBCITIES;
export const MODE_OPTIONS = [
  { value: "for_rent", label: "For rent" },
  { value: "for_sale", label: "For sale" }
];
export const FURNISHED_OPTIONS = [
  { value: "yes", label: "Furnished" },
  { value: "no", label: "Unfurnished" }
];

/** Sidebar card in place of the price box while editing. */
export function InlinePriceCard({ ed }) {
  return (
    <aside
      aria-label="Edit key figures"
      className="min-w-0 overflow-hidden rounded-2xl border-2 border-primary/40 bg-surface shadow-card lg:sticky lg:top-24"
    >
      <div className="bg-primary px-5 py-5">
        <p className="text-xs font-semibold uppercase tracking-wide text-white/80">Price (ETB)</p>
        <InlineInput
          ed={ed}
          field="priceEtb"
          type="number"
          min="0"
          className="mt-2 border-white/50 bg-white text-xl font-bold text-brand-deep"
          aria-label="Price in ETB"
        />
        <p className="mt-1 text-xs text-white/80">
          {ed.draft.listingMode === "for_rent" ? "Per month. USD and price per m² are calculated." : "Total price. USD and price per m² are calculated."}
        </p>
      </div>
      <div className="space-y-4 p-5">
        <label className="block text-sm">
          <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-primary">Listing</span>
          <InlineSelect ed={ed} field="listingMode" options={MODE_OPTIONS} />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-primary">Object type</span>
          <InlineInput ed={ed} field="propertyType" placeholder="e.g. Apartment" />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-primary">Sub-city</span>
          <InlineSelect ed={ed} field="locationArea" options={SUBCITY_OPTIONS} placeholder="Select…" />
        </label>
      </div>
    </aside>
  );
}

/** Key-fact cards with inputs in place of the values. */
export function InlineFactCards({ ed, className }) {
  const items = [
    { field: "bedrooms", label: "Bedrooms", type: "number" },
    { field: "bathrooms", label: "Baths", type: "number" },
    { field: "sizeM2", label: "Living area m²", type: "number" },
    { field: "landAreaM2", label: "Land area m²", type: "number" }
  ];
  return (
    <div className={cn("grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5", className)} role="list" aria-label="Edit key facts">
      {items.map((it) => (
        <label key={it.field} className="rounded-xl border border-line bg-surface p-4 shadow-soft" role="listitem">
          <InlineInput ed={ed} field={it.field} type={it.type} min="0" className="text-lg font-bold text-brand-deep" />
          <span className="mt-1 block text-sm text-muted">{it.label}</span>
        </label>
      ))}
      <label className="rounded-xl border border-line bg-surface p-4 shadow-soft" role="listitem">
        <InlineSelect ed={ed} field="furnished" options={FURNISHED_OPTIONS} placeholder="Not stated" className="text-base font-bold text-brand-deep" />
        <span className="mt-1 block text-sm text-muted">Furnishing</span>
      </label>
    </div>
  );
}

/** Sticky bar at the bottom of the screen while editing. */
export function InlineEditBar({ ed, listingRef, scraped }) {
  if (!ed.editing) return null;
  const n = ed.changedKeys.length;
  const saveLabel = ed.mode === "review" ? "Submit for approval" : "Save";
  return (
    <div className="fixed inset-x-0 bottom-0 z-[150] border-t border-primary/30 bg-surface/95 shadow-[0_-8px_24px_rgba(15,23,42,0.12)] backdrop-blur" role="region" aria-label="Edit listing">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 px-4 py-3">
        <div className="min-w-0 flex-1 text-sm">
          <p className="font-semibold text-brand-deep">
            Editing {listingRef || "listing"} · {n ? `${n} change${n > 1 ? "s" : ""}` : "no changes yet"}
          </p>
          <p className="text-xs text-muted">
            {ed.mode === "admin"
              ? scraped
                ? "Saves live right away. This listing is imported — a later import from the source can overwrite your change."
                : "Saves live right away."
              : ed.mode === "review"
                ? "We review your changes before they replace the live listing."
                : "You can change title, status, price and sub-city."}
          </p>
          {ed.error ? <p className="mt-1 text-sm font-medium text-destructive" role="alert">{ed.error}</p> : null}
        </div>
        <Button type="button" variant="secondary" onClick={ed.cancel} disabled={ed.saving}>
          Cancel
        </Button>
        <Button type="button" variant="primary-gold" onClick={ed.save} disabled={ed.saving || !n}>
          {ed.saving ? "Saving…" : saveLabel}
        </Button>
      </div>
    </div>
  );
}

/** Small entry card in the sidebar (replaces the old separate edit form). */
export function InlineEditEntry({ ed }) {
  if (!ed.canEdit) return null;
  if (ed.editing) return null;
  return (
    <div className="rounded-lg border border-primary/25 bg-brand-muted/20 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-bold uppercase tracking-wide text-primary">{ed.mode === "admin" ? "Admin" : "Your listing"}</p>
          <p className="text-sm text-brand-deep">Edit right here on the page — you see exactly what visitors see.</p>
        </div>
        <Button type="button" variant="primary-gold" onClick={ed.start} data-testid="inline-edit-start">
          Edit listing
        </Button>
      </div>
      {ed.notice ? <p className="mt-3 text-sm text-success" role="status">{ed.notice}</p> : null}
    </div>
  );
}
