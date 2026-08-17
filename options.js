(() => {
  "use strict";

  const form = document.querySelector("#settings");
  const input = document.querySelector("#multiplier");
  const status = document.querySelector("#status");

  chrome.storage.sync.get({ scrollMultiplier: 1 }, (settings) => {
    input.value = settings.scrollMultiplier;
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const enteredValue = Number(input.value);
    if (!Number.isFinite(enteredValue)) return;

    const scrollMultiplier = Math.min(10, Math.max(0.25, enteredValue));
    input.value = scrollMultiplier;

    chrome.storage.sync.set({ scrollMultiplier }, () => {
      status.value = "Gespeichert";
      setTimeout(() => {
        status.value = "";
      }, 1500);
    });
  });
})();
