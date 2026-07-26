if (new globalThis.URLSearchParams(globalThis.location.search).get("player-controls-overlay") === "1") {
  globalThis.document.documentElement.classList.add("player-controls-overlay");
  globalThis.document.documentElement.style.background = "transparent";
}
