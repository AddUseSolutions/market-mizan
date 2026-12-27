import { getContactPhoneDigits } from "./contactInfo";
import { getListingRef } from "./listingRef";

const FALLBACK_SITE = "https://mmizan.com";

export function getWhatsAppDigits() {
  return getContactPhoneDigits();
}

export function buildWhatsAppUrl(text) {
  const digits = getWhatsAppDigits();
  if (!digits) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

/** Public listing URL so the inbox recipient can open the property directly. */
export function getPropertyPageUrl(property) {
  const id = property?.property_id;
  if (!id) return "";
  const origin =
    typeof window !== "undefined" && window.location?.origin
      ? window.location.origin.replace(/\/$/, "")
      : FALLBACK_SITE;
  // Prefer production brand domain when running on localhost previews.
  const base = /localhost|127\.0\.0\.1/.test(origin) ? FALLBACK_SITE : origin;
  return `${base}/property/${encodeURIComponent(id)}`;
}

function referenceOf(property) {
  return getListingRef(property) || property?.property_id || "—";
}

function greeting(ref) {
  return ref && ref !== "—" ? `Hello Mizan, [Ref ${ref}]` : "Hello Mizan,";
}

export function buildPropertyInquiryMessage(property, addressLine) {
  const title = property?.title || property?.property_id || "—";
  const ref = referenceOf(property);
  const link = getPropertyPageUrl(property);

  const lines = [
    greeting(ref),
    "",
    "I have a question about this property:",
    title,
    `Reference: ${ref}`
  ];

  if (link) lines.push(`Link: ${link}`);
  if (addressLine) lines.push(`Location: ${addressLine}`);

  return lines.join("\n");
}

export function buildPropertyFormPrefillMessage(property, addressLine) {
  const title = property?.title || property?.property_id || "—";
  const ref = referenceOf(property);
  const link = getPropertyPageUrl(property);

  const lines = [
    greeting(ref),
    "",
    "I am interested in this property:",
    "",
    `Property: ${title}`,
    `Reference: ${ref}`
  ];

  if (link) lines.push(`Link: ${link}`);
  if (addressLine) lines.push(`Location: ${addressLine}`);
  lines.push("", "");

  return lines.join("\n");
}

export function buildPropertyReferenceTitle(property) {
  const ref = referenceOf(property);
  const title = property?.title || "—";
  return `${ref} · ${title}`;
}

export function buildContactFormWhatsAppMessage({
  firstName,
  lastName,
  email,
  phone,
  subject,
  listingRef,
  propertyReference,
  propertyUrl,
  questions,
  serviceLabel
}) {
  const name = `${firstName} ${lastName}`.trim();
  const questionBlock = questions?.trim() || "";

  const lines = [listingRef ? `Hello Mizan Team, [Ref ${listingRef}]` : "Hello Mizan Team,", ""];

  if (listingRef) lines.push(`Listing reference: ${listingRef}`);
  lines.push(`Subject: ${subject?.trim() || "Property inquiry"}`);
  if (propertyReference) lines.push(`Reference / Title: ${propertyReference}`);
  if (propertyUrl) lines.push(`Property link: ${propertyUrl}`);
  if (serviceLabel) lines.push(`Service: ${serviceLabel}`);

  lines.push("", "I am interested in the property and would like further assistance.");
  if (questionBlock) lines.push("Here are my questions:", "", questionBlock);
  lines.push("", "Please contact me asap.");
  if (name) lines.push("", "Best,", name);
  // Empty fields are left out: WhatsApp no longer waits for the form to be filled.
  if (email?.trim() || phone?.trim()) lines.push("");
  if (email?.trim()) lines.push(`Email: ${email.trim()}`);
  if (phone?.trim()) lines.push(`Phone: ${phone.trim()}`);

  return lines.join("\n");
}

export function buildHolisticServiceMessage(service, property) {
  const title = property?.title || property?.property_id || "—";
  const ref = referenceOf(property);
  const link = getPropertyPageUrl(property);

  const lines = [
    greeting(ref),
    "",
    "I am interested in holistic services:",
    `• ${service.label} — ${service.desc}`,
    "",
    `Property: ${title}`,
    `Reference: ${ref}`
  ];

  if (link) lines.push(`Link: ${link}`);
  lines.push("", "Rental or purchase — please connect me with the right expert.");

  return lines.join("\n");
}
