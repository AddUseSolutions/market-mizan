import { useState } from "react";
import { Link } from "react-router-dom";
import api from "../api";
import { Container, Section } from "../components/ui";
import { useLanguage } from "../context/LanguageContext";

export default function ForgotPasswordPage() {
  const { t } = useLanguage();
  const [email, setEmail] = useState("");
  const [state, setState] = useState("idle"); // idle | sending | sent | error
  const [error, setError] = useState("");

  async function submit(e) {
    e.preventDefault();
    setState("sending");
    setError("");
    try {
      await api.post("/auth/forgot-password", { identifier: email.trim() });
      setState("sent");
    } catch (err) {
      setError(err?.response?.data?.message || "Something went wrong. Please try again.");
      setState("error");
    }
  }

  return (
    <Section className="min-h-[70svh]">
      <Container className="max-w-md">
        <div className="rounded-3xl border border-line bg-white p-6 shadow-card sm:p-8">
          <p className="text-xs font-bold uppercase tracking-[0.16em] text-primary">Password reset</p>
          <h1 className="mt-2 font-heading text-2xl font-bold text-brand-deep">{t("loginForgotPassword")}</h1>

          {state === "sent" ? (
            <div className="mt-5 space-y-4" role="status">
              <p className="text-sm leading-relaxed text-brand-deep">
                If an account exists for <strong>{email.trim()}</strong>, we just sent a link to choose a new password
                to the email address of that account. It is valid for 60 minutes. Check your spam folder too.
              </p>
              <Link to="/login" className="inline-block text-sm font-semibold text-primary hover:underline">
                Back to login
              </Link>
            </div>
          ) : (
            <form className="mt-5 space-y-4" onSubmit={submit}>
              <p className="text-sm leading-relaxed text-muted">
                Enter your phone number or the email of your account. We send a link to choose a new password to the
                email address of your account. No email on your account? Log in with a code instead.
              </p>
              <label className="flex flex-col gap-1.5 text-sm">
                <span className="font-semibold text-brand-deep">Phone number or email</span>
                <input
                  type="text"
                  required
                  autoComplete="username"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="rounded-xl border border-line bg-white px-3 py-3 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                  placeholder="0911 234 567 or name@example.com"
                />
              </label>
              {error ? <p className="text-sm text-destructive">{error}</p> : null}
              <button
                type="submit"
                disabled={state === "sending"}
                className="w-full rounded-2xl bg-primary px-5 py-3.5 text-sm font-semibold text-white shadow-soft transition-colors hover:bg-primary-dark disabled:opacity-50"
              >
                {state === "sending" ? "Sending…" : "Send reset link"}
              </button>
              <Link to="/login" className="block text-center text-sm font-medium text-primary hover:underline">
                Back to login
              </Link>
            </form>
          )}
        </div>
      </Container>
    </Section>
  );
}
