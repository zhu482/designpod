const stage = document.getElementById("stage");

window.addEventListener("message", (event) => {
  if (event.source !== window.parent) return;
  const data = event.data;
  if (!data || data.type !== "loom-slide-render" || typeof data.html !== "string") return;
  if (stage instanceof HTMLIFrameElement) {
    stage.srcdoc = data.html;
  }
});

window.parent?.postMessage({ type: "loom-slide-view-ready" }, "*");
