(() => {
  "use strict";

  // Avoid installing the listeners twice if an iframe is moved or restored.
  if (globalThis.__grabToScrollInstalled) return;
  globalThis.__grabToScrollInstalled = true;

  const DRAG_THRESHOLD = 6;
  const EDGE_DIRECTION_HYSTERESIS = 4;
  const TEXT_PADDING_X = 10;
  const TEXT_PADDING_Y = 6;
  const VELOCITY_WINDOW = 80;
  const MOMENTUM_MIN_SPEED = 0.06; // Pixels per millisecond.
  const MOMENTUM_MIN_DISTANCE = 14; // Minimum dragged scroll distance for momentum.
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
    "a[href]",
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
    "[role='menuitemcheckbox']",
    "[role='menuitemradio']",
    "[role='option']",
    "[role='radio']",
    "[role='slider']",
    "[role='spinbutton']",
    "[role='switch']",
    "[role='tab']",
    "[role='textbox']",
    "[role='combobox']",
    "[role='listbox']",
    "[role='scrollbar']",
    "[role='separator']",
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
  // often carry similar attributes. Only trust them close to the hit target.
  const CUSTOM_CONTROL_SELECTOR = [
    "[aria-pressed]",
    "[onclick]",
    "[onmousedown]",
    "[onpointerdown]"
  ].join(",");
  // Attributes that may indicate a toggle on the directly hit element, but are
  // frequently placed on large wrapper sections or accordions as well.
  const DIRECT_CONTROL_SELECTOR = [
    "[aria-controls]",
    "[aria-expanded]",
    "[aria-selected]"
  ].join(",");
  const CUSTOM_CONTROL_DEPTH = 3;
  const INTERACTIVE_CURSORS = new Set([
    "pointer",
    "text",
    "vertical-text",
    "move",
    "all-scroll",
    "grab",
    "grabbing",
    "crosshair",
    "zoom-in",
    "zoom-out",
    "col-resize",
    "row-resize",
    "ew-resize",
    "ns-resize",
    "nesw-resize",
    "nwse-resize",
    "n-resize",
    "s-resize",
    "e-resize",
    "w-resize",
    "ne-resize",
    "nw-resize",
    "se-resize",
    "sw-resize"
  ]);
  const TABLE_LAYOUT_TAGS = new Set([
    "TABLE",
    "THEAD",
    "TBODY",
    "TFOOT",
    "TR",
    "TD",
    "TH",
    "CAPTION",
    "COL",
    "COLGROUP"
  ]);
  const SCROLL_KEYS = new Set([
    "ArrowUp",
    "ArrowDown",
    "ArrowLeft",
    "ArrowRight",
    "PageUp",
    "PageDown",
    "Home",
    "End",
    " "
  ]);
  const MODIFIER_KEYS = new Set(["Control", "Meta", "Alt", "Shift"]);

  let gesture = null;
  let hoveredElement = null;
  let inertiaFrame = 0;
  let inertiaMotionTargets = new Set();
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
    if (chrome.runtime?.lastError || !settings) return;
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

  function isInteractive(path, ownGrabElement = null) {
    const bodyCursor =
      document.body != null ? getComputedStyle(document.body).cursor : "auto";
    const bodyHasPointerCursor = bodyCursor === "pointer";

    for (let index = 0; index < path.length; index += 1) {
      const element = path[index];
      if (element.matches(INTERACTIVE_SELECTOR) || element.isContentEditable) {
        return true;
      }

      if (element === document.body || element === document.documentElement) {
        continue;
      }

      if (index === 0 && element.matches(DIRECT_CONTROL_SELECTOR)) {
        return true;
      }

      // Catch nearby custom JavaScript controls that expose no useful role,
      // without classifying an entire YouTube/Twitter-style app shell as one.
      if (index < CUSTOM_CONTROL_DEPTH) {
        if (element.matches(CUSTOM_CONTROL_SELECTOR)) return true;

        const cursor = getComputedStyle(element).cursor;
        if (INTERACTIVE_CURSORS.has(cursor)) {
          if (cursor === "pointer" && bodyHasPointerCursor) continue;
          if (
            cursor === "grab" &&
            ownGrabElement != null &&
            (element === ownGrabElement || ownGrabElement.contains(element))
          ) {
            continue;
          }
          return true;
        }
      }
    }
    return false;
  }

  function caretTextNodeAndOffset(x, y, shadowRoot) {
    if (document.caretPositionFromPoint) {
      let position = null;
      if (shadowRoot) {
        try {
          position = document.caretPositionFromPoint(x, y, {
            shadowRoots: [shadowRoot]
          });
        } catch {
          position = document.caretPositionFromPoint(x, y);
        }
      } else {
        position = document.caretPositionFromPoint(x, y);
      }

      if (position?.offsetNode?.nodeType === Node.TEXT_NODE) {
        return { node: position.offsetNode, offset: position.offset };
      }
      return null;
    }

    if (document.caretRangeFromPoint) {
      const caret = document.caretRangeFromPoint(x, y);
      if (caret?.startContainer?.nodeType === Node.TEXT_NODE) {
        return { node: caret.startContainer, offset: caret.startOffset };
      }
    }

    return null;
  }

  function isPointNearChar(textNode, index, x, y) {
    const text = textNode.nodeValue;
    if (!text || index < 0 || index >= text.length) return false;

    // Ignore formatting whitespace (newlines/tabs), while keeping visible
    // spaces between words so hovering across a sentence does not flicker.
    const char = text[index];
    if (/\s/.test(char) && char !== " " && char !== "\u00a0") return false;

    const range = document.createRange();
    range.setStart(textNode, index);
    range.setEnd(textNode, index + 1);

    return Array.from(range.getClientRects()).some(
      (rect) =>
        rect.width > 0 &&
        rect.height > 0 &&
        x >= rect.left - TEXT_PADDING_X &&
        x <= rect.right + TEXT_PADDING_X &&
        y >= rect.top - TEXT_PADDING_Y &&
        y <= rect.bottom + TEXT_PADDING_Y
    );
  }

  function hasSelectableTextAtProbe(probeX, probeY, x, y, shadowRoot) {
    if (
      probeX < 0 ||
      probeY < 0 ||
      probeX >= window.innerWidth ||
      probeY >= window.innerHeight
    ) {
      return false;
    }

    const caret = caretTextNodeAndOffset(probeX, probeY, shadowRoot);
    if (!caret) return false;

    const { node, offset } = caret;
    if (!node.nodeValue || !/\S/.test(node.nodeValue)) return false;

    const parent = node.parentElement;
    if (!parent || getComputedStyle(parent).userSelect === "none") return false;

    return (
      isPointNearChar(node, offset, x, y) ||
      isPointNearChar(node, offset - 1, x, y)
    );
  }

  function isOverSelectableText(x, y, hitElement) {
    const root = hitElement instanceof Node ? hitElement.getRootNode() : null;
    const shadowRoot = root instanceof ShadowRoot ? root : null;

    if (hasSelectableTextAtProbe(x, y, x, y, shadowRoot)) return true;

    // Also probe just inside the padding around the pointer so starting a text
    // selection slightly left/right/above/below a text box works naturally.
    return (
      hasSelectableTextAtProbe(x + TEXT_PADDING_X, y, x, y, shadowRoot) ||
      hasSelectableTextAtProbe(x - TEXT_PADDING_X, y, x, y, shadowRoot) ||
      hasSelectableTextAtProbe(x, y + TEXT_PADDING_Y, x, y, shadowRoot) ||
      hasSelectableTextAtProbe(x, y - TEXT_PADDING_Y, x, y, shadowRoot)
    );
  }

  function canAxisScrollStyle(overflow) {
    return (
      overflow === "auto" ||
      overflow === "scroll" ||
      overflow === "overlay"
    );
  }

  function isRootAxisScrollable(overflow) {
    return overflow !== "hidden" && overflow !== "clip";
  }

  function isBodyPropagatedToViewport() {
    const docEl = document.documentElement;
    if (!docEl) return true;
    const docStyle = getComputedStyle(docEl);
    // Per CSS Overflow spec, when <html> has visible overflow on both axes,
    // <body>'s overflow propagates to the viewport and <body> cannot scroll itself.
    return docStyle.overflowX === "visible" && docStyle.overflowY === "visible";
  }

  function isScrollbarHit(element, x, y) {
    if (!(element instanceof HTMLElement)) return false;

    // For the root viewport scroller, clientWidth/clientHeight are the viewport
    // dimensions excluding scrollbars, whereas getBoundingClientRect().top shifts
    // negatively as the page scrolls.
    if (
      element === document.documentElement ||
      element === document.scrollingElement
    ) {
      return (
        x < 0 ||
        y < 0 ||
        x >= element.clientWidth ||
        y >= element.clientHeight
      );
    }

    if (element === document.body && isBodyPropagatedToViewport()) {
      return false;
    }

    // Inline or unlaid-out elements report 0 client dimensions and cannot have scrollbars.
    if (element.clientWidth === 0 || element.clientHeight === 0) return false;

    const style = getComputedStyle(element);
    if (
      !canAxisScrollStyle(style.overflowX) &&
      !canAxisScrollStyle(style.overflowY)
    ) {
      return false;
    }

    const borderLeft = parseFloat(style.borderLeftWidth) || 0;
    const borderRight = parseFloat(style.borderRightWidth) || 0;
    const borderBottom = parseFloat(style.borderBottomWidth) || 0;

    // On RTL containers, a left-side vertical scrollbar is included in clientLeft.
    const leftScrollbar = Math.max(0, element.clientLeft - borderLeft);
    const rightScrollbar = Math.max(
      0,
      element.offsetWidth - element.clientLeft - element.clientWidth - borderRight
    );
    const bottomScrollbar = Math.max(
      0,
      element.offsetHeight - element.clientTop - element.clientHeight - borderBottom
    );

    if (leftScrollbar < 1 && rightScrollbar < 1 && bottomScrollbar < 1) {
      return false;
    }

    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;

    // Map viewport coordinates back into the element's local layout box so CSS
    // transforms (such as scale) do not trigger false scrollbar hits.
    const scaleX = rect.width / element.offsetWidth;
    const scaleY = rect.height / element.offsetHeight;
    const localX = (x - rect.left) / scaleX;
    const localY = (y - rect.top) / scaleY;

    const hitLeft =
      leftScrollbar >= 1 &&
      localX >= borderLeft &&
      localX < element.clientLeft;
    const hitRight =
      rightScrollbar >= 1 &&
      localX > element.clientLeft + element.clientWidth &&
      localX <= element.offsetWidth - borderRight;
    const hitBottom =
      bottomScrollbar >= 1 &&
      localY > element.clientTop + element.clientHeight &&
      localY <= element.offsetHeight - borderBottom;

    return hitLeft || hitRight || hitBottom;
  }

  function canStart(
    event,
    path,
    requirePressedButton = false,
    ownGrabElement = null
  ) {
    const hitElement = path[0] ?? event.target;
    return (
      event.isPrimary !== false &&
      event.pointerType === "mouse" &&
      (!requirePressedButton || event.button === 0) &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !event.shiftKey &&
      !isInteractive(path, ownGrabElement) &&
      !isScrollbarHit(hitElement, event.clientX, event.clientY) &&
      !isOverSelectableText(event.clientX, event.clientY, hitElement)
    );
  }

  function rootViewportOverflow() {
    const docEl = document.documentElement;
    const body = document.body;
    const docStyle = docEl ? getComputedStyle(docEl) : null;
    const bodyStyle = body ? getComputedStyle(body) : null;

    // CSS Overflow propagation: if <html> has visible overflow on both axes,
    // <body>'s overflow propagates to the viewport.
    if (
      docStyle &&
      docStyle.overflowX === "visible" &&
      docStyle.overflowY === "visible"
    ) {
      return {
        overflowX: bodyStyle?.overflowX ?? "visible",
        overflowY: bodyStyle?.overflowY ?? "visible"
      };
    }

    return {
      overflowX: docStyle?.overflowX ?? "visible",
      overflowY: docStyle?.overflowY ?? "visible"
    };
  }

  function collectScrollers(path) {
    const scrollers = [];
    const rootScroller = document.scrollingElement;
    const bodyPropagates = isBodyPropagatedToViewport();

    for (const element of path) {
      const skipBody = element === document.body && bodyPropagates;
      if (
        skipBody ||
        element === rootScroller ||
        element === document.documentElement
      ) {
        continue;
      }

      if (element.clientWidth <= 0 || element.clientHeight <= 0) continue;

      const style = getComputedStyle(element);
      const isNonScrollableTable =
        TABLE_LAYOUT_TAGS.has(element.tagName) &&
        style.display.startsWith("table");
      if (isNonScrollableTable) continue;

      const maxScrollX = Math.max(0, element.scrollWidth - element.clientWidth);
      const maxScrollY = Math.max(
        0,
        element.scrollHeight - element.clientHeight
      );
      const canScrollX = canAxisScrollStyle(style.overflowX) && maxScrollX > 2;
      const canScrollY = canAxisScrollStyle(style.overflowY) && maxScrollY > 2;

      if (canScrollX || canScrollY) {
        scrollers.push({
          element,
          canScrollX,
          canScrollY,
          overscrollX: style.overscrollBehaviorX,
          overscrollY: style.overscrollBehaviorY,
          isRtl: style.direction === "rtl",
          isRoot: false
        });
      }
    }

    if (rootScroller) {
      const { overflowX, overflowY } = rootViewportOverflow();
      const canScrollX =
        isRootAxisScrollable(overflowX) &&
        rootScroller.scrollWidth > rootScroller.clientWidth + 2;
      const canScrollY =
        isRootAxisScrollable(overflowY) &&
        rootScroller.scrollHeight > rootScroller.clientHeight + 2;
      if (canScrollX || canScrollY) {
        const rootStyle = getComputedStyle(rootScroller);
        scrollers.push({
          element: rootScroller,
          canScrollX,
          canScrollY,
          overscrollX: "auto",
          overscrollY: "auto",
          isRtl: rootStyle.direction === "rtl",
          isRoot: true
        });
      }
    }

    return scrollers;
  }

  function scrollerAxisRoom(scroller, axis, delta) {
    const el = scroller.element;
    if (axis === "x") {
      const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
      if (maxScroll <= 1) return { maxScroll, hasRoom: false };
      const pos = el.scrollLeft;
      const hasRoom = scroller.isRtl
        ? delta > 0
          ? pos < -0.5
          : pos > -maxScroll + 0.5
        : delta > 0
          ? pos < maxScroll - 0.5
          : pos > 0.5;
      return { maxScroll, hasRoom };
    }

    const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
    if (maxScroll <= 1) return { maxScroll, hasRoom: false };
    const pos = el.scrollTop;
    const hasRoom = delta > 0 ? pos < maxScroll - 0.5 : pos > 0.5;
    return { maxScroll, hasRoom };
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

  function scrollSingleAxis(element, axis, delta) {
    if (axis === "x") {
      const before = element.scrollLeft;
      setScrollPosition(element, before + delta, element.scrollTop);
      return element.scrollLeft - before;
    }
    const before = element.scrollTop;
    setScrollPosition(element, element.scrollLeft, before + delta);
    return element.scrollTop - before;
  }

  // Lock each axis to the innermost container that actually scrolls in the
  // dragged direction. If an unlocked candidate fails to move (for example due
  // to layout quirks), automatically fall through to outer scrollers. Once an
  // axis is locked for a drag, reaching its boundary does not jump outward.
  function tryScrollAxis(activeGesture, axis, delta) {
    if (Math.abs(delta) < 0.001) return { moved: 0, scroller: null };

    const lockedKey = axis === "x" ? "lockedX" : "lockedY";
    const locked = activeGesture[lockedKey];
    if (locked) {
      return {
        moved: scrollSingleAxis(locked.element, axis, delta),
        scroller: locked
      };
    }

    const canFlag = axis === "x" ? "canScrollX" : "canScrollY";
    const overscrollKey = axis === "x" ? "overscrollX" : "overscrollY";
    const candidates = activeGesture.scrollers.filter((s) => s[canFlag]);

    for (let i = 0; i < candidates.length; i += 1) {
      const scroller = candidates[i];
      const { maxScroll, hasRoom } = scrollerAxisRoom(scroller, axis, delta);

      if (hasRoom) {
        const hadMotionClass = activeGesture.motionTargets.has(scroller.element);
        if (!hadMotionClass) {
          addMotionTarget(activeGesture.motionTargets, scroller);
        }

        const moved = scrollSingleAxis(scroller.element, axis, delta);
        if (Math.abs(moved) >= 0.01) {
          return { moved, scroller };
        }

        if (!hadMotionClass) {
          scroller.element.classList.remove("grab-to-scroll-motion-target");
          activeGesture.motionTargets.delete(scroller.element);
        }
        continue;
      }

      const overscroll = scroller[overscrollKey];
      if (
        !scroller.isRoot &&
        maxScroll > 2 &&
        (overscroll === "contain" || overscroll === "none")
      ) {
        return { moved: 0, scroller: null };
      }
    }

    return { moved: 0, scroller: null };
  }

  function scrollGesture(activeGesture, deltaX, deltaY) {
    if (
      activeGesture.lockedX &&
      activeGesture.lockedY &&
      activeGesture.lockedX.element === activeGesture.lockedY.element
    ) {
      const element = activeGesture.lockedX.element;
      const beforeX = element.scrollLeft;
      const beforeY = element.scrollTop;
      setScrollPosition(element, beforeX + deltaX, beforeY + deltaY);
      return {
        x: element.scrollLeft - beforeX,
        y: element.scrollTop - beforeY,
        scrollerX: activeGesture.lockedX,
        scrollerY: activeGesture.lockedY
      };
    }

    const resultX = tryScrollAxis(activeGesture, "x", deltaX);
    const resultY = tryScrollAxis(activeGesture, "y", deltaY);
    return {
      x: resultX.moved,
      y: resultY.moved,
      scrollerX: resultX.scroller,
      scrollerY: resultY.scroller
    };
  }

  function scrollAxisTargets(targets, deltaX, deltaY) {
    let movedX = 0;
    let movedY = 0;
    const horizontal = targets.x;
    const vertical = targets.y;

    if (horizontal && vertical && horizontal.element === vertical.element) {
      const element = horizontal.element;
      const beforeX = element.scrollLeft;
      const beforeY = element.scrollTop;
      setScrollPosition(element, beforeX + deltaX, beforeY + deltaY);
      movedX = element.scrollLeft - beforeX;
      movedY = element.scrollTop - beforeY;
    } else {
      if (horizontal && Math.abs(deltaX) > 0.001) {
        movedX = scrollSingleAxis(horizontal.element, "x", deltaX);
      }
      if (vertical && Math.abs(deltaY) > 0.001) {
        movedY = scrollSingleAxis(vertical.element, "y", deltaY);
      }
    }

    return { x: movedX, y: movedY };
  }

  function clampRemainder(value, limit) {
    return Math.abs(value) > limit ? Math.sign(value) * limit : value;
  }

  function addMotionTarget(targetSet, scroller) {
    if (!scroller) return;
    targetSet.add(scroller.element);
    scroller.element.classList.add("grab-to-scroll-motion-target");
  }

  function clearMotionTargets(targetSet) {
    for (const element of targetSet) {
      element.classList.remove("grab-to-scroll-motion-target");
    }
    targetSet.clear();
  }

  function syncMotionTargets(activeGesture) {
    const keep = new Set();
    if (activeGesture.lockedX) keep.add(activeGesture.lockedX.element);
    if (activeGesture.lockedY) keep.add(activeGesture.lockedY.element);

    for (const element of activeGesture.motionTargets) {
      if (!keep.has(element)) {
        element.classList.remove("grab-to-scroll-motion-target");
        activeGesture.motionTargets.delete(element);
      }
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

    const oldestUsefulTime = time - VELOCITY_WINDOW * 2;
    while (
      activeGesture.samples.length > 2 &&
      activeGesture.samples[1].time < oldestUsefulTime
    ) {
      activeGesture.samples.shift();
    }
  }

  function releaseVelocity(finishedGesture, releaseTime) {
    const totalMoved = Math.hypot(
      finishedGesture.totalScrollX,
      finishedGesture.totalScrollY
    );
    if (totalMoved < MOMENTUM_MIN_DISTANCE) return { x: 0, y: 0 };

    const samples = finishedGesture.samples;
    if (samples.length < 2) return { x: 0, y: 0 };

    const lastMove = samples.at(-1);
    // If the pointer stopped moving for longer than the velocity window before
    // release, do not launch momentum.
    if (releaseTime - lastMove.time > VELOCITY_WINDOW) {
      return { x: 0, y: 0 };
    }

    const cutoff = releaseTime - VELOCITY_WINDOW;
    let startX = samples[0].x;
    let startY = samples[0].y;
    let startTime = samples[0].time;

    if (cutoff > startTime) {
      for (let i = 1; i < samples.length; i += 1) {
        const prev = samples[i - 1];
        const curr = samples[i];
        if (curr.time >= cutoff) {
          const span = curr.time - prev.time;
          if (span > 0) {
            const ratio = Math.min(1, Math.max(0, (cutoff - prev.time) / span));
            startX = prev.x + (curr.x - prev.x) * ratio;
            startY = prev.y + (curr.y - prev.y) * ratio;
            startTime = cutoff;
          } else {
            startX = curr.x;
            startY = curr.y;
            startTime = curr.time;
          }
          break;
        }
      }
    }

    const elapsed = Math.max(16, releaseTime - startTime);
    return {
      x: (lastMove.x - startX) / elapsed,
      y: (lastMove.y - startY) / elapsed
    };
  }

  function cancelInertia() {
    if (inertiaFrame) cancelAnimationFrame(inertiaFrame);
    inertiaFrame = 0;
    clearMotionTargets(inertiaMotionTargets);
  }

  function startInertia(targets, velocityX, velocityY) {
    cancelInertia();
    const initialSpeed = Math.hypot(velocityX, velocityY);

    if (initialSpeed < MOMENTUM_MIN_SPEED) return false;

    addMotionTarget(inertiaMotionTargets, targets.x);
    addMotionTarget(inertiaMotionTargets, targets.y);
    const startTime = performance.now();
    const duration = Math.min(
      MOMENTUM_MAX_DURATION,
      Math.max(MOMENTUM_MIN_DURATION, initialSpeed / momentumDeceleration)
    );
    let previousX = 0;
    let previousY = 0;
    let pendingX = 0;
    let pendingY = 0;

    function step() {
      const now = performance.now();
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

      const moved = scrollAxisTargets(targets, pendingX, pendingY);
      pendingX -= moved.x;
      pendingY -= moved.y;

      // Keep sub-pixel remainders, but do not build up a large jump at a hard
      // scroll boundary should the page layout change during momentum.
      if (Math.abs(moved.x) < 0.001) {
        pendingX = clampRemainder(pendingX, 2);
      }
      if (Math.abs(moved.y) < 0.001) {
        pendingY = clampRemainder(pendingY, 2);
      }

      if (progress < 1) {
        inertiaFrame = requestAnimationFrame(step);
      } else {
        inertiaFrame = 0;
        clearMotionTargets(inertiaMotionTargets);
      }
    }

    inertiaFrame = requestAnimationFrame(step);
    return true;
  }

  function updateDirection(activeGesture, rawX, rawY) {
    if (rawX) {
      const sign = Math.sign(rawX);
      if (sign === activeGesture.directionX) {
        activeGesture.dirAccumX = 0;
      } else {
        activeGesture.dirAccumX += rawX;
        if (Math.abs(activeGesture.dirAccumX) >= EDGE_DIRECTION_HYSTERESIS) {
          activeGesture.directionX = sign;
          activeGesture.dirAccumX = 0;
        }
      }
    }

    if (rawY) {
      const sign = Math.sign(rawY);
      if (sign === activeGesture.directionY) {
        activeGesture.dirAccumY = 0;
      } else {
        activeGesture.dirAccumY += rawY;
        if (Math.abs(activeGesture.dirAccumY) >= EDGE_DIRECTION_HYSTERESIS) {
          activeGesture.directionY = sign;
          activeGesture.dirAccumY = 0;
        }
      }
    }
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

    function step() {
      if (gesture !== activeGesture || !activeGesture.dragging) return;

      const now = performance.now();
      const elapsed = Math.min(32, Math.max(0, now - lastTime));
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

      if (velocityX) {
        activeGesture.edgePendingX += velocityX * elapsed;
      } else {
        activeGesture.edgePendingX = 0;
      }

      if (velocityY) {
        activeGesture.edgePendingY += velocityY * elapsed;
      } else {
        activeGesture.edgePendingY = 0;
      }

      if (activeGesture.edgePendingX || activeGesture.edgePendingY) {
        const result = scrollGesture(
          activeGesture,
          activeGesture.edgePendingX,
          activeGesture.edgePendingY
        );

        if (
          !activeGesture.lockedX &&
          result.scrollerX &&
          Math.abs(result.x) >= 0.01
        ) {
          activeGesture.lockedX = result.scrollerX;
        }
        if (
          !activeGesture.lockedY &&
          result.scrollerY &&
          Math.abs(result.y) >= 0.01
        ) {
          activeGesture.lockedY = result.scrollerY;
        }
        syncMotionTargets(activeGesture);

        activeGesture.edgePendingX -= result.x;
        activeGesture.edgePendingY -= result.y;
        if (Math.abs(result.x) < 0.001) {
          activeGesture.edgePendingX = clampRemainder(
            activeGesture.edgePendingX,
            2
          );
        }
        if (Math.abs(result.y) < 0.001) {
          activeGesture.edgePendingY = clampRemainder(
            activeGesture.edgePendingY,
            2
          );
        }

        if (Math.abs(result.x) >= 0.001 || Math.abs(result.y) >= 0.001) {
          recordMovement(
            activeGesture,
            { x: result.x, y: result.y },
            now
          );
        }
      }

      activeGesture.edgeFrame = requestAnimationFrame(step);
    }

    activeGesture.edgeFrame = requestAnimationFrame(step);
  }

  function clearHoveredElement() {
    if (!hoveredElement) return;
    hoveredElement.classList.remove("grab-to-scroll-ready");
    hoveredElement = null;
  }

  function updateCursor(event) {
    if (gesture) return;
    if (event.buttons !== 0) {
      clearHoveredElement();
      return;
    }

    const target = event.target instanceof Element ? event.target : null;
    // Clear stale hover class before inspecting styles whenever the pointer
    // moves to a different element so our own `cursor: grab` never hides a
    // page-defined interactive cursor.
    if (target !== hoveredElement) {
      clearHoveredElement();
    }

    let nextHovered = null;

    if (target) {
      const path = elementPathFromEvent(event);
      if (canStart(event, path, false, hoveredElement)) {
        if (collectScrollers(path).length > 0) {
          nextHovered = target;
        }
      }
    }

    if (nextHovered === hoveredElement) return;

    clearHoveredElement();
    if (nextHovered) {
      hoveredElement = nextHovered;
      hoveredElement.classList.add("grab-to-scroll-ready");
    }
  }

  function onPointerDown(event) {
    // A new press belongs to a new interaction, never a synthetic click from a
    // previous drag.
    suppressClickUntil = 0;

    if (
      event.isPrimary !== false &&
      event.pointerType === "mouse" &&
      event.button === 0
    ) {
      if (gesture) finishGesture(null, false, false);
      cancelInertia();
    }

    clearHoveredElement();

    const path = elementPathFromEvent(event);
    if (!canStart(event, path, true)) return;

    const target = event.target instanceof Element ? event.target : document.body;
    const scrollers = collectScrollers(path);

    // Small embedded widgets such as CAPTCHA frames are usually not scrollable.
    // There is nothing useful to grab in them, so leave their pointer sequence
    // completely untouched.
    if (scrollers.length === 0) return;

    const now = performance.now();
    gesture = {
      pointerId: event.pointerId,
      target,
      pendingElement: target,
      captureTarget: document.documentElement ?? target,
      scrollers,
      lockedX: null,
      lockedY: null,
      motionTargets: new Set(),
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      pointerX: event.clientX,
      pointerY: event.clientY,
      pendingX: 0,
      pendingY: 0,
      directionX: 0,
      directionY: 0,
      dirAccumX: 0,
      dirAccumY: 0,
      edgeFrame: 0,
      edgePendingX: 0,
      edgePendingY: 0,
      totalScrollX: 0,
      totalScrollY: 0,
      motionStartTime: now,
      lastPreDragTime: now,
      samples: [{ time: now, x: 0, y: 0 }],
      dragging: false
    };

    gesture.pendingElement?.classList.add("grab-to-scroll-pending");
  }

  function onPointerMove(event) {
    if (!gesture || event.pointerId !== gesture.pointerId) {
      updateCursor(event);
      return;
    }

    // If the button was released outside the document before capture started,
    // discard the pending gesture without touching the page interaction.
    if ((event.buttons & 1) === 0) {
      finishGesture(event, false, false);
      return;
    }

    const now = performance.now();
    const totalDistance = Math.hypot(
      event.clientX - gesture.startX,
      event.clientY - gesture.startY
    );

    if (!gesture.dragging && totalDistance < DRAG_THRESHOLD) {
      // If the user held still before beginning to move, advance the baseline
      // so a subsequent quick flick retains accurate velocity while a slow
      // drift does not get compressed into a fake spike.
      if (now - gesture.lastPreDragTime > VELOCITY_WINDOW) {
        gesture.motionStartTime = now;
      }
      gesture.lastPreDragTime = now;
      return;
    }

    const rawX = gesture.lastX - event.clientX;
    const rawY = gesture.lastY - event.clientY;
    gesture.lastX = event.clientX;
    gesture.lastY = event.clientY;
    gesture.pointerX = event.clientX;
    gesture.pointerY = event.clientY;

    updateDirection(gesture, rawX, rawY);

    gesture.pendingX += rawX * scrollMultiplier;
    gesture.pendingY += rawY * scrollMultiplier;

    const result = scrollGesture(gesture, gesture.pendingX, gesture.pendingY);

    // Do not turn harmless pointer jitter into a drag when no scroll position
    // changed (for example in a widget or while pulling past a page edge).
    if (!gesture.dragging) {
      if (Math.hypot(result.x, result.y) < 0.01) {
        clearMotionTargets(gesture.motionTargets);
        gesture.pendingX = result.scrollerX
          ? clampRemainder(gesture.pendingX, 2)
          : 0;
        gesture.pendingY = result.scrollerY
          ? clampRemainder(gesture.pendingY, 2)
          : 0;
        return;
      }

      gesture.dragging = true;
      gesture.lockedX = Math.abs(result.x) >= 0.01 ? result.scrollerX : null;
      gesture.lockedY = Math.abs(result.y) >= 0.01 ? result.scrollerY : null;
      syncMotionTargets(gesture);

      // Anchor the velocity timeline to the real motion start time (never
      // compressing a slow pre-threshold drift into a fake 16ms flick).
      const baselineTime =
        now - gesture.lastPreDragTime > VELOCITY_WINDOW
          ? now - 16
          : gesture.motionStartTime;
      gesture.samples = [{ time: baselineTime, x: 0, y: 0 }];

      gesture.pendingElement?.classList.remove("grab-to-scroll-pending");
      document.documentElement?.classList.add("grab-to-scroll-dragging");
      startEdgeScroll(gesture);

      // Delaying capture until this is unquestionably a drag is important for
      // CAPTCHA widgets and other controls with sensitive pointer handling.
      try {
        gesture.captureTarget.setPointerCapture(event.pointerId);
      } catch {
        // Window-level listeners still cover the usual in-document drag.
      }
    } else {
      if (!gesture.lockedX && result.scrollerX && Math.abs(result.x) >= 0.01) {
        gesture.lockedX = result.scrollerX;
      }
      if (!gesture.lockedY && result.scrollerY && Math.abs(result.y) >= 0.01) {
        gesture.lockedY = result.scrollerY;
      }
      syncMotionTargets(gesture);
    }

    gesture.pendingX -= result.x;
    gesture.pendingY -= result.y;
    if (Math.abs(result.x) < 0.001) {
      gesture.pendingX = clampRemainder(gesture.pendingX, 2);
    }
    if (Math.abs(result.y) < 0.001) {
      gesture.pendingY = clampRemainder(gesture.pendingY, 2);
    }

    event.preventDefault();
    recordMovement(gesture, { x: result.x, y: result.y }, now);
  }

  function finishGesture(event, allowInertia, suppressClick = true) {
    if (!gesture || (event && event.pointerId !== gesture.pointerId)) return;

    const finished = gesture;
    gesture = null;
    if (finished.edgeFrame) cancelAnimationFrame(finished.edgeFrame);
    finished.pendingElement?.classList.remove("grab-to-scroll-pending");
    document.documentElement?.classList.remove("grab-to-scroll-dragging");

    try {
      finished.captureTarget.releasePointerCapture(finished.pointerId);
    } catch {
      // The browser may already have released it.
    }

    if (!finished.dragging) {
      clearMotionTargets(finished.motionTargets);
      if (event?.type === "pointerup") updateCursor(event);
      return;
    }

    if (suppressClick) suppressClickUntil = performance.now() + 250;
    const velocity = releaseVelocity(finished, performance.now());
    const targets = { x: finished.lockedX, y: finished.lockedY };

    clearMotionTargets(finished.motionTargets);

    if (allowInertia && (targets.x || targets.y)) {
      startInertia(targets, velocity.x, velocity.y);
    }

    if (event?.type === "pointerup") updateCursor(event);
  }

  window.addEventListener("pointerdown", onPointerDown, true);
  window.addEventListener("pointermove", onPointerMove, { capture: true, passive: false });
  window.addEventListener("pointerup", (event) => finishGesture(event, true), true);
  window.addEventListener("pointercancel", (event) => finishGesture(event, false), true);
  window.addEventListener(
    "lostpointercapture",
    (event) => {
      if (
        gesture &&
        event.pointerId === gesture.pointerId &&
        (event.buttons & 1) === 0
      ) {
        finishGesture(event, false);
      }
    },
    true
  );
  window.addEventListener("blur", () => {
    clearHoveredElement();
    finishGesture(null, false, false);
  });
  window.addEventListener(
    "contextmenu",
    () => {
      if (gesture) finishGesture(null, false, false);
    },
    true
  );
  window.addEventListener(
    "dragstart",
    (event) => {
      if (gesture) event.preventDefault();
    },
    true
  );
  window.addEventListener(
    "wheel",
    () => {
      cancelInertia();
      if (!gesture) clearHoveredElement();
    },
    { capture: true, passive: true }
  );
  window.addEventListener(
    "keydown",
    (event) => {
      if (MODIFIER_KEYS.has(event.key)) {
        clearHoveredElement();
      }
      if (inertiaFrame && SCROLL_KEYS.has(event.key)) {
        cancelInertia();
      }
    },
    true
  );
  window.addEventListener(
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
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      clearHoveredElement();
      finishGesture(null, false, false);
      cancelInertia();
      suppressClickUntil = 0;
    }
  });
})();
