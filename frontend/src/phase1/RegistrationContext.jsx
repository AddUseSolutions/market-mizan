import { Suspense, createContext, lazy, useCallback, useContext, useEffect, useRef, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { PHASE1, captureSignupSource } from "./flag";
const RegistrationModal = lazy(() => import("./RegistrationModal"));

const GUEST_SECONDS = Number(import.meta.env.VITE_P1_GUEST_SECONDS ?? 120);
const GUEST_SNOOZE_MIN = Number(import.meta.env.VITE_P1_GUEST_SNOOZE_MIN ?? 10);
const GUEST_KEY = "mmizan_guest_browse";

function readGuest() {
  try {
    return JSON.parse(localStorage.getItem(GUEST_KEY) || "{}") || {};
  } catch {
    return {};
  }
}

function writeGuest(v) {
  try {
    localStorage.setItem(GUEST_KEY, JSON.stringify(v));
  } catch {
    /* private mode */
  }
}

const RegistrationContext = createContext({
  requireAccount: async () => true,
  openLogin: () => {}
});

/**
 * "Register to act, not to browse": call `await requireAccount("contact")` before an action.
 * Resolves true when the user is (or just became) signed in, false when they closed the dialog.
 * Without Phase 1 enabled it always resolves true, so existing flows are unchanged.
 */
export function RegistrationProvider({ children }) {
  const { isAuthenticated } = useAuth();
  const [request, setRequest] = useState(null);
  const resolver = useRef(null);

  useEffect(() => {
    if (PHASE1) captureSignupSource();
  }, []);

  // Guest browsing: after GUEST_SECONDS of visible browsing, invite to sign up once,
  // then again after the snooze. Counted per device (localStorage), no personal data.
  const requestRef = useRef(null);
  requestRef.current = request;
  useEffect(() => {
    if (!PHASE1 || isAuthenticated || GUEST_SECONDS <= 0) return undefined;
    const tick = 5;
    const id = window.setInterval(() => {
      if (document.visibilityState !== "visible" || requestRef.current) return;
      const path = window.location.pathname;
      if (/^\/(login|set-password|forgot-password|account|privacy|terms|imprint)/.test(path)) return;
      const st = readGuest();
      if (st.snoozeUntil && Date.now() < st.snoozeUntil) return;
      st.seconds = (st.seconds || 0) + tick;
      if (st.seconds >= GUEST_SECONDS) {
        st.seconds = 0;
        st.snoozeUntil = Date.now() + GUEST_SNOOZE_MIN * 60 * 1000;
        writeGuest(st);
        setRequest({ reason: "browse", startMode: "register" });
        return;
      }
      writeGuest(st);
    }, tick * 1000);
    return () => window.clearInterval(id);
  }, [isAuthenticated]);

  // Someone who just tapped WhatsApp / call / email is a lead: never interrupt them with
  // the sign-up prompt when they come back to the page.
  useEffect(() => {
    if (!PHASE1 || isAuthenticated) return undefined;
    const onContactTap = (e) => {
      if (e.target?.closest?.("[data-no-track]")) return;
      const href = e.target?.closest?.("a[href]")?.getAttribute("href") || "";
      if (!/^(https?:\/\/(wa\.me|api\.whatsapp\.com|t\.me)|tel:|mailto:)/i.test(href)) return;
      const st = readGuest();
      st.seconds = 0;
      st.snoozeUntil = Date.now() + 24 * 60 * 60 * 1000;
      writeGuest(st);
    };
    document.addEventListener("click", onContactTap, true);
    return () => document.removeEventListener("click", onContactTap, true);
  }, [isAuthenticated]);

  const requireAccount = useCallback(
    (reason = "generic", opts = {}) => {
      if (!PHASE1 || isAuthenticated) return Promise.resolve(true);
      return new Promise((resolve) => {
        resolver.current = resolve;
        setRequest({ reason, presetRole: opts.role, startMode: "register" });
      });
    },
    [isAuthenticated]
  );

  const openLogin = useCallback(() => {
    if (!PHASE1) return Promise.resolve(false);
    return new Promise((resolve) => {
      resolver.current = resolve;
      setRequest({ reason: "generic", startMode: "login" });
    });
  }, []);

  function close(result) {
    setRequest(null);
    resolver.current?.(result);
    resolver.current = null;
  }

  return (
    <RegistrationContext.Provider value={{ requireAccount, openLogin }}>
      {children}
      {request ? (
        <Suspense fallback={null}>
        <RegistrationModal
          key={`${request.reason}-${request.startMode}`}
          reason={request.reason}
          presetRole={request.presetRole}
          startMode={request.startMode}
          onDone={() => close(true)}
          onCancel={() => close(false)}
        />
        </Suspense>
      ) : null}
    </RegistrationContext.Provider>
  );
}

export function useRegistration() {
  return useContext(RegistrationContext);
}
