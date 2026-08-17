(() => {
  "use strict";

  const form = document.querySelector("#settings");
  const multiplierInput = document.querySelector("#multiplier");
  const edgeZoneSizeInput = document.querySelector("#edge-zone-size");
  const edgeMinSpeedInput = document.querySelector("#edge-min-speed");
  const edgeMaxSpeedInput = document.querySelector("#edge-max-speed");
  const momentumDecelerationInput = document.querySelector(
    "#momentum-deceleration"
  );
  const status = document.querySelector("#status");
  const DEFAULT_SETTINGS = {
    scrollMultiplier: 1,
    edgeZoneSize: 56,
    edgeMinSpeed: 0,
    edgeMaxSpeed: 1400,
    momentumDeceleration: 2000
  };

  chrome.storage.sync.get(DEFAULT_SETTINGS, (settings) => {
    multiplierInput.value = settings.scrollMultiplier;
    edgeZoneSizeInput.value = settings.edgeZoneSize;
    edgeMinSpeedInput.value = settings.edgeMinSpeed;
    edgeMaxSpeedInput.value = settings.edgeMaxSpeed;
    momentumDecelerationInput.value = settings.momentumDeceleration;
  });

  function clampedValue(input, minimum, maximum) {
    return Math.min(maximum, Math.max(minimum, Number(input.value)));
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;

    const scrollMultiplier = clampedValue(multiplierInput, 0.25, 10);
    const edgeZoneSize = clampedValue(edgeZoneSizeInput, 0, 300);
    const edgeMinSpeed = clampedValue(edgeMinSpeedInput, 0, 5000);
    const edgeMaxSpeed = Math.max(
      edgeMinSpeed,
      clampedValue(edgeMaxSpeedInput, 0, 5000)
    );
    const momentumDeceleration = clampedValue(
      momentumDecelerationInput,
      250,
      10000
    );

    multiplierInput.value = scrollMultiplier;
    edgeZoneSizeInput.value = edgeZoneSize;
    edgeMinSpeedInput.value = edgeMinSpeed;
    edgeMaxSpeedInput.value = edgeMaxSpeed;
    momentumDecelerationInput.value = momentumDeceleration;

    chrome.storage.sync.set(
      {
        scrollMultiplier,
        edgeZoneSize,
        edgeMinSpeed,
        edgeMaxSpeed,
        momentumDeceleration
      },
      () => {
        status.value = "Gespeichert";
        setTimeout(() => {
          status.value = "";
        }, 1500);
      }
    );
  });
})();
