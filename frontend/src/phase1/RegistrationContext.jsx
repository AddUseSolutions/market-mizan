import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { PHASE1, captureSignupSource } from "./flag";
import RegistrationModal from "./RegistrationModal";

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
        <RegistrationModal
          key={`${request.reason}-${request.startMode}`}
          reason={request.reason}
          presetRole={request.presetRole}
          startMode={request.startMode}
          onDone={() => close(true)}
          onCancel={() => close(false)}
        />
      ) : null}
    </RegistrationContext.Provider>
  );
}

export function useRegistration() {
  return useContext(RegistrationContext);
}
