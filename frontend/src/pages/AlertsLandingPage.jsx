import { useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { Container, Section, Button } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useRegistration } from "../phase1/RegistrationContext";
import SeoHead from "../components/SeoHead";

const BENEFITS = [
  "New verified homes that match your search, by email (Telegram, WhatsApp and SMS coming)",
  "Your budget, sub-cities, bedrooms and furnishing, in ETB or USD",
  "Free, no spam, stop any time with one click"
];

/**
 * Direct link for marketing: mmizan.com/alerts (add ?utm_source=… or ?ref=… to track campaigns).
 * Opens the registration right away; signed-in users go straight to their saved search.
 */
export default function AlertsLandingPage() {
  const { isAuthenticated } = useAuth();
  const { requireAccount } = useRegistration();
  const navigate = useNavigate();
  const opened = useRef(false);

  async function start() {
    if (await requireAccount("alerts", { role: "seeker" })) navigate("/account#search", { replace: true });
  }

  useEffect(() => {
    if (isAuthenticated) {
      navigate("/account#search", { replace: true });
      return;
    }
    if (!opened.current) {
      opened.current = true;
      start();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated]);

  return (
    <Section className="min-h-[70svh] bg-brand-muted/30">
      <SeoHead
        title="Get alerts for new homes in Addis Ababa — Mizan"
        description="Tell us what you are looking for and get new verified rentals and homes for sale in Addis Ababa that match your budget and area."
        path="/alerts"
      />
      <Container className="max-w-xl py-14 text-center">
        <p className="text-xs font-bold uppercase tracking-[0.16em] text-primary">Free home alerts</p>
        <h1 className="mt-2 text-3xl font-bold text-brand-deep">Find your home in Addis before others do</h1>
        <ul className="mx-auto mt-6 max-w-md space-y-2 text-left text-sm text-text">
          {BENEFITS.map((b) => (
            <li key={b} className="flex gap-2">
              <span aria-hidden className="font-bold text-primary">✓</span>
              <span>{b}</span>
            </li>
          ))}
        </ul>
        <Button className="mt-8" size="lg" onClick={start}>
          🔔 Get alerts
        </Button>
      </Container>
    </Section>
  );
}
