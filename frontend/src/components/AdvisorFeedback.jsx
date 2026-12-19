import { useState } from "react";
import api from "../api";
import { useAuth } from "../context/AuthContext";
import { Button } from "./ui";

/** Comment box under Advisor pages. Sends to the team inbox via the contact endpoint. */
export default function AdvisorFeedback({ pageTitle }) {
  const { user } = useAuth();
  const [name, setName] = useState(() => [user?.firstName || user?.first_name, user?.lastName || user?.last_name].filter(Boolean).join(" "));
  const [email, setEmail] = useState(user?.email || "");
  const [message, setMessage] = useState("");
  const [state, setState] = useState({ sending: false, done: false, error: "" });

  async function submit(e) {
    e.preventDefault();
    if (!message.trim()) return setState((s) => ({ ...s, error: "Please write your comment." }));
    const [first, ...rest] = name.trim().split(/\s+/);
    if (!first) return setState((s) => ({ ...s, error: "Please enter your name." }));
    setState({ sending: true, done: false, error: "" });
    try {
      await api.post("/contact", {
        firstName: first,
        lastName: rest.join(" ") || "-",
        email: email.trim(),
        message: message.trim(),
        subject: `Advisor comment: ${pageTitle}`.slice(0, 200),
        leadType: "advisor_feedback",
        pageUrl: window.location.href
      });
      setState({ sending: false, done: true, error: "" });
      setMessage("");
    } catch (err) {
      setState({ sending: false, done: false, error: err.response?.data?.message || "Could not send. Please try again." });
    }
  }

  const input =
    "w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-text outline-none focus:border-primary focus:ring-2 focus:ring-primary/20";

  return (
    <section className="mt-12 rounded-2xl border border-line bg-surface p-5 sm:p-6" aria-labelledby="advisor-feedback-title">
      <h2 id="advisor-feedback-title" className="text-lg font-semibold text-heading">
        Comments on this guide?
      </h2>
      <p className="mt-1 text-sm text-muted">Something missing, unclear or wrong? Tell us and we will improve it.</p>
      {state.done ? (
        <p className="mt-4 text-sm font-medium text-success" role="status">
          Thank you, your comment was sent to the Mizan team.
        </p>
      ) : (
        <form className="mt-4 space-y-3" onSubmit={submit} noValidate>
          <textarea
            className={input}
            rows={4}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Your comment"
            aria-label="Your comment"
            maxLength={5000}
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <input className={input} value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" aria-label="Your name" autoComplete="name" />
            <input
              className={input}
              type="email"
              inputMode="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Your email"
              aria-label="Your email"
              autoComplete="email"
            />
          </div>
          {state.error ? (
            <p className="text-sm text-destructive" role="alert">
              {state.error}
            </p>
          ) : null}
          <Button type="submit" disabled={state.sending}>
            {state.sending ? "Sending…" : "Send comment"}
          </Button>
        </form>
      )}
    </section>
  );
}
