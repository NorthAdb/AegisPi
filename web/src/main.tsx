import React from "react";
import ReactDOM from "react-dom/client";
import { MoneyProvider } from "./client/money";
import { App } from "./App";
import "./index.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <MoneyProvider><App /></MoneyProvider>
  </React.StrictMode>,
);

if (window.isSecureContext && "serviceWorker" in navigator) {
  void navigator.serviceWorker.register("/sw.js").catch(() => {});
}
