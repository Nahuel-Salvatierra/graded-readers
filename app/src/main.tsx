import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import { initNativeShell } from "./lib/native";
import { PrefsProvider } from "./lib/PrefsContext";
import "./index.css";

void initNativeShell();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <PrefsProvider>
      <App />
    </PrefsProvider>
  </StrictMode>,
);
