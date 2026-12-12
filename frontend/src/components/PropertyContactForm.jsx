import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { cleanTitle } from "../utils/cleanTitle";
import { getListingRef } from "../utils/listingRef";
import { buildContactFormWhatsAppMessage, buildWhatsAppUrl, getPropertyPageUrl } from "../utils/whatsapp";
import { heuristicTriage, prependInquiryScore } from "../utils/inquiryScore";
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
    const triage = heuristicTriage({ subject, body: `${waText}\n${questions}` });
    const url = buildWhatsAppUrl(prependInquiryScore(waText, triage));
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
        {saved ? (
          <p className="text-sm font-medium text-success" role="status">{t("contactSavedThanks")}</p>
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
