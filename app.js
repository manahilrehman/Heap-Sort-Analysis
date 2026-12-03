(() => {
  "use strict";

  const SPEED_CONFIG = {
    slow: { stepMs: 750, swapMs: 650 },
    medium: { stepMs: 360, swapMs: 320 },
    fast: { stepMs: 110, swapMs: 130 },
  };

  const HEAP_META = {
    max: {
      label: "Max-Heap",
      upperLabel: "MAX-HEAP",
      rootRole: "largest",
      orderLabel: "Descending",
      childDesc: "larger",
    },
    min: {
      label: "Min-Heap",
      upperLabel: "MIN-HEAP",
      rootRole: "smallest",
      orderLabel: "Ascending",
      childDesc: "smaller",
    },
  };

  // Top-down sorted layout:
  // Indices [0 .. sortedCount - 1] are Sorted (green), growing from index 1 / root downward.
  // Indices [sortedCount .. array.length - 1] are the active unsorted heap (yellow).
  const state = {
    array: [],
    sortedCount: 0,
    fixingIndices: new Set(),
    swappingIndices: new Set(),
    ghostIndices: new Set(),
    selectedIndex: null,
    heapType: "max",
    speed: "fast",
    isBusy: false,
    runToken: 0,
    traceOpen: false,
    traceLogs: [],
    exited: false,
    lastVerification: null,
  };

  // DOM References
  const el = {
    visualizerCard: document.getElementById("visualizerCard"),
    exitScreen: document.getElementById("exitScreen"),
    keyInput: document.getElementById("keyInput"),
    insertBtn: document.getElementById("insertBtn"),
    deleteBtn: document.getElementById("deleteBtn"),
    sortBtn: document.getElementById("sortBtn"),
    clearBtn: document.getElementById("clearBtn"),
    traceBtn: document.getElementById("traceBtn"),
    exitBtn: document.getElementById("exitBtn"),
    reopenBtn: document.getElementById("reopenBtn"),
    clearTraceBtn: document.getElementById("clearTraceBtn"),
    heapTypeRadios: document.querySelectorAll('input[name="heapType"]'),
    speedRadios: document.querySelectorAll('input[name="speed"]'),
    statusBanner: document.getElementById("statusBanner"),
    statusText: document.getElementById("statusText"),
    verificationBanner: document.getElementById("verificationBanner"),
    verificationBadge: document.getElementById("verificationBadge"),
    verificationMessage: document.getElementById("verificationMessage"),
    unsortedCount: document.getElementById("unsortedCount"),
    sortedCount: document.getElementById("sortedCount"),
    heapSizeCount: document.getElementById("heapSizeCount"),
    arrayViewport: document.getElementById("arrayViewport"),
    arrayGrid: document.getElementById("arrayGrid"),
    arrayAnimLayer: document.getElementById("arrayAnimLayer"),
    treeSvg: document.getElementById("treeSvg"),
    treeEmptyState: document.getElementById("treeEmptyState"),
    tracePanel: document.getElementById("tracePanel"),
    traceList: document.getElementById("traceList"),
    traceCount: document.getElementById("traceCount"),
  };

  // ---------- Helpers & Timing ----------

  function getUnsortedCount() {
    return Math.max(0, state.array.length - state.sortedCount);
  }

  function getSpeedConfig() {
    return SPEED_CONFIG[state.speed] || SPEED_CONFIG.medium;
  }

  function getHeapMeta(heapType = state.heapType) {
    return HEAP_META[heapType] || HEAP_META.max;
  }

  function shouldPromote(candidateVal, bestVal, heapType = state.heapType) {
    return heapType === "min" ? candidateVal < bestVal : candidateVal > bestVal;
  }

  function isCancelled(token) {
    return token !== state.runToken || state.exited;
  }

  function waitDynamic(token, getTargetMs) {
    return new Promise((resolve) => {
      const start = performance.now();
      function tick(now) {
        if (isCancelled(token)) {
          resolve(false);
          return;
        }
        if (now - start >= getTargetMs()) {
          resolve(true);
          return;
        }
        requestAnimationFrame(tick);
      }
      requestAnimationFrame(tick);
    });
  }

  function waitStep(token, factor = 1) {
    return waitDynamic(token, () => getSpeedConfig().stepMs * factor);
  }

  function easeInOutCubic(t) {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }

  function setStatus(message, variant = "default") {
    el.statusText.textContent = message;
    el.statusBanner.classList.remove("status-verified", "status-idle");
    if (variant === "verified") {
      el.statusBanner.classList.add("status-verified");
    } else if (variant === "idle") {
      el.statusBanner.classList.add("status-idle");
    }
  }

  function hideVerification() {
    state.lastVerification = null;
    el.verificationBanner.classList.add("hidden");
    el.verificationBanner.classList.remove("failed");
  }

  function showVerification(passed, message) {
    state.lastVerification = { passed, message };
    el.verificationBanner.classList.remove("hidden", "failed");
    if (passed) {
      el.verificationBadge.textContent = "✓ Verification Passed";
    } else {
      el.verificationBanner.classList.add("failed");
      el.verificationBadge.textContent = "✕ Verification Failed";
    }
    el.verificationMessage.textContent = message;
  }

  function addTrace(tag, text) {
    state.traceLogs.push({ tag, text });
    if (state.traceLogs.length > 600) {
      state.traceLogs.shift();
    }
    renderTrace();
  }

  function clearHighlights() {
    state.fixingIndices.clear();
    state.swappingIndices.clear();
    state.ghostIndices.clear();
  }

  function updateButtonStates() {
    const empty = state.array.length === 0;

    el.insertBtn.disabled = state.isBusy;
    el.deleteBtn.disabled = state.isBusy || empty;
    el.sortBtn.disabled = state.isBusy || empty;
    el.keyInput.disabled = state.isBusy;
    el.heapTypeRadios.forEach((radio) => {
      radio.disabled = state.isBusy;
    });

    // Clear, Trace, Exit, and Speed radios stay enabled at all times
    el.traceBtn.classList.toggle("active", state.traceOpen);
    el.traceBtn.textContent = state.traceOpen ? "Trace: ON" : "Trace";
    el.traceBtn.setAttribute("aria-pressed", String(state.traceOpen));
    el.traceBtn.setAttribute("aria-expanded", String(state.traceOpen));
    el.tracePanel.classList.toggle("hidden", !state.traceOpen);
  }

  function getNodeStateClass(index) {
    if (state.swappingIndices.has(index)) return "state-swapping";
    if (state.fixingIndices.has(index)) return "state-fixing";
    if (index < state.sortedCount) return "state-sorted";
    return "state-unsorted";
  }

  function selectIndex(idx) {
    if (state.isBusy || idx < 0 || idx >= state.array.length) return;
    state.selectedIndex = state.selectedIndex === idx ? null : idx;
    renderAll();
    if (state.selectedIndex !== null) {
      setStatus(
        `SELECTED: Key ${state.array[idx]} at index ${idx + 1}. Click Delete Key to remove it.`,
        "idle"
      );
    } else {
      setStatus("Selection cleared.", "idle");
    }
  }

  // ---------- Rendering ----------

  function renderCounters() {
    const unsorted = getUnsortedCount();
    el.unsortedCount.textContent = String(unsorted);
    el.sortedCount.textContent = String(state.sortedCount);
    el.heapSizeCount.textContent = String(unsorted);
  }

  function renderArray() {
    const frag = document.createDocumentFragment();
    if (state.array.length === 0) {
      const note = document.createElement("div");
      note.className = "array-empty-note";
      note.textContent = "Array is empty. Enter a key and click Insert Key to begin.";
      frag.appendChild(note);
    } else {
      state.array.forEach((val, idx) => {
        const cell = document.createElement("div");
        cell.className = "array-cell";
        cell.dataset.index = String(idx);
        if (state.ghostIndices.has(idx)) {
          cell.classList.add("is-ghost");
        }
        if (state.selectedIndex === idx) {
          cell.classList.add("is-selected");
        }
        cell.addEventListener("click", () => selectIndex(idx));

        const indexBox = document.createElement("div");
        indexBox.className = "array-index-box";
        indexBox.textContent = String(idx + 1);

        const valueBox = document.createElement("div");
        valueBox.className = `array-value-box ${getNodeStateClass(idx)}`;
        valueBox.textContent = String(val);

        cell.appendChild(indexBox);
        cell.appendChild(valueBox);
        frag.appendChild(cell);
      });
    }
    el.arrayGrid.replaceChildren(frag);
  }

  function computeTreeLayout(n) {
    if (n <= 0) {
      return { width: 920, height: 270, nodeW: 44, nodeH: 30, fontSize: 13, positions: [] };
    }
    const levels = Math.floor(Math.log2(n)) + 1;
    const maxLeaves = Math.pow(2, levels - 1);

    let nodeW = 44;
    let nodeH = 30;
    let fontSize = 13;
    let levelGap = 58;
    let minSlot = 56;

    if (levels === 5) {
      nodeW = 36;
      nodeH = 26;
      fontSize = 12;
      levelGap = 52;
      minSlot = 42;
    } else if (levels >= 6) {
      nodeW = 28;
      nodeH = 22;
      fontSize = 10;
      levelGap = 46;
      minSlot = 32;
    }

    const padX = 24;
    const padTop = 26;
    const padBottom = 24;
    const width = Math.max(920, maxLeaves * minSlot + padX * 2);
    const height = Math.max(260, padTop + (levels - 1) * levelGap + nodeH + padBottom);
    const usableW = width - padX * 2;

    const positions = [];
    for (let i = 0; i < n; i++) {
      const depth = Math.floor(Math.log2(i + 1));
      const firstInLevel = Math.pow(2, depth) - 1;
      const posInLevel = i - firstInLevel;
      const countInLevel = Math.pow(2, depth);
      const x = padX + ((posInLevel + 0.5) / countInLevel) * usableW;
      const y = padTop + depth * levelGap + nodeH / 2;
      positions.push({ x, y });
    }

    return { width, height, nodeW, nodeH, fontSize, positions };
  }

  function createSvgEl(tag, attrs = {}) {
    const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [k, v] of Object.entries(attrs)) {
      node.setAttribute(k, String(v));
    }
    return node;
  }

  function renderTree() {
    const n = state.array.length;
    if (n === 0) {
      el.treeSvg.replaceChildren();
      el.treeSvg.setAttribute("viewBox", "0 0 920 270");
      el.treeEmptyState.classList.remove("hidden");
      return;
    }

    el.treeEmptyState.classList.add("hidden");
    const layout = computeTreeLayout(n);
    el.treeSvg.setAttribute("viewBox", `0 0 ${layout.width} ${layout.height}`);

    const edgesGroup = createSvgEl("g", { id: "treeEdgesLayer" });
    const nodesGroup = createSvgEl("g", { id: "treeNodesLayer" });
    const animGroup = createSvgEl("g", { id: "treeAnimLayer" });

    for (let i = 1; i < n; i++) {
      const parent = Math.floor((i - 1) / 2);
      const pPos = layout.positions[parent];
      const cPos = layout.positions[i];

      let edgeClass = "tree-edge";
      if (i < state.sortedCount) {
        edgeClass = "tree-edge sorted";
      } else if (parent < state.sortedCount) {
        edgeClass = "tree-edge detached";
      }

      const line = createSvgEl("line", {
        x1: pPos.x,
        y1: pPos.y,
        x2: cPos.x,
        y2: cPos.y,
        class: edgeClass,
      });
      edgesGroup.appendChild(line);
    }

    for (let i = 0; i < n; i++) {
      const pos = layout.positions[i];
      const stateClass = getNodeStateClass(i);
      const classes = ["tree-node-group"];
      if (state.ghostIndices.has(i)) classes.push("is-ghost");
      if (state.selectedIndex === i) classes.push("is-selected");

      const g = createSvgEl("g", {
        class: classes.join(" "),
        transform: `translate(${pos.x}, ${pos.y})`,
      });
      g.addEventListener("click", () => selectIndex(i));

      const rect = createSvgEl("rect", {
        x: -layout.nodeW / 2,
        y: -layout.nodeH / 2,
        width: layout.nodeW,
        height: layout.nodeH,
        class: `tree-node-rect ${stateClass}`,
      });

      const text = createSvgEl("text", {
        x: 0,
        y: 0,
        "font-size": layout.fontSize,
        class: `tree-node-text ${stateClass}`,
      });
      text.textContent = String(state.array[i]);

      g.appendChild(rect);
      g.appendChild(text);
      nodesGroup.appendChild(g);
    }

    el.treeSvg.replaceChildren(edgesGroup, nodesGroup, animGroup);
    return layout;
  }

  function renderTrace() {
    el.traceCount.textContent = `${state.traceLogs.length} ${state.traceLogs.length === 1 ? "step" : "steps"}`;
    const frag = document.createDocumentFragment();
    if (state.traceLogs.length === 0) {
      const empty = document.createElement("li");
      empty.className = "trace-empty";
      empty.textContent = "No steps recorded yet. Insert keys or run an operation to trace steps.";
      frag.appendChild(empty);
    } else {
      state.traceLogs.forEach((entry) => {
        const li = document.createElement("li");
        li.className = "trace-item";

        const badge = document.createElement("span");
        badge.className = `trace-tag tag-${entry.tag.toLowerCase()}`;
        badge.textContent = entry.tag;

        const msg = document.createTextNode(entry.text);
        li.appendChild(badge);
        li.appendChild(msg);
        frag.appendChild(li);
      });
    }
    el.traceList.replaceChildren(frag);
    if (state.traceOpen) {
      el.traceList.scrollTop = el.traceList.scrollHeight;
    }
  }

  function renderAll() {
    renderCounters();
    renderArray();
    renderTree();
    updateButtonStates();
  }

  // ---------- Smooth Swap Animation ----------

  function buildSvgFlyingNode(val, layout) {
    const g = createSvgEl("g");
    const rect = createSvgEl("rect", {
      x: -layout.nodeW / 2,
      y: -layout.nodeH / 2,
      width: layout.nodeW,
      height: layout.nodeH,
      class: "tree-node-rect state-swapping",
    });
    const text = createSvgEl("text", {
      x: 0,
      y: 0,
      "font-size": layout.fontSize,
      class: "tree-node-text state-swapping",
    });
    text.textContent = String(val);
    g.appendChild(rect);
    g.appendChild(text);
    return g;
  }

  async function animateSwap(i, j, token) {
    if (i === j || isCancelled(token)) return;

    state.fixingIndices.clear();
    state.swappingIndices = new Set([i, j]);
    state.ghostIndices = new Set([i, j]);

    const layout = renderTree();
    renderArray();
    renderCounters();

    const treeAnimLayer = document.getElementById("treeAnimLayer");
    const posA = layout.positions[i];
    const posB = layout.positions[j];

    let treeCloneA = null;
    let treeCloneB = null;
    if (treeAnimLayer && posA && posB) {
      treeCloneA = buildSvgFlyingNode(state.array[i], layout);
      treeCloneB = buildSvgFlyingNode(state.array[j], layout);
      treeAnimLayer.appendChild(treeCloneA);
      treeAnimLayer.appendChild(treeCloneB);
    }

    el.arrayAnimLayer.replaceChildren();
    const cellA = el.arrayGrid.querySelector(`.array-cell[data-index="${i}"] .array-value-box`);
    const cellB = el.arrayGrid.querySelector(`.array-cell[data-index="${j}"] .array-value-box`);
    let arrCloneA = null;
    let arrCloneB = null;
    let arrStartA = null;
    let arrStartB = null;

    if (cellA && cellB) {
      const vpRect = el.arrayViewport.getBoundingClientRect();
      const rectA = cellA.getBoundingClientRect();
      const rectB = cellB.getBoundingClientRect();
      arrStartA = { x: rectA.left - vpRect.left, y: rectA.top - vpRect.top };
      arrStartB = { x: rectB.left - vpRect.left, y: rectB.top - vpRect.top };

      arrCloneA = document.createElement("div");
      arrCloneA.className = "array-flying-box";
      arrCloneA.textContent = String(state.array[i]);
      arrCloneA.style.transform = `translate(${arrStartA.x}px, ${arrStartA.y}px)`;

      arrCloneB = document.createElement("div");
      arrCloneB.className = "array-flying-box";
      arrCloneB.textContent = String(state.array[j]);
      arrCloneB.style.transform = `translate(${arrStartB.x}px, ${arrStartB.y}px)`;

      el.arrayAnimLayer.appendChild(arrCloneA);
      el.arrayAnimLayer.appendChild(arrCloneB);
    }

    const completed = await new Promise((resolve) => {
      const start = performance.now();
      function frame(now) {
        if (isCancelled(token)) {
          resolve(false);
          return;
        }
        const duration = getSpeedConfig().swapMs;
        const rawT = Math.min(1, (now - start) / duration);
        const t = easeInOutCubic(rawT);

        if (treeCloneA && treeCloneB) {
          const ax = posA.x + (posB.x - posA.x) * t;
          const ay = posA.y + (posB.y - posA.y) * t;
          const bx = posB.x + (posA.x - posB.x) * t;
          const by = posB.y + (posA.y - posB.y) * t;
          treeCloneA.setAttribute("transform", `translate(${ax}, ${ay})`);
          treeCloneB.setAttribute("transform", `translate(${bx}, ${by})`);
        }

        if (arrCloneA && arrCloneB && arrStartA && arrStartB) {
          const arc = Math.sin(Math.PI * t) * 14;
          const ax = arrStartA.x + (arrStartB.x - arrStartA.x) * t;
          const ay = arrStartA.y + (arrStartB.y - arrStartA.y) * t - arc;
          const bx = arrStartB.x + (arrStartA.x - arrStartB.x) * t;
          const by = arrStartB.y + (arrStartA.y - arrStartB.y) * t + arc;
          arrCloneA.style.transform = `translate(${ax}px, ${ay}px)`;
          arrCloneB.style.transform = `translate(${bx}px, ${by}px)`;
        }

        if (rawT >= 1) {
          resolve(true);
          return;
        }
        requestAnimationFrame(frame);
      }
      requestAnimationFrame(frame);
    });

    el.arrayAnimLayer.replaceChildren();
    state.ghostIndices.clear();

    if (!completed || isCancelled(token)) {
      return;
    }

    const tmp = state.array[i];
    state.array[i] = state.array[j];
    state.array[j] = tmp;

    renderAll();
  }

  // ---------- Offset-Aware Core Heap Algorithms on [heapStart .. heapEnd - 1] ----------

  function isValidHeap(arr, heapStart, heapEnd, heapType = state.heapType) {
    const size = heapEnd - heapStart;
    for (let localI = 0; localI < Math.floor(size / 2); localI++) {
      const i = heapStart + localI;
      const left = heapStart + (2 * localI + 1);
      const right = heapStart + (2 * localI + 2);
      if (left < heapEnd && shouldPromote(arr[left], arr[i], heapType)) return false;
      if (right < heapEnd && shouldPromote(arr[right], arr[i], heapType)) return false;
    }
    return true;
  }

  function findQualifyingChild(idx, heapStart, heapEnd, heapType = state.heapType) {
    const localIdx = idx - heapStart;
    const left = heapStart + (2 * localIdx + 1);
    const right = heapStart + (2 * localIdx + 2);
    let target = idx;

    if (left < heapEnd && shouldPromote(state.array[left], state.array[target], heapType)) {
      target = left;
    }
    if (right < heapEnd && shouldPromote(state.array[right], state.array[target], heapType)) {
      target = right;
    }
    return target;
  }

  async function siftDown(rootIdx, heapStart, heapEnd, token, phaseLabel, heapType = state.heapType) {
    const meta = getHeapMeta(heapType);
    let idx = rootIdx;
    while (true) {
      if (isCancelled(token)) return;
      const target = findQualifyingChild(idx, heapStart, heapEnd, heapType);
      const keyVal = state.array[idx];

      state.swappingIndices.clear();
      state.fixingIndices = target !== idx ? new Set([idx, target]) : new Set([idx]);
      renderAll();

      if (target !== idx) {
        const childVal = state.array[target];
        setStatus(
          `${phaseLabel}: Moving key ${keyVal} (index ${idx + 1}) — swapping with ${meta.childDesc} child ${childVal} (index ${target + 1})`
        );
        addTrace(
          "FIX",
          `Compare parent ${keyVal} (index ${idx + 1}) with ${meta.childDesc} child ${childVal} (index ${target + 1}).`
        );
      } else {
        setStatus(`${phaseLabel}: Key ${keyVal} (index ${idx + 1}) satisfies ${meta.label} rule — left in place`);
        addTrace("FIX", `Parent ${keyVal} (index ${idx + 1}) satisfies ${meta.label} rule; left in place.`);
      }

      if (!(await waitStep(token))) return;

      if (target !== idx) {
        const swapVal = state.array[target];
        addTrace("SWAP", `Swap ${keyVal} (index ${idx + 1}) with ${swapVal} (index ${target + 1}).`);
        await animateSwap(idx, target, token);
        if (isCancelled(token)) return;
        idx = target;
      } else {
        break;
      }
    }
  }

  async function buildHeapAnimated(
    heapStart,
    heapEnd,
    token,
    phaseLabel,
    heapType = state.heapType,
    onlyViolations = false
  ) {
    const meta = getHeapMeta(heapType);
    const size = heapEnd - heapStart;
    if (size < 2 || isValidHeap(state.array, heapStart, heapEnd, heapType)) {
      if (!onlyViolations && size >= 2) {
        addTrace("BUILD", `Active keys already satisfy ${meta.label} property.`);
      }
      return true;
    }

    if (!onlyViolations) {
      setStatus(`${phaseLabel}: Building ${meta.label} (${meta.rootRole} key at index ${heapStart + 1})...`);
      addTrace("BUILD", `Starting bottom-up Build ${meta.label} on ${size} active keys.`);
      if (!(await waitStep(token, 0.7))) return false;
    }

    for (let localI = Math.floor(size / 2) - 1; localI >= 0; localI--) {
      if (isCancelled(token)) return false;
      const idx = heapStart + localI;
      if (onlyViolations && findQualifyingChild(idx, heapStart, heapEnd, heapType) === idx) {
        continue;
      }
      await siftDown(idx, heapStart, heapEnd, token, phaseLabel, heapType);
    }
    if (isCancelled(token)) return false;

    if (!onlyViolations) {
      addTrace("BUILD", `${meta.label} built (${meta.rootRole} key ${state.array[heapStart]} at index ${heapStart + 1}).`);
    }
    return true;
  }

  function verifySortedOrder(arr, heapType = state.heapType) {
    if (arr.length === 0) {
      return { passed: true, message: "Heap is empty (0 keys)." };
    }
    const meta = getHeapMeta(heapType);
    if (heapType === "max") {
      // Max-Heap top-down placement -> Descending order (largest at index 1 / root -> smallest at leaves/end)
      for (let i = 0; i < arr.length - 1; i++) {
        if (arr[i] < arr[i + 1]) {
          return {
            passed: false,
            message: `Descending order violation at index ${i + 1} (${arr[i]}) < index ${i + 2} (${arr[i + 1]}).`,
          };
        }
      }
      return {
        passed: true,
        message: `All ${arr.length} keys verified in Descending sorted order (${arr[0]} ≥ ... ≥ ${arr[arr.length - 1]}) from root downward.`,
      };
    }

    // Min-Heap top-down placement -> Ascending order (smallest at index 1 / root -> largest at leaves/end)
    for (let i = 0; i < arr.length - 1; i++) {
      if (arr[i] > arr[i + 1]) {
        return {
          passed: false,
          message: `Ascending order violation at index ${i + 1} (${arr[i]}) > index ${i + 2} (${arr[i + 1]}).`,
        };
      }
    }
    return {
      passed: true,
      message: `All ${arr.length} keys verified in Ascending sorted order (${arr[0]} ≤ ... ≤ ${arr[arr.length - 1]}) from root downward.`,
    };
  }

  function parseKeyInput() {
    const raw = el.keyInput.value.trim();
    const hasBadInput = Boolean(el.keyInput.validity && el.keyInput.validity.badInput);
    if (raw === "" && !hasBadInput) {
      return { status: "empty" };
    }
    if (hasBadInput || !/^-?\d+$/.test(raw)) {
      return { status: "invalid" };
    }
    const value = Number.parseInt(raw, 10);
    if (!Number.isSafeInteger(value)) {
      return { status: "range" };
    }
    return { status: "ok", value };
  }

  // ---------- User Actions ----------

  async function runHeapSortAnimation(token) {
    const heapType = state.heapType;
    const meta = getHeapMeta(heapType);
    const n = state.array.length;

    if (n === 0) {
      state.sortedCount = 0;
      clearHighlights();
      state.isBusy = false;
      renderAll();
      return;
    }

    if (n === 1) {
      state.sortedCount = 1;
      clearHighlights();
      const verification = verifySortedOrder(state.array, heapType);
      state.isBusy = false;
      renderAll();
      showVerification(verification.passed, verification.message);
      setStatus(`SORTING COMPLETE & VERIFIED: ${verification.message}`, "verified");
      addTrace("VERIFY", verification.message);
      el.keyInput.focus();
      return;
    }

    // Phase 1: Build Heap on [0 .. n - 1]
    const buildLabel = `HEAP BUILDING PHASE (${meta.upperLabel})`;
    const builtOk = await buildHeapAnimated(state.sortedCount, n, token, buildLabel, heapType);
    if (!builtOk || isCancelled(token)) return;

    const firstIdx = state.sortedCount;
    state.swappingIndices.clear();
    state.fixingIndices = new Set([firstIdx]);
    renderAll();
    setStatus(
      `${buildLabel}: ${meta.label} satisfied (${meta.rootRole} key ${state.array[firstIdx]} at index ${firstIdx + 1}). Starting top-down extraction...`
    );
    if (!(await waitStep(token, 0.75))) return;

    // Phase 2: Top-Down Heap Sort Extraction (green sorted nodes grow from index 1 / root downward)
    const sortLabel = `HEAP SORTING PHASE (${meta.upperLabel})`;
    while (state.sortedCount < n - 1) {
      if (isCancelled(token)) return;

      const pos = state.sortedCount;
      const chosenVal = state.array[pos];

      state.swappingIndices.clear();
      state.fixingIndices = new Set([pos]);
      renderAll();

      setStatus(
        `${sortLabel}: Placing ${meta.rootRole} key ${chosenVal} as sorted (green) at index ${pos + 1}`
      );
      addTrace("DETACH", `Placed ${meta.rootRole} key ${chosenVal} as sorted (green) at index ${pos + 1}.`);

      if (!(await waitStep(token, 0.65))) return;

      state.sortedCount += 1;
      clearHighlights();
      renderAll();

      if (n - state.sortedCount >= 2) {
        if (!(await waitStep(token, 0.45))) return;
        const ok = await buildHeapAnimated(state.sortedCount, n, token, sortLabel, heapType, true);
        if (!ok || isCancelled(token)) return;
      }
    }

    if (isCancelled(token)) return;

    // Final remaining key at index n - 1 is now sorted
    state.sortedCount = n;
    clearHighlights();
    renderAll();
    addTrace("DETACH", `Final key ${state.array[n - 1]} marked sorted at index ${n}.`);

    // Post-sort Verification Check
    const verification = verifySortedOrder(state.array, heapType);
    state.isBusy = false;
    updateButtonStates();
    showVerification(verification.passed, verification.message);
    addTrace("VERIFY", verification.message);

    if (verification.passed) {
      setStatus(`SORTING COMPLETE & VERIFIED: ${verification.message}`, "verified");
    } else {
      setStatus(`VERIFICATION FAILED: ${verification.message}`, "idle");
    }
    el.keyInput.focus();
  }

  async function handleInsertKey(fromEnter = false) {
    if (state.isBusy || state.exited) return;

    const parsed = parseKeyInput();
    if (parsed.status === "empty") {
      if (!fromEnter) {
        setStatus("READY: Type a number in Key, then press Enter or click Insert Key.", "idle");
      }
      el.keyInput.focus();
      return;
    }
    if (parsed.status !== "ok") {
      setStatus("INPUT ERROR: Please enter a valid integer key.", "idle");
      el.keyInput.focus();
      el.keyInput.select();
      return;
    }

    const value = parsed.value;
    state.selectedIndex = null;
    hideVerification();

    // Pre-sort mode: append in entered order without auto-sorting
    if (state.sortedCount === 0) {
      const insertIdx = state.array.length;
      state.array.push(value);

      clearHighlights();
      renderAll();

      setStatus(
        `INSERTED KEY: Added key ${value} at index ${insertIdx + 1}. Unsorted keys: ${getUnsortedCount()}.`,
        "idle"
      );
      addTrace("INSERT", `Inserted key ${value} at index ${insertIdx + 1}.`);

      el.keyInput.value = "";
      el.keyInput.focus();
      return;
    }

    // Post-sort mode: add key and immediately re-run Heap Sort so all keys settle into sorted green order
    const token = ++state.runToken;
    const heapType = state.heapType;
    const meta = getHeapMeta(heapType);
    state.isBusy = true;

    state.sortedCount = 0;
    const insertIdx = state.array.length;
    state.array.push(value);

    state.fixingIndices = new Set([insertIdx]);
    state.swappingIndices.clear();
    renderAll();

    el.keyInput.value = "";

    setStatus(
      `POST-SORT INSERT (${meta.upperLabel}): Added key ${value}; automatically re-sorting ${meta.label}...`
    );
    addTrace("INSERT", `Post-sort insert: added key ${value}; automatically re-sorting into ${meta.orderLabel} order.`);

    if (!(await waitStep(token, 0.65))) return;
    await runHeapSortAnimation(token);
  }

  async function handleDeleteKey() {
    if (state.isBusy || state.exited) return;
    if (state.array.length === 0) {
      setStatus("EMPTY HEAP: No keys available to delete.", "idle");
      el.keyInput.focus();
      return;
    }

    const parsed = parseKeyInput();
    let delIdx = -1;

    if (parsed.status === "ok") {
      const targetVal = parsed.value;
      delIdx = state.array.indexOf(targetVal);
      if (delIdx === -1) {
        setStatus(`DELETE: Key ${targetVal} was not found in the array or tree.`, "idle");
        el.keyInput.focus();
        el.keyInput.select();
        return;
      }
    } else if (parsed.status === "empty") {
      if (state.selectedIndex !== null && state.selectedIndex < state.array.length) {
        delIdx = state.selectedIndex;
      } else {
        setStatus("DELETE: Enter a key number in Key (or click a node) then click Delete Key.", "idle");
        el.keyInput.focus();
        return;
      }
    } else {
      setStatus("INPUT ERROR: Please enter a valid integer key to delete.", "idle");
      el.keyInput.focus();
      el.keyInput.select();
      return;
    }

    const deletedVal = state.array[delIdx];
    state.selectedIndex = null;
    hideVerification();
    el.keyInput.value = "";

    // Pre-sort mode: remove key cleanly from unsorted list without auto-sorting
    if (state.sortedCount === 0) {
      state.array.splice(delIdx, 1);
      clearHighlights();
      renderAll();

      if (state.array.length === 0) {
        setStatus(`DELETED: Removed key ${deletedVal}. Heap is now empty.`, "idle");
      } else {
        setStatus(
          `DELETED: Removed key ${deletedVal}. Unsorted keys: ${getUnsortedCount()}.`,
          "idle"
        );
      }
      addTrace("DELETE", `Deleted key ${deletedVal} from index ${delIdx + 1}.`);
      el.keyInput.focus();
      return;
    }

    // Post-sort mode: remove key and immediately re-run Heap Sort on remaining keys
    const token = ++state.runToken;
    const heapType = state.heapType;
    const meta = getHeapMeta(heapType);
    state.isBusy = true;

    state.swappingIndices.clear();
    state.fixingIndices = new Set([delIdx]);
    renderAll();
    setStatus(`POST-SORT DELETE (${meta.upperLabel}): Removing key ${deletedVal} (index ${delIdx + 1})...`);
    addTrace("DELETE", `Post-sort delete: removing key ${deletedVal} from index ${delIdx + 1}.`);

    if (!(await waitStep(token, 0.65))) return;

    state.array.splice(delIdx, 1);
    state.sortedCount = 0;
    clearHighlights();

    if (state.array.length === 0) {
      state.isBusy = false;
      renderAll();
      setStatus(`DELETED: Removed final key ${deletedVal}. Heap is now empty.`, "idle");
      addTrace("DELETE", `Removed final key ${deletedVal}; heap is now empty.`);
      el.keyInput.focus();
      return;
    }

    renderAll();
    setStatus(
      `POST-SORT DELETE (${meta.upperLabel}): Automatically re-sorting remaining ${state.array.length} keys...`
    );
    addTrace("SYSTEM", `Re-sorting remaining ${state.array.length} keys into ${meta.orderLabel} order.`);

    if (!(await waitStep(token, 0.45))) return;
    await runHeapSortAnimation(token);
  }

  async function handleSort() {
    if (state.isBusy || state.exited) return;
    if (state.array.length === 0) {
      setStatus("EMPTY HEAP: Type a number in Key and press Enter or click Insert Key before sorting.", "idle");
      el.keyInput.focus();
      return;
    }

    state.selectedIndex = null;
    hideVerification();
    const meta = getHeapMeta(state.heapType);
    const token = ++state.runToken;
    state.isBusy = true;

    if (state.sortedCount === state.array.length) {
      state.sortedCount = 0;
      addTrace("SYSTEM", `Re-initialized ${state.array.length} keys as unsorted for ${meta.label} Sort.`);
    }

    clearHighlights();
    renderAll();
    await runHeapSortAnimation(token);
  }

  function cancelActiveRun() {
    state.runToken += 1;
    state.isBusy = false;
    state.selectedIndex = null;
    clearHighlights();
    el.arrayAnimLayer.replaceChildren();
  }

  function handleClear() {
    const wasBusy = state.isBusy;
    cancelActiveRun();
    hideVerification();
    state.array = [];
    state.sortedCount = 0;
    state.traceLogs = [];
    renderTrace();
    renderAll();
    setStatus(
      wasBusy
        ? "CLEARED MID-PROCESS: All keys removed. Type a number and press Enter or click Insert Key."
        : "CLEARED: All keys removed. Type a number and press Enter or click Insert Key.",
      "idle"
    );
    el.keyInput.value = "";
    el.keyInput.focus();
  }

  function handleToggleTrace() {
    state.traceOpen = !state.traceOpen;
    updateButtonStates();
    if (state.traceOpen) {
      el.traceList.scrollTop = el.traceList.scrollHeight;
      if (typeof el.tracePanel.scrollIntoView === "function") {
        el.tracePanel.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    }
  }

  function handleExit() {
    cancelActiveRun();
    state.exited = true;
    el.visualizerCard.classList.add("hidden");
    el.exitScreen.classList.remove("hidden");
  }

  function handleReopen() {
    state.exited = false;
    el.exitScreen.classList.add("hidden");
    el.visualizerCard.classList.remove("hidden");
    handleClear();
    setStatus("READY: Enter a number in Key and press Enter or click Insert Key to begin.", "idle");
  }

  // ---------- Event Wiring ----------

  el.insertBtn.addEventListener("click", () => handleInsertKey(false));
  el.deleteBtn.addEventListener("click", handleDeleteKey);
  el.sortBtn.addEventListener("click", handleSort);
  el.clearBtn.addEventListener("click", handleClear);
  el.traceBtn.addEventListener("click", handleToggleTrace);

  el.keyInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      handleInsertKey(true);
    } else if (event.key === "Delete" && el.keyInput.value.trim() === "" && state.selectedIndex !== null) {
      event.preventDefault();
      handleDeleteKey();
    }
  });

  if (typeof document.addEventListener === "function") {
    document.addEventListener("keydown", (event) => {
      if (
        event.key === "Delete" &&
        !state.isBusy &&
        !state.exited &&
        state.selectedIndex !== null &&
        document.activeElement !== el.keyInput
      ) {
        event.preventDefault();
        handleDeleteKey();
      }
    });
  }

  el.clearTraceBtn.addEventListener("click", () => {
    state.traceLogs = [];
    renderTrace();
  });

  el.exitBtn.addEventListener("click", handleExit);
  el.reopenBtn.addEventListener("click", handleReopen);

  el.heapTypeRadios.forEach((radio) => {
    radio.addEventListener("change", (event) => {
      if (event.target.checked && !state.isBusy) {
        state.heapType = event.target.value;
        const meta = getHeapMeta(state.heapType);
        addTrace("SYSTEM", `Heap Type changed to ${meta.label} (${meta.orderLabel} sort).`);
        setStatus(
          state.array.length > 0
            ? `MODE SET (${meta.upperLabel}): Will sort ${meta.orderLabel} (${meta.rootRole} at root) when Sort is clicked.`
            : `MODE SET (${meta.upperLabel}): Enter keys and press Enter to begin.`,
          "idle"
        );
      }
    });
  });

  el.speedRadios.forEach((radio) => {
    radio.addEventListener("change", (event) => {
      if (event.target.checked) {
        state.speed = event.target.value;
        addTrace("SYSTEM", `Visualization speed changed to ${state.speed.toUpperCase()}.`);
      }
    });
  });

  // Initial Render
  renderTrace();
  renderAll();
  setStatus("READY: Enter a number in Key and press Enter or click Insert Key to begin.", "idle");
  el.keyInput.focus();
})();
