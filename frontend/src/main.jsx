import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import AppErrorBoundary from "./components/AppErrorBoundary";
import { AuthProvider } from "./context/AuthContext";
import { CompareProvider } from "./context/CompareContext";
import { LanguageProvider } from "./context/LanguageContext";
import { RegistrationProvider } from "./phase1/RegistrationContext";
import { initAnalytics } from "./utils/analytics";
import { startTracking } from "./utils/track";
import "@fontsource-variable/inter/wght.css";
import "@fontsource-variable/noto-sans-ethiopic/wght.css";
import "./styles/tailwind.css";
import "./styles/main.css";

initAnalytics();
startTracking();

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <AppErrorBoundary>
      <BrowserRouter>
        <AuthProvider>
          <LanguageProvider>
            <RegistrationProvider>
              <CompareProvider>
                <App />
              </CompareProvider>
            </RegistrationProvider>
          </LanguageProvider>
        </AuthProvider>
      </BrowserRouter>
    </AppErrorBoundary>
  </React.StrictMode>
);
