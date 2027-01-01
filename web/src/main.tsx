import React from "react";
import ReactDOM from "react-dom/client";
import { MoneyProvider } from "./client/money";
import { DesktopLogin } from "./views/DesktopLogin";
import { App } from "./App";
import "./index.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  location.pathname==="/desktop" ? <DesktopLogin/> : <React.StrictMode>
    <MoneyProvider><App /></MoneyProvider>
  </React.StrictMode>,
);

if (!location.hostname.endsWith(".localhost") && window.isSecureContext && "serviceWorker" in navigator) {
  void navigator.serviceWorker.register("/sw.js").catch(() => {});
}
