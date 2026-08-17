(() => {
  "use strict";

  // Avoid installing the listeners twice if an iframe is moved or restored.
  if (globalThis.__grabToScrollInstalled) return;
  globalThis.__grabToScrollInstalled = true;

  const DRAG_THRESHOLD = 6;
  const VELOCITY_WINDOW = 80;
  const MOMENTUM_MIN_SPEED = 0.06; // Pixels per millisecond.
  const MOMENTUM_MIN_DURATION = 180;
  const MOMENTUM_MAX_DURATION = 1000;
  const MIN_MULTIPLIER = 0.25;
  const MAX_MULTIPLIER = 10;
  const DEFAULT_SETTINGS = {
    scrollMultiplier: 1,
    edgeZoneSize: 56,
    edgeMinSpeed: 0,
    edgeMaxSpeed: 1400,
    momentumDeceleration: 2000
  };
  // These elements are interactive by definition. Their descendants are also
  // protected, regardless of how deeply they are nested.
  const INTERACTIVE_SELECTOR = [
    "a",
    "area[href]",
    "button",
    "input",
    "textarea",
    "select",
    "option",
    "label",
    "summary",
    "[contenteditable]:not([contenteditable='false'])",
    "[draggable='true']",
    "[role='button']",
    "[role='link']",
    "[role='checkbox']",
    "[role='menuitem']",
    "[role='option']",
    "[role='radio']",
    "[role='slider']",
    "[role='spinbutton']",
    "[role='switch']",
    "[role='tab']",
    "[role='textbox']",
    "img",
    "picture",
    "video",
    "audio",
    "canvas",
    "svg",
    "iframe",
    "embed",
    "object"
  ].join(",");

  // These are useful hints for custom controls, but large application shells
  // often carry the same attributes. Only trust them close to the hit target.
  const CUSTOM_CONTROL_SELECTOR = [
    "[tabindex]",
    "[aria-controls]",
    "[aria-expanded]",
    "[aria-pressed]",
    "[aria-selected]",
    "[onclick]",
    "[onmousedown]",
    "[onpointerdown]"
  ].join(",");
  const CUSTOM_CONTROL_DEPTH = 3;

  let gesture = null;
  let hoveredElement = null;
  let inertiaFrame = 0;
  let inertiaScrollers = [];
  let suppressClickUntil = 0;
  let scrollMultiplier = 1;
  let edgeZoneSize = 56;
  let edgeMinSpeed = 0; // Pixels per millisecond.
  let edgeMaxSpeed = 1.4; // Pixels per millisecond.
  let momentumDeceleration = 0.002; // Pixels per millisecond squared.
  let storedSettings = { ...DEFAULT_SETTINGS };

  function normalizeSetting(value, minimum, maximum, fallback) {
    const number = Number(value);
    return Number.isFinite(number)
      ? Math.min(maximum, Math.max(minimum, number))
      : fallback;
  }

  function applySettings(settings) {
    scrollMultiplier = normalizeSetting(
      settings.scrollMultiplier,
      MIN_MULTIPLIER,
      MAX_MULTIPLIER,
      DEFAULT_SETTINGS.scrollMultiplier
    );
    edgeZoneSize = normalizeSetting(
      settings.edgeZoneSize,
      0,
      300,
      DEFAULT_SETTINGS.edgeZoneSize
    );
    const minimumSpeed = normalizeSetting(
      settings.edgeMinSpeed,
      0,
      5000,
      DEFAULT_SETTINGS.edgeMinSpeed
    );
    const maximumSpeed = Math.max(
      minimumSpeed,
      normalizeSetting(
        settings.edgeMaxSpeed,
        0,
        5000,
        DEFAULT_SETTINGS.edgeMaxSpeed
      )
    );
    edgeMinSpeed = minimumSpeed / 1000;
    edgeMaxSpeed = maximumSpeed / 1000;
    momentumDeceleration =
      normalizeSetting(
        settings.momentumDeceleration,
        250,
        10000,
        DEFAULT_SETTINGS.momentumDeceleration
      ) / 1_000_000;
  }

  chrome.storage.sync.get(DEFAULT_SETTINGS, (settings) => {
    storedSettings = settings;
    applySettings(storedSettings);
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "sync") return;

    let settingsChanged = false;
    for (const key of Object.keys(DEFAULT_SETTINGS)) {
      if (!changes[key]) continue;
      storedSettings[key] = changes[key].newValue ?? DEFAULT_SETTINGS[key];
      settingsChanged = true;
    }
    if (settingsChanged) applySettings(storedSettings);
  });

  function elementPathFromEvent(event) {
    return event.composedPath().filter((node) => node instanceof Element);
  }

  function isInteractive(event) {
    const path = elementPathFromEvent(event);

    for (let index = 0; index < path.length; index += 1) {
      const element = path[index];
      if (element.matches(INTERACTIVE_SELECTOR) || element.isContentEditable) {
        return true;
      }

      // Catch nearby custom JavaScript controls that expose no useful role,
      // without classifying an entire YouTube/Twitter-style app shell as one.
      if (
        index < CUSTOM_CONTROL_DEPTH &&
        (element.matches(CUSTOM_CONTROL_SELECTOR) ||
          getComputedStyle(element).cursor === "pointer")
      ) {
        return true;
      }
    }
    return false;
  }

  function isOverSelectableText(x, y) {
    let range = null;

    if (document.caretPositionFromPoint) {
      const position = document.caretPositionFromPoint(x, y);
      if (position?.offsetNode?.nodeType === Node.TEXT_NODE) {
        range = document.createRange();
        const length = position.offsetNode.nodeValue.length;
        const start = Math.min(position.offset, Math.max(0, length - 1));
        range.setStart(position.offsetNode, start);
        range.setEnd(position.offsetNode, Math.min(length, start + 1));
      }
    } else if (document.caretRangeFromPoint) {
      const caret = document.caretRangeFromPoint(x, y);
      if (caret?.startContainer?.nodeType === Node.TEXT_NODE) {
        range = document.createRange();
        const length = caret.startContainer.nodeValue.length;
        const start = Math.min(caret.startOffset, Math.max(0, length - 1));
        range.setStart(caret.startContainer, start);
        range.setEnd(caret.startContainer, Math.min(length, start + 1));
      }
    }

    if (!range || range.collapsed || !range.toString().trim()) return false;

    const parent = range.startContainer.parentElement;
    if (!parent || getComputedStyle(parent).userSelect === "none") return false;

    return Array.from(range.getClientRects()).some(
      (rect) =>
        x >= rect.left - 1 &&
        x <= rect.right + 1 &&
        y >= rect.top - 1 &&
        y <= rect.bottom + 1
    );
  }

  function isScrollbarHit(element, x, y) {
    if (!(element instanceof HTMLElement)) return false;
    const rect = element.getBoundingClientRect();
    const contentLeft = rect.left + element.clientLeft;
    const contentTop = rect.top + element.clientTop;
    const contentRight = rect.left + element.clientLeft + element.clientWidth;
    const contentBottom = rect.top + element.clientTop + element.clientHeight;
    return (
      x < contentLeft || x > contentRight || y < contentTop || y > contentBottom
    );
  }

  function canStart(event, requirePressedButton = false) {
    return (
      event.isPrimary !== false &&
      event.pointerType === "mouse" &&
      (!requirePressedButton || event.button === 0) &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !event.shiftKey &&
      !isInteractive(event) &&
      !isScrollbarHit(event.target, event.clientX, event.clientY) &&
      !isOverSelectableText(event.clientX, event.clientY)
    );
  }

  function parentElementAcrossShadowRoot(element) {
    if (element.parentElement) return element.parentElement;
    const root = element.getRootNode();
    return root instanceof ShadowRoot ? root.host : null;
  }

  function collectScrollers(startElement) {
    const scrollers = [];
    const rootScroller = document.scrollingElement;
    let element = startElement;

    while (element) {
      if (element !== document.body && element !== document.documentElement) {
        const style = getComputedStyle(element);
        const canScrollX =
          /(auto|scroll|overlay)/.test(style.overflowX) &&
          element.scrollWidth > element.clientWidth + 1;
        const canScrollY =
          /(auto|scroll|overlay)/.test(style.overflowY) &&
          element.scrollHeight > element.clientHeight + 1;

        if (canScrollX || canScrollY) {
          scrollers.push({ element, canScrollX, canScrollY });
        }
      }
      element = parentElementAcrossShadowRoot(element);
    }

    if (rootScroller) {
      const canScrollX = rootScroller.scrollWidth > rootScroller.clientWidth + 1;
      const canScrollY = rootScroller.scrollHeight > rootScroller.clientHeight + 1;
      if (canScrollX || canScrollY) {
        scrollers.push({ element: rootScroller, canScrollX, canScrollY });
      }
    }

    return scrollers;
  }

  // Lock each axis to its innermost suitable scroller. Reaching that scroller's
  // edge must not unexpectedly start moving an outer page or panel.
  function scrollLocked(scrollers, deltaX, deltaY) {
    let movedX = 0;
    let movedY = 0;
    const horizontal = scrollers.find((scroller) => scroller.canScrollX);
    const vertical = scrollers.find((scroller) => scroller.canScrollY);

    if (horizontal && vertical && horizontal.element === vertical.element) {
      const element = horizontal.element;
      const beforeX = element.scrollLeft;
      const beforeY = element.scrollTop;
      setScrollPosition(
        element,
        beforeX + deltaX,
        beforeY + deltaY
      );
      movedX = element.scrollLeft - beforeX;
      movedY = element.scrollTop - beforeY;
    } else {
      if (horizontal && Math.abs(deltaX) > 0.001) {
        const before = horizontal.element.scrollLeft;
        setScrollPosition(
          horizontal.element,
          before + deltaX,
          horizontal.element.scrollTop
        );
        movedX = horizontal.element.scrollLeft - before;
      }

      if (vertical && Math.abs(deltaY) > 0.001) {
        const before = vertical.element.scrollTop;
        setScrollPosition(
          vertical.element,
          vertical.element.scrollLeft,
          before + deltaY
        );
        movedY = vertical.element.scrollTop - before;
      }
    }

    return { x: movedX, y: movedY };
  }

  function setScrollPosition(element, left, top) {
    try {
      // Explicit "instant" bypasses both page CSS and browser smooth scrolling.
      element.scrollTo({ left, top, behavior: "instant" });
    } catch {
      element.scrollLeft = left;
      element.scrollTop = top;
    }
  }

  function recordMovement(activeGesture, moved, time) {
    activeGesture.totalScrollX += moved.x;
    activeGesture.totalScrollY += moved.y;
    activeGesture.samples.push({
      time,
      x: activeGesture.totalScrollX,
      y: activeGesture.totalScrollY
    });

    const oldestUsefulTime = time - VELOCITY_WINDOW * 1.5;
    while (
      activeGesture.samples.length > 2 &&
      activeGesture.samples[1].time < oldestUsefulTime
    ) {
      activeGesture.samples.shift();
    }
  }

  function releaseVelocity(finishedGesture, releaseTime) {
    recordMovement(finishedGesture, { x: 0, y: 0 }, releaseTime);
    const end = finishedGesture.samples.at(-1);
    const cutoff = releaseTime - VELOCITY_WINDOW;
    let start = finishedGesture.samples[0];

    for (const sample of finishedGesture.samples) {
      if (sample.time >= cutoff) {
        start = sample;
        break;
      }
    }

    const elapsed = Math.max(1, end.time - start.time);
    return {
      x: (end.x - start.x) / elapsed,
      y: (end.y - start.y) / elapsed
    };
  }

  function cancelInertia() {
    if (inertiaFrame) cancelAnimationFrame(inertiaFrame);
    inertiaFrame = 0;
    setMotionTargets(inertiaScrollers, false);
    inertiaScrollers = [];
  }

  function setMotionTargets(scrollers, active) {
    for (const scroller of scrollers) {
      scroller.element.classList.toggle("grab-to-scroll-motion-target", active);
    }
  }

  function startInertia(scrollers, velocityX, velocityY) {
    cancelInertia();
    const initialSpeed = Math.hypot(velocityX, velocityY);

    if (initialSpeed < MOMENTUM_MIN_SPEED) return;

    inertiaScrollers = scrollers;
    setMotionTargets(inertiaScrollers, true);
    const startTime = performance.now();
    const duration = Math.min(
      MOMENTUM_MAX_DURATION,
      Math.max(MOMENTUM_MIN_DURATION, initialSpeed / momentumDeceleration)
    );
    let previousX = 0;
    let previousY = 0;
    let pendingX = 0;
    let pendingY = 0;

    function step(now) {
      const progress = Math.min(1, (now - startTime) / duration);

      // Integral of a linearly decreasing velocity: v(t) = v0 * (1 - t).
      // Because this uses absolute animation time, dropped frames cannot alter
      // the deceleration curve.
      const distanceFactor = duration * (progress - (progress * progress) / 2);
      const desiredX = velocityX * distanceFactor;
      const desiredY = velocityY * distanceFactor;
      pendingX += desiredX - previousX;
      pendingY += desiredY - previousY;
      previousX = desiredX;
      previousY = desiredY;

      const moved = scrollLocked(scrollers, pendingX, pendingY);
      pendingX -= moved.x;
      pendingY -= moved.y;

      // Keep sub-pixel remainders, but do not build up a large jump at a hard
      // scroll boundary should the page layout change during momentum.
      if (Math.abs(moved.x) < 0.001 && Math.abs(pendingX) > 2) {
        pendingX = Math.sign(pendingX) * 2;
      }
      if (Math.abs(moved.y) < 0.001 && Math.abs(pendingY) > 2) {
        pendingY = Math.sign(pendingY) * 2;
      }

      if (progress < 1) {
        inertiaFrame = requestAnimationFrame(step);
      } else {
        inertiaFrame = 0;
        setMotionTargets(inertiaScrollers, false);
        inertiaScrollers = [];
      }
    }

    inertiaFrame = requestAnimationFrame(step);
  }

  function edgeVelocity(position, size, wantedDirection) {
    if (size <= 0 || edgeZoneSize <= 0 || edgeMaxSpeed <= 0) return 0;

    const activeZoneSize = Math.min(edgeZoneSize, size / 2);
    let velocity = 0;

    if (position <= activeZoneSize) {
      const strength = Math.min(
        1,
        Math.max(0, (activeZoneSize - position) / activeZoneSize)
      );
      velocity =
        edgeMinSpeed + (edgeMaxSpeed - edgeMinSpeed) * strength * strength;
    } else if (position >= size - activeZoneSize) {
      const strength = Math.min(
        1,
        Math.max(0, (position - (size - activeZoneSize)) / activeZoneSize)
      );
      velocity = -(
        edgeMinSpeed + (edgeMaxSpeed - edgeMinSpeed) * strength * strength
      );
    }

    // Continue only in the direction in which the pointer reached the edge.
    return velocity && Math.sign(velocity) === wantedDirection
      ? velocity
      : 0;
  }

  function startEdgeScroll(activeGesture) {
    let lastTime = performance.now();

    function step(now) {
      if (gesture !== activeGesture || !activeGesture.dragging) return;

      const elapsed = Math.min(32, now - lastTime);
      lastTime = now;
      const velocityX = edgeVelocity(
        activeGesture.pointerX,
        window.innerWidth,
        activeGesture.directionX
      );
      const velocityY = edgeVelocity(
        activeGesture.pointerY,
        window.innerHeight,
        activeGesture.directionY
      );

      if (velocityX || velocityY) {
        const moved = scrollLocked(
          activeGesture.scrollers,
          velocityX * elapsed,
          velocityY * elapsed
        );
        recordMovement(activeGesture, moved, now);
      }

      activeGesture.edgeFrame = requestAnimationFrame(step);
    }

    activeGesture.edgeFrame = requestAnimationFrame(step);
  }

  function clearHoveredElement() {
    hoveredElement?.classList.remove("grab-to-scroll-ready");
    hoveredElement = null;
  }

  function updateCursor(event) {
    if (gesture) return;
    clearHoveredElement();

    if (canStart(event) && event.target instanceof Element) {
      hoveredElement = event.target;
      hoveredElement.classList.add("grab-to-scroll-ready");
    }
  }

  function onPointerDown(event) {
    if (
      event.isPrimary !== false &&
      event.pointerType === "mouse" &&
      event.button === 0
    ) {
      if (gesture) finishGesture(null, false, false);
      cancelInertia();
    }

    if (!canStart(event, true)) return;

    clearHoveredElement();

    const target = event.target instanceof Element ? event.target : document.body;
    const deepestTarget = elementPathFromEvent(event)[0] ?? target;
    const scrollers = collectScrollers(deepestTarget);

    // Small embedded widgets such as CAPTCHA frames are usually not scrollable.
    // There is nothing useful to grab in them, so leave their pointer sequence
    // completely untouched.
    if (scrollers.length === 0) return;

    gesture = {
      pointerId: event.pointerId,
      target,
      scrollers,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      pointerX: event.clientX,
      pointerY: event.clientY,
      directionX: 0,
      directionY: 0,
      edgeFrame: 0,
      totalScrollX: 0,
      totalScrollY: 0,
      samples: [{ time: event.timeStamp, x: 0, y: 0 }],
      dragging: false
    };

    document.documentElement?.classList.add("grab-to-scroll-held");
  }

  function onPointerMove(event) {
    if (!gesture || event.pointerId !== gesture.pointerId) {
      updateCursor(event);
      return;
    }

    // If the button was released outside the document before capture started,
    // discard the pending gesture without touching the page interaction.
    if ((event.buttons & 1) === 0) {
      finishGesture(event, false);
      return;
    }

    const totalDistance = Math.hypot(
      event.clientX - gesture.startX,
      event.clientY - gesture.startY
    );

    if (!gesture.dragging && totalDistance < DRAG_THRESHOLD) return;

    const rawX = gesture.lastX - event.clientX;
    const rawY = gesture.lastY - event.clientY;
    const wantedX = rawX * scrollMultiplier;
    const wantedY = rawY * scrollMultiplier;
    gesture.pointerX = event.clientX;
    gesture.pointerY = event.clientY;
    if (rawX) gesture.directionX = Math.sign(rawX);
    if (rawY) gesture.directionY = Math.sign(rawY);

    if (!gesture.dragging) setMotionTargets(gesture.scrollers, true);
    const moved = scrollLocked(gesture.scrollers, wantedX, wantedY);

    // Do not turn harmless pointer jitter into a drag when no scroll position
    // changed (for example in a widget or while pulling past a page edge).
    if (!gesture.dragging && Math.hypot(moved.x, moved.y) < 0.01) {
      setMotionTargets(gesture.scrollers, false);
      gesture.lastX = event.clientX;
      gesture.lastY = event.clientY;
      return;
    }

    if (!gesture.dragging) {
      gesture.dragging = true;
      startEdgeScroll(gesture);

      // Delaying capture until this is unquestionably a drag is important for
      // CAPTCHA widgets and other controls with sensitive pointer handling.
      try {
        gesture.target.setPointerCapture(event.pointerId);
      } catch {
        // Window-level listeners still cover the usual in-document drag.
      }
    }

    event.preventDefault();
    recordMovement(gesture, moved, event.timeStamp);
    gesture.lastX = event.clientX;
    gesture.lastY = event.clientY;
  }

  function finishGesture(event, allowInertia, suppressClick = true) {
    if (!gesture || (event && event.pointerId !== gesture.pointerId)) return;

    const finished = gesture;
    gesture = null;
    if (finished.edgeFrame) cancelAnimationFrame(finished.edgeFrame);
    document.documentElement?.classList.remove("grab-to-scroll-held");

    try {
      finished.target.releasePointerCapture(finished.pointerId);
    } catch {
      // The browser may already have released it.
    }

    if (!finished.dragging) return;

    if (suppressClick) suppressClickUntil = performance.now() + 250;
    const releaseTime = event?.timeStamp ?? performance.now();
    const velocity = releaseVelocity(finished, releaseTime);

    if (allowInertia) {
      startInertia(finished.scrollers, velocity.x, velocity.y);
    } else {
      setMotionTargets(finished.scrollers, false);
    }
  }

  window.addEventListener("pointerdown", onPointerDown, true);
  window.addEventListener("pointermove", onPointerMove, { capture: true, passive: false });
  window.addEventListener("pointerup", (event) => finishGesture(event, true), true);
  window.addEventListener("pointercancel", (event) => finishGesture(event, false), true);
  window.addEventListener(
    "lostpointercapture",
    (event) => finishGesture(event, false),
    true
  );
  window.addEventListener("blur", () => finishGesture(null, false));
  document.addEventListener("mouseleave", clearHoveredElement, true);
  document.addEventListener(
    "selectstart",
    (event) => {
      if (!gesture) return;
      // Starts directly on text never create a gesture. If selection begins
      // from a free area, keep the pending grab alive instead of cancelling it.
      event.preventDefault();
    },
    true
  );
  document.addEventListener(
    "click",
    (event) => {
      if (!suppressClickUntil || performance.now() > suppressClickUntil) {
        suppressClickUntil = 0;
        return;
      }

      suppressClickUntil = 0;
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    true
  );
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      finishGesture(null, false, false);
      cancelInertia();
      suppressClickUntil = 0;
    }
  });
})();
