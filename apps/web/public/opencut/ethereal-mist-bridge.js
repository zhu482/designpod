/* Loom Video Editor (OpenCut) — Host Bridge for Center Top-Bar Tabs */
(function () {
  if (typeof window === "undefined") return;

  if (window.parent && window.parent !== window) {
    document.documentElement.classList.add("loom-embedded");
    document.documentElement.dataset.loomEmbedded = "true";
  }

  var TAB_LABELS = {
    media: ["媒体", "素材", "Media"],
    text: ["文字", "Text"],
    captions: ["字幕", "Captions"],
    settings: ["设置", "Settings"],
  };

  function clickAssetsTab(tabKey) {
    var labels = TAB_LABELS[tabKey];
    if (!labels) return false;
    var buttons = document.querySelectorAll("button[aria-label]");
    for (var i = 0; i < buttons.length; i += 1) {
      var label = buttons[i].getAttribute("aria-label") || "";
      for (var j = 0; j < labels.length; j += 1) {
        if (label === labels[j]) {
          buttons[i].click();
          return true;
        }
      }
    }
    return false;
  }

  window.addEventListener("message", function (event) {
    var data = event.data;
    if (!data || typeof data !== "object") return;
    if (data.oc !== "host") return;
    if (data.t === "setAssetsTab" && typeof data.tab === "string") {
      if (!clickAssetsTab(data.tab)) {
        window.setTimeout(function () {
          clickAssetsTab(data.tab);
        }, 180);
      }
    }
  });
})();
