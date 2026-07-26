import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@/styles/globals.css";

const playerControlsOverlay = new URLSearchParams(window.location.search).get("player-controls-overlay") === "1";
const root = createRoot(document.getElementById("root")!);

if (playerControlsOverlay) {
  void import("@/components/player/FullscreenControlsOverlay").then(({ FullscreenControlsOverlay }) => {
    root.render(<FullscreenControlsOverlay />);
  });
} else {
  void Promise.all([
    import("react-router-dom"),
    import("@/app/App"),
  ]).then(([{ HashRouter }, { App }]) => {
    root.render(
      <StrictMode>
        <HashRouter>
          <App />
        </HashRouter>
      </StrictMode>,
    );
  });
}
