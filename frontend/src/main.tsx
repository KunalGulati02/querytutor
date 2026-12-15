import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { runLayoutAudit } from "./practice/domAudit";
import "./index.css";

(window as unknown as { __qtLayoutAudit?: typeof runLayoutAudit }).__qtLayoutAudit =
  runLayoutAudit;

// Apply saved or query-param theme synchronously before first paint to prevent theme flash.
const paramTheme = new URLSearchParams(window.location.search).get("theme");
const savedTheme = window.localStorage.getItem("qt-theme");
const initialTheme =
  paramTheme === "dark" || paramTheme === "light"
    ? paramTheme
    : savedTheme === "light"
      ? "light"
      : "dark";
if (initialTheme === "dark") {
  document.documentElement.classList.add("dark");
} else {
  document.documentElement.classList.remove("dark");
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
