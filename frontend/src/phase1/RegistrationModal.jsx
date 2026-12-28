import { FollowLinks } from "../components/Social";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import api from "../api";
import { Modal, Button, Input } from "../components/ui";
import { useLanguage } from "../context/LanguageContext";
import { useAuth } from "../context/AuthContext";
import { cn } from "../utils/cn";
import { Field, Check } from "./fields";
import { ROLES, ROLE_ICON, EMAIL_REQUIRED_ROLES, CHANNELS } from "./options";
import { SeekerForm, EMPTY_SEARCH, ROLE_FORMS } from "./RoleForms";
import { readSignupSource } from "./flag";
import { track } from "../utils/track";

const STEP_INDEX = { role: 1, phone: 2, name: 3, consent: 4, profile: 5 };

function apiError(err) {
  const data = err?.response?.data;
  if (data && typeof data === "object") return data;
  if (err?.response?.status === 429) return { code: "rate_limited" };
  if (err?.response) return { code: "server", status: err.response.status };
  return { code: "network" };
}

export default function RegistrationModal({ reason = "generic", presetRole, startMode = "register", onDone, onCancel }) {
  const { t, lang, setLanguage } = useLanguage();
  const { loginWithToken } = useAuth();

  const [step, setStep] = useState(startMode === "login" ? "phone" : "trigger");
  const [mode, setMode] = useState(startMode); // register | login
  const [role, setRole] = useState(presetRole || "");
  const [phone, setPhone] = useState("");
  const [channel, setChannel] = useState("sms");
  const [codeSent, setCodeSent] = useState(null); // {phoneMasked, devCode}
  const [code, setCode] = useState("");
  const [resendIn, setResendIn] = useState(0);
  const [regToken, setRegToken] = useState("");
  const [verifiedPhone, setVerifiedPhone] = useState("");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [consents, setConsents] = useState({ terms: false, marketing: false });
  const [profile, setProfile] = useState(EMPTY_SEARCH);
  const [errors, setErrors] = useState({});
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [userName, setUserName] = useState("");
  const [config, setConfig] = useState(null);
  const [codeEmail, setCodeEmail] = useState("");
  const [emailLocked, setEmailLocked] = useState(false);

  useEffect(() => {
    api
      .get("/p1/config")
      .then((r) => {
        setConfig(r.data);
        const list = r.data?.channels || [];
        // Start on a channel that actually works here.
        if (list.length && !list.includes("sms")) setChannel(list.includes("whatsapp") ? "whatsapp" : list[0]);
      })
      .catch(() => setConfig({ channels: [] }));
  }, []);

  useEffect(() => {
    if (resendIn <= 0) return undefined;
    const id = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(id);
  }, [resendIn]);

  useEffect(() => {
    setErrors({});
    setMessage("");
  }, [step]);

  useEffect(() => {
    if (role && role !== "seeker" && ROLE_FORMS[role]) setProfile({});
    if (role === "seeker") setProfile(EMPTY_SEARCH);
  }, [role]);

  const emailRequired = useMemo(
    () => EMAIL_REQUIRED_ROLES.includes(role) || (verifiedPhone && !verifiedPhone.startsWith("+251")),
    [role, verifiedPhone]
  );

  const triggerText = t(`p1_trigger_${["contact", "save", "alerts", "list", "browse"].includes(reason) ? reason : "generic"}`);

  // Message for errors without a step-specific text: say what happened when we know it.
  function fallbackMessage(e) {
    if (e?.code === "rate_limited") return t("p1_err_rate_limited");
    if (e?.code === "network") return t("p1_err_network");
    if (e?.code === "email_exists") return t("p1_err_email_exists");
    if (lang !== "am" && e?.message) return e.message;
    return t("p1_err_generic");
  }

  // ---- step handlers ----

  async function sendCode() {
    setBusy(true);
    setMessage("");
    try {
      const r = await api.post("/p1/otp/request", {
        phone,
        channel,
        language: lang === "am" ? "am" : "en",
        ...(channel === "email" ? { email: codeEmail } : {})
      });
      setCodeSent(r.data);
      setResendIn(60);
      setCode("");
    } catch (err) {
      const e = apiError(err);
      if (e.code === "invalid_phone") setErrors({ phone: "x" }), setMessage(t("p1_s2_invalid_phone"));
      else if (e.code === "too_soon") setResendIn(e.retryAfterSeconds || 60);
      else if (e.code === "locked") setMessage(t("p1_s2_locked"));
      else if (e.code === "channel_unavailable" || err?.response?.status === 503) setMessage(t("p1_s2_unavailable"));
      else if (e.code === "email_format") setErrors({ codeEmail: "x" }), setMessage(t("p1_s2_email_invalid"));
      else if (e.code === "no_email_on_file") setMessage(t("p1_s2_no_email_on_file"));
      else setMessage(fallbackMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function verifyCode() {
    setBusy(true);
    setMessage("");
    try {
      const r = await api.post("/p1/otp/verify", { phone: codeSent?.phone || phone, code });
      if (r.data.status === "login") {
        loginWithToken(r.data.token, r.data.user);
        setUserName(r.data.user?.firstName || "");
        setMessage(t("p1_s2_exists"));
        setTimeout(() => onDone(true), 900);
        return;
      }
      setRegToken(r.data.registrationToken);
      setVerifiedPhone(r.data.phone);
      if (r.data.via === "email" && r.data.email) {
        setEmail(r.data.email);
        setEmailLocked(true);
      }
      setMode("register");
      setStep(role ? "name" : "role");
    } catch (err) {
      const e = apiError(err);
      if (e.code === "wrong_code") setMessage(t("p1_s2_wrong", { n: e.triesLeft }));
      else if (e.code === "locked") setMessage(t("p1_s2_locked"));
      else if (e.code === "expired") setMessage(t("p1_s2_expired"));
      else setMessage(fallbackMessage(e));
    } finally {
      setBusy(false);
    }
  }

  function nextFromName() {
    const errs = {};
    if (fullName.trim().length < 2 || fullName.trim().length > 80) errs.fullName = "name_length";
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) errs.email = "email_format";
    if (!email && emailRequired) errs.email = "email_required";
    if (password && password.length < 8) errs.password = "password_short";
    setErrors(errs);
    if (!Object.keys(errs).length) setStep("consent");
  }

  async function submitRegistration() {
    if (!consents.terms) {
      setErrors({ terms: "terms_required" });
      return;
    }
    setBusy(true);
    try {
      const r = await api.post("/p1/register", {
        ...(password ? { password } : {}),
        registrationToken: regToken,
        fullName: fullName.trim(),
        email: email.trim(),
        language: lang === "am" ? "am" : "en",
        roles: [role],
        consents,
        source: readSignupSource()
      });
      loginWithToken(r.data.token, r.data.user);
      track("sign_up", { label: role });
      setUserName(r.data.user?.firstName || fullName.split(" ")[0]);
      setStep("profile");
    } catch (err) {
      const e = apiError(err);
      if (e.code === "registration_expired") {
        setMode("register");
        setCodeSent(null);
        setStep("phone");
        return;
      }
      if (e.errors) {
        setErrors(e.errors);
        if (e.errors.fullName || e.errors.email) setStep("name");
      }
      setMessage(e.code === "phone_exists" ? t("p1_s2_exists") : fallbackMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function saveProfile() {
    setBusy(true);
    setErrors({});
    try {
      if (role === "seeker") await api.post("/p1/me/search-profiles", profile);
      else await api.put(`/p1/me/roles/${role}`, { profile });
      setStep(role === "service_provider" ? "thanks" : "done");
    } catch (err) {
      const e = apiError(err);
      if (e.errors) setErrors(e.errors);
      setMessage(fallbackMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function finishLater() {
    // Partial role answers are kept so the user can continue from the dashboard.
    if (role && role !== "seeker" && Object.keys(profile || {}).length) {
      await api.put(`/p1/me/roles/${role}`, { profile }).catch(() => {});
    }
    onDone(true);
  }

  // ---- render helpers ----

  const progress = STEP_INDEX[step];
  const title = step === "trigger" ? t("p1_trigger_title") : progress ? t(`p1_s${progress}_title`) : t("p1_done_title");

  function Footer({ onBack, onNext, nextLabel, nextDisabled, extra }) {
    return (
      <div className="mt-6 flex flex-wrap items-center justify-between gap-2">
        {onBack ? (
          <Button variant="ghost" onClick={onBack} disabled={busy}>
            {t("p1_back")}
          </Button>
        ) : (
          <span />
        )}
        <div className="flex flex-wrap gap-2">
          {extra}
          {onNext ? (
            <Button onClick={onNext} disabled={busy || nextDisabled}>
              {nextLabel || t("p1_next")}
            </Button>
          ) : null}
        </div>
      </div>
    );
  }

  const msg = message ? (
    <p className="mt-3 rounded-lg bg-brand-muted/60 px-3 py-2 text-sm text-brand-deep" role="status">
      {message}
    </p>
  ) : null;

  return (
    <Modal open onClose={() => onCancel()} title={title} className="max-w-xl">
      {progress ? (
        <div className="mb-4">
          <div className="mb-1 text-xs font-medium text-muted">{t("p1_step_of", { n: progress })}</div>
          <div className="h-1.5 overflow-hidden rounded-full bg-line/60">
            <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${(progress / 5) * 100}%` }} />
          </div>
        </div>
      ) : null}

      {step === "trigger" ? (
        <div>
          <p className="text-base text-text">{triggerText}</p>
          {reason === "browse" ? (
            <ul className="mt-4 space-y-2 text-sm text-text" data-testid="guest-benefits">
              {["p1_benefit_alerts", "p1_benefit_compare", "p1_benefit_contact", "p1_benefit_save"].map((k) => (
                <li key={k} className="flex items-start gap-2">
                  <span aria-hidden className="mt-0.5 font-bold text-primary">✓</span>
                  <span>{t(k)}</span>
                </li>
              ))}
            </ul>
          ) : null}
          <div className="mt-6 flex flex-col gap-2 sm:flex-row">
            <Button size="lg" className="flex-1" onClick={() => setStep("role")}>
              {t("p1_continue")}
            </Button>
            <Button
              size="lg"
              variant="secondary"
              className="flex-1"
              onClick={() => {
                setMode("login");
                setStep("phone");
              }}
            >
              {t("p1_have_account")}
            </Button>
          </div>
          {reason === "browse" ? (
            <button type="button" className="mt-4 w-full text-center text-sm text-muted underline" onClick={onCancel}>
              {t("p1_keep_browsing")}
            </button>
          ) : null}
        </div>
      ) : null}

      {step === "role" ? (
        <div className="flex flex-col gap-5">
          <Field group label={t("p1_s1_language")}>
            <div className="inline-flex w-fit rounded-lg border border-line p-0.5">
              {[
                ["am", "አማርኛ"],
                ["en", "English"]
              ].map(([code, label]) => (
                <button
                  key={code}
                  type="button"
                  aria-pressed={lang === code}
                  onClick={() => setLanguage(code)}
                  className={cn("rounded-md px-3 py-1.5 text-sm font-medium", lang === code ? "bg-primary text-white" : "text-muted")}
                >
                  {label}
                </button>
              ))}
            </div>
          </Field>
          <Field group label={t("p1_s1_role")} hint={t("p1_s1_role_hint")} error={errors.roles}>
            <div className="grid gap-2 sm:grid-cols-2">
              {ROLES.map((r) => (
                <button
                  key={r}
                  type="button"
                  aria-pressed={role === r}
                  onClick={() => setRole(r)}
                  className={cn(
                    "flex items-center gap-3 rounded-xl border px-3 py-3 text-left text-sm font-medium transition-colors",
                    role === r ? "border-primary bg-primary/5 text-primary" : "border-line hover:border-primary"
                  )}
                >
                  <span className="text-xl" aria-hidden>
                    {ROLE_ICON[r]}
                  </span>
                  {t(`p1_role_${r}`)}
                </button>
              ))}
            </div>
          </Field>
          <Footer
            onBack={startMode === "login" ? null : () => setStep("trigger")}
            onNext={() => (role ? setStep(regToken ? "name" : "phone") : setErrors({ roles: "pick_role" }))}
          />
        </div>
      ) : null}

      {step === "phone" ? (
        <div className="flex flex-col gap-4">
          <p className="text-sm text-muted">{t("p1_s2_hint")}</p>
          {!codeSent ? (
            <>
              <Field label={t("p1_s2_phone")} hint={t("p1_s2_phone_hint_intl")} error={null}>
                <div className="flex gap-2">
                  {phone.trim().startsWith("+") || phone.trim().startsWith("00") ? null : (
                    <span className="flex items-center rounded-lg border border-line bg-line/30 px-3 text-sm text-muted">+251</span>
                  )}
                  <Input
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    placeholder="0911 234 567"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className={errors.phone ? "border-destructive" : ""}
                  />
                </div>
              </Field>
              <Field group label={t("p1_s2_channel")}>
                <div className="flex flex-wrap gap-2">
                  {["sms", "telegram", "whatsapp", "email"].filter((c) => c !== "email" || !config || (config.channels || []).includes("email")).map((c) => {
                    const available = !config || (config.channels || []).includes(c);
                    return (
                      <button
                        key={c}
                        type="button"
                        disabled={!available}
                        aria-pressed={channel === c}
                        onClick={() => setChannel(c)}
                        className={cn(
                          "rounded-full border px-4 py-1.5 text-sm font-medium",
                          channel === c ? "border-primary bg-primary text-white" : "border-line",
                          !available && "opacity-40"
                        )}
                      >
                        {t(`p1_channel_${c}`)}
                      </button>
                    );
                  })}
                </div>
              </Field>
              {channel === "email" ? (
                <Field label={t("p1_s2_email_for_code")} hint={t("p1_s2_email_for_code_hint")}>
                  <Input
                    type="email"
                    inputMode="email"
                    autoComplete="email"
                    maxLength={120}
                    value={codeEmail}
                    onChange={(e) => setCodeEmail(e.target.value)}
                    className={errors.codeEmail ? "border-destructive" : ""}
                  />
                </Field>
              ) : null}
              <Footer
                onBack={mode === "login" && startMode !== "login" ? () => setStep("trigger") : mode === "register" ? () => setStep("role") : null}
                onNext={sendCode}
                nextLabel={t("p1_s2_send")}
                nextDisabled={phone.replace(/\D/g, "").length < 9}
              />
            </>
          ) : (
            <>
              <p className="text-sm">{t("p1_s2_code_sent", { phone: codeSent.sentTo || codeSent.phoneMasked })}</p>
              {codeSent.devCode ? (
                <p className="rounded-lg border border-dashed border-amber-400 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900">
                  {t("p1_s2_test_code", { code: codeSent.devCode })}
                </p>
              ) : null}
              <Field label={t("p1_s2_code")}>
                <Input
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  className="text-center text-lg tracking-[0.4em]"
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  autoFocus
                />
              </Field>
              <Footer
                onBack={() => setCodeSent(null)}
                onNext={verifyCode}
                nextLabel={t("p1_s2_verify")}
                nextDisabled={code.length !== 6}
                extra={
                  <Button variant="ghost" disabled={resendIn > 0 || busy} onClick={sendCode}>
                    {resendIn > 0 ? t("p1_s2_resend_in", { s: resendIn }) : t("p1_s2_resend")}
                  </Button>
                }
              />
            </>
          )}
          {msg}
        </div>
      ) : null}

      {step === "name" ? (
        <div className="flex flex-col gap-4">
          <Field label={t("p1_s3_name")} error={errors.fullName}>
            <Input autoComplete="name" maxLength={80} value={fullName} onChange={(e) => setFullName(e.target.value)} autoFocus />
          </Field>
          <Field
            label={emailRequired ? t("p1_s3_email") : t("p1_s3_email_optional")}
            hint={emailRequired ? t("p1_s3_email_required_why") : t("p1_s3_email_why")}
            error={errors.email}
          >
            <Input
              type="email"
              autoComplete="email"
              maxLength={120}
              value={email}
              readOnly={emailLocked}
              className={emailLocked ? "bg-line/30" : ""}
              onChange={(e) => setEmail(e.target.value)}
            />
          </Field>
          <Field label={t("p1_s3_password")} hint={t("p1_s3_password_hint")} error={errors.password}>
            <Input
              type="password"
              autoComplete="new-password"
              maxLength={128}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
          <Footer onNext={nextFromName} />
          {msg}
        </div>
      ) : null}

      {step === "consent" ? (
        <div className="flex flex-col gap-4">
          <p className="text-sm text-text">{t("p1_s4_summary")}</p>
          <Link to="/privacy" target="_blank" className="text-sm font-medium text-primary underline">
            {t("p1_s4_read_more")}
          </Link>
          <div className="flex flex-col gap-3 rounded-xl border border-line p-4">
            <Check checked={consents.terms} onChange={(v) => setConsents((c) => ({ ...c, terms: v }))}>
              <span className="font-semibold">{t("p1_s4_terms")}</span>{" "}
              <Link to="/terms" target="_blank" className="text-primary underline">
                ↗
              </Link>
            </Check>
            {errors.terms ? <span className="text-xs text-destructive">{t("p1_s4_terms_required")}</span> : null}
            <div>
              <div className="mb-2 text-sm font-semibold text-primary">{t("p1_s4_channels")}</div>
              <div className="grid grid-cols-2 gap-2">
                {CHANNELS.map((ch) => {
                  const live = !config?.alertChannels || config.alertChannels.includes(ch.replace("channel_", ""));
                  return (
                    <Check key={ch} checked={consents[ch]} onChange={(v) => setConsents((c) => ({ ...c, [ch]: v }))}>
                      {t(`p1_consent_${ch}`)}
                      {live ? null : <span className="ml-1 text-xs text-muted">({t("p1_soon")})</span>}
                    </Check>
                  );
                })}
              </div>
              {config?.alertChannels?.length &&
              !config.alertChannels.some((c) => consents[`channel_${c}`]) &&
              CHANNELS.some((ch) => consents[ch]) ? (
                <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">{t("p1_s4_email_now_hint")}</p>
              ) : null}
            </div>
            <Check checked={consents.marketing} onChange={(v) => setConsents((c) => ({ ...c, marketing: v }))}>
              {t("p1_s4_marketing")}
            </Check>
          </div>
          <Footer onBack={() => setStep("name")} onNext={submitRegistration} />
          {msg}
        </div>
      ) : null}

      {step === "profile" ? (
        <div>
          {role === "seeker" ? (
            <SeekerForm value={profile} onChange={setProfile} errors={errors} />
          ) : ROLE_FORMS[role] ? (
            (() => {
              const Form = ROLE_FORMS[role];
              return <Form value={profile} onChange={setProfile} />;
            })()
          ) : null}
          <Footer
            onNext={saveProfile}
            nextLabel={t("p1_finish")}
            extra={
              <Button variant="ghost" onClick={finishLater} disabled={busy}>
                {t("p1_later")}
              </Button>
            }
          />
          {msg}
        </div>
      ) : null}

      {step === "done" || step === "thanks" ? (
        <div className="text-center">
          <div className="mb-3 text-4xl" aria-hidden>
            ✅
          </div>
          <p className="text-lg font-semibold">{t("p1_done_body", { name: userName || fullName.split(" ")[0] })}</p>
          {step === "thanks" ? <p className="mt-2 text-sm text-muted">{t("p1_sp_thanks")}</p> : null}
          <div className="mt-5 flex flex-col items-center gap-2">
            <p className="text-sm text-muted">{t("followMizanHint")}</p>
            <FollowLinks />
          </div>
          <Button className="mt-6" size="lg" onClick={() => onDone(true)}>
            {t("p1_continue")}
          </Button>
        </div>
      ) : null}
    </Modal>
  );
}
