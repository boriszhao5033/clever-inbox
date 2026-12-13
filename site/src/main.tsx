import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { App } from "./App";
import { applyLocale, applyThemeMode, detectInitialLocale, readThemeMode } from "./lib/themeAndLocale";

applyThemeMode(readThemeMode());
applyLocale(detectInitialLocale());

const container = document.getElementById("root");
if (container !== null) {
  createRoot(container).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}