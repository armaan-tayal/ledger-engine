import React, { useState } from "react";
import { Sun, Moon } from "lucide-react";
const root = document.documentElement;
export function apply(light: boolean) {
  root.dataset.theme = light ? "light" : "dark";
  try {
    const url = new URL(location.href);
    url.hash = light ? "light" : "dark";
    history.replaceState(history.state, "", url.href);
  } catch {
    /* Restricted frames can still switch in memory. */
  }
}
root.dataset.theme = location.hash === "#light" ? "light" : "dark";
export function Theme() {
  const [light, set] = useState(root.dataset.theme === "light");
  const label = light ? "Switch to dark theme" : "Switch to light theme";
  return (
    <button
      type="button"
      className="modeSwitch orb glass"
      aria-label={label}
      title={label}
      onClick={() => {
        apply(!light);
        set(!light);
        if (new URLSearchParams(location.search).has("embedded"))
          window.parent.postMessage(
            light ? "ledger:dark" : "ledger:light",
            "*",
          );
      }}
    >
      {light ? <Moon /> : <Sun />}
    </button>
  );
}
