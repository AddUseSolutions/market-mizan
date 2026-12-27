import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { cleanTitle } from "../utils/cleanTitle";
import { getListingRef } from "../utils/listingRef";
import { buildContactFormWhatsAppMessage, buildWhatsAppUrl, getPropertyPageUrl } from "../utils/whatsapp";
import api from "../api";
import { useLanguage } from "../context/LanguageContext";
import { useAuth } from "../context/AuthContext";
import { PHASE1 } from "../phase1/flag";
import { track } from "../utils/track";
import { Input, Textarea, Button, Card, CardContent } from "./ui";

function propertyReferenceLabel(property) {
  if (!property) return "";
  const ref = getListingRef(property) || property.property_id || "—";
  const title = cleanTitle(property.title) || property.title || "—";
  return `${ref} · ${title}`;
}

const fieldLabel = "flex flex-col gap-1.5 text-sm";

export default function PropertyContactForm({
  property,
  inModal = false,
  onClose = null,
  formTitle = null,
  serviceLabel = null,
  initialSubject = null
}) {
  const { t } = useLanguage();
  const propertyReference = useMemo(() => propertyReferenceLabel(property), [property]);
  const propertyUrl = useMemo(() => getPropertyPageUrl(property), [property]);
  const subject = initialSubject || serviceLabel || t("contactPropertyInquiry");
  const title = formTitle || t("contactUs");

  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [questions, setQuestions] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(false);
  const [consent, setConsent] = useState(false);

  useEffect(() => {
    setError(null);
  }, [initialSubject, serviceLabel, property?.property_id]);

  const { user: authUser } = useAuth();
  useEffect(() => {
    if (!PHASE1 || !authUser) return;
    setFirstName((v) => v || authUser.firstName || "");
    setLastName((v) => v || authUser.lastName || "");
    setEmail((v) => v || authUser.email || "");
    setPhone((v) => v || authUser.phone || "");
  }, [authUser]);

  function campaignFields() {
    const params = new URLSearchParams(window.location.search);
    const utm = {};
    for (const key of ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "gclid"]) {
      const value = params.get(key);
      if (value) utm[key] = value;
    }
    return utm;
  }

  async function storeEnquiry() {
    if (!consent) {
      setError(t("contactConsentRequired"));
      return false;
    }
    await api.post("/contact", {
      firstName,
      lastName,
      email,
      phone,
      message: questions,
      subject,
      propertyId: property?.property_id,
      propertyTitle: property?.title,
      detailUrl: propertyUrl,
      pageUrl: window.location.href,
      propertyAddress: [property?.canonical_area, property?.location_area, property?.location_city].filter(Boolean).join(", "),
      serviceLabel: serviceLabel || undefined,
      utm: campaignFields()
    });
    track("contact_form_submit", {
      label: subject,
      propertyId: property?.property_id,
      value: property?.price_usd
    });
    return true;
  }

  async function handleSend(e) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const ok = await storeEnquiry();
      if (ok) setSaved(true);
    } catch (err) {
      setError(err?.response?.data?.message || t("contactSendError"));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleWhatsApp(e) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    const waText = buildContactFormWhatsAppMessage({
      firstName,
      lastName,
      email,
      phone,
      subject,
      listingRef: getListingRef(property),
      propertyReference,
      propertyUrl,
      questions,
      serviceLabel
    });
    // The customer sends this text from their own phone: only their message, never internal scoring.
    const url = buildWhatsAppUrl(waText);
    // Already sent through the form: only open WhatsApp, do not store the same enquiry again.
    if (saved) {
      setSubmitting(false);
      if (url) {
        track("whatsapp_click", { label: subject, propertyId: property?.property_id, value: property?.price_usd });
        window.open(url, "_blank", "noopener,noreferrer");
      }
      return;
    }
    // WhatsApp never waits for the form: with an empty form it opens straight away
    // (the conversation itself is the lead). A filled form with consent is also stored.
    const filled = consent && firstName.trim() && (email.trim() || phone.trim());
    if (!filled) {
      setSubmitting(false);
      if (url) {
        track("whatsapp_click", { label: subject, propertyId: property?.property_id, value: property?.price_usd });
        window.open(url, "_blank", "noopener,noreferrer");
      }
      return;
    }
    try {
      const ok = await storeEnquiry();
      if (!ok) return;
      setSaved(true);
      if (url) {
        track("whatsapp_click", {
          label: subject,
          propertyId: property?.property_id,
          value: property?.price_usd
        });
        window.open(url, "_blank", "noopener,noreferrer");
      }
    } catch (err) {
      setError(err?.response?.data?.message || t("contactSendError"));
    } finally {
      setSubmitting(false);
    }
  }

  const content = (
    <>
      <h2 id="contact-form-title" className="mb-4 text-xl font-semibold text-heading">
        {title}
      </h2>
      {saved ? (
        <div className="flex flex-col gap-4 rounded-2xl border border-success/30 bg-success/5 p-5" role="status" aria-live="polite">
          <div className="flex items-start gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-success text-lg font-bold text-white" aria-hidden>
              ✓
            </span>
            <div>
              <p className="font-semibold text-heading">{t("contactSavedThanks")}</p>
              <p className="mt-1 text-sm text-muted">{email}</p>
            </div>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button type="button" variant="whatsapp" onClick={handleWhatsApp}>
              {t("contactContinueWhatsApp")}
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setSaved(false);
                setQuestions("");
              }}
            >
              {t("contactSendAnother")}
            </Button>
          </div>
        </div>
      ) : (
      <form className="flex flex-col gap-4" onSubmit={handleSend} noValidate>
        <label className={fieldLabel}>
          <span className="font-medium">{t("contactSubject")}</span>
          <Input type="text" name="subject" value={subject} readOnly aria-readonly="true" className="bg-line/30" />
        </label>
        <label className={fieldLabel}>
          <span className="font-medium">{t("contactReference")}</span>
          <Input type="text" name="propertyReference" value={propertyReference} readOnly aria-readonly="true" className="bg-line/30" />
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className={fieldLabel}>
            <span className="font-medium">{t("contactFirstName")}</span>
            <Input type="text" name="firstName" autoComplete="given-name" required value={firstName} onChange={(e) => setFirstName(e.target.value)} maxLength={80} />
          </label>
          <label className={fieldLabel}>
            <span className="font-medium">{t("contactLastName")}</span>
            <Input type="text" name="lastName" autoComplete="family-name" required value={lastName} onChange={(e) => setLastName(e.target.value)} maxLength={80} />
          </label>
        </div>
        <label className={fieldLabel}>
          <span className="font-medium">{t("contactEmail")}</span>
          <Input type="email" name="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className={fieldLabel}>
          <span className="font-medium">{t("contactPhone")}</span>
          <Input type="tel" name="phone" autoComplete="tel" required value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={40} />
        </label>
        <label className={fieldLabel}>
          <span className="font-medium">{t("contactQuestions")}</span>
          <Textarea name="questions" rows={5} value={questions} onChange={(e) => setQuestions(e.target.value)} placeholder={t("contactQuestionsPlaceholder")} maxLength={5000} />
        </label>

        <label className="flex items-start gap-2 text-sm text-muted">
          <input
            type="checkbox"
            className="mt-1"
            checked={consent}
            onChange={(e) => setConsent(e.target.checked)}
            required
          />
          <span>
            {t("contactConsent")}{" "}
            <Link to="/privacy" className="font-medium text-primary hover:underline">
              {t("privacyTitle")}
            </Link>
            .
          </span>
        </label>

        {error ? (
          <p className="text-sm text-destructive" role="alert">{error}</p>
        ) : null}

        <div className="flex flex-col gap-2 sm:flex-row">
          <Button type="submit" disabled={submitting}>
            {submitting ? t("contactSending") : t("contactSend")}
          </Button>
          <Button type="button" variant="whatsapp" disabled={submitting} onClick={handleWhatsApp}>
            {t("contactContinueWhatsApp")}
          </Button>
        </div>
      </form>
      )}
    </>
  );

  if (inModal) {
    return <div>{content}</div>;
  }

  return (
    <Card>
      <CardContent aria-labelledby="contact-form-title">{content}</CardContent>
    </Card>
  );
}
