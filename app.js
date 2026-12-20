/* ==========================================================================
   Parking Lot Slot & EV Charger Assigner — Core DAA Engine (Vanilla JS)
   Mirrors engine.cpp (C++17) 1-to-1 for offline browser execution.
   Data Structures: 2 Min-Heaps, Hash Map, FIFO Queue
   Algorithms: Greedy, Merge Sort, Binary Search, Bounded Knapsack DP, Backtracking
   ========================================================================== */

(function (global) {
  "use strict";

  const STORAGE_KEY = "daa_parking_state_v1";

  // Fixed 16-bay layout: 10 Standard bays + 6 EV Charger bays
  const INITIAL_BAYS = [
    { bayId: "B01", type: "EV",       distance: 12 },
    { bayId: "B02", type: "Standard", distance: 15 },
    { bayId: "B03", type: "EV",       distance: 18 },
    { bayId: "B04", type: "Standard", distance: 22 },
    { bayId: "B05", type: "Standard", distance: 26 },
    { bayId: "B06", type: "EV",       distance: 30 },
    { bayId: "B07", type: "Standard", distance: 34 },
    { bayId: "B08", type: "EV",       distance: 38 },
    { bayId: "B09", type: "Standard", distance: 42 },
    { bayId: "B10", type: "Standard", distance: 46 },
    { bayId: "B11", type: "EV",       distance: 50 },
    { bayId: "B12", type: "Standard", distance: 54 },
    { bayId: "B13", type: "Standard", distance: 58 },
    { bayId: "B14", type: "EV",       distance: 62 },
    { bayId: "B15", type: "Standard", distance: 68 },
    { bayId: "B16", type: "Standard", distance: 75 }
  ];

  /* ------------------------------------------------------------------------
     1. Min-Heap (Binary Heap ordered by distance asc, tie-break bayId asc)
     Mirrors std::priority_queue<Bay, vector<Bay>, BayMinCompare> in engine.cpp
     ------------------------------------------------------------------------ */
  class MinHeap {
    constructor() {
      this.data = [];
    }

    static compare(a, b) {
      if (a.distance !== b.distance) return a.distance - b.distance;
      return a.bayId.localeCompare(b.bayId);
    }

    size() {
      return this.data.length;
    }

    isEmpty() {
      return this.data.length === 0;
    }

    peek() {
      return this.data.length > 0 ? this.data[0] : null;
    }

    push(item) {
      this.data.push(item);
      this._siftUp(this.data.length - 1);
    }

    pop() {
      if (this.data.length === 0) return null;
      const root = this.data[0];
      const last = this.data.pop();
      if (this.data.length > 0) {
        this.data[0] = last;
        this._siftDown(0);
      }
      return root;
    }

    toArray() {
      return this.data.slice();
    }

    _siftUp(idx) {
      while (idx > 0) {
        const parent = Math.floor((idx - 1) / 2);
        if (MinHeap.compare(this.data[idx], this.data[parent]) < 0) {
          const tmp = this.data[idx];
          this.data[idx] = this.data[parent];
          this.data[parent] = tmp;
          idx = parent;
        } else {
          break;
        }
      }
    }

    _siftDown(idx) {
      const n = this.data.length;
      while (true) {
        let smallest = idx;
        const left = 2 * idx + 1;
        const right = 2 * idx + 2;
        if (left < n && MinHeap.compare(this.data[left], this.data[smallest]) < 0) {
          smallest = left;
        }
        if (right < n && MinHeap.compare(this.data[right], this.data[smallest]) < 0) {
          smallest = right;
        }
        if (smallest !== idx) {
          const tmp = this.data[idx];
          this.data[idx] = this.data[smallest];
          this.data[smallest] = tmp;
          idx = smallest;
        } else {
          break;
        }
      }
    }
  }

  /* ------------------------------------------------------------------------
     2. FIFO Queue (Mirrors std::queue<WaitingVehicle> in engine.cpp)
     ------------------------------------------------------------------------ */
  class FIFOQueue {
    constructor(items = []) {
      this.items = items.slice();
    }

    enqueue(item) {
      this.items.push(item);
    }

    dequeue() {
      return this.items.length > 0 ? this.items.shift() : null;
    }

    peek() {
      return this.items.length > 0 ? this.items[0] : null;
    }

    size() {
      return this.items.length;
    }

    toArray() {
      return this.items.slice();
    }

    // Removes and returns the front eligible vehicle matching bayType, keeping FIFO order
    dequeueFirstEligible(bayType) {
      const idx = this.items.findIndex((v) => v.vehicleType === bayType);
      if (idx === -1) return null;
      const [picked] = this.items.splice(idx, 1);
      return picked;
    }
  }

  /* ------------------------------------------------------------------------
     Timing Utility (microseconds)
     ------------------------------------------------------------------------ */
  function nowUs() {
    if (typeof performance !== "undefined" && typeof performance.now === "function") {
      return performance.now() * 1000;
    }
    return Date.now() * 1000;
  }

  function formatUs(us) {
    if (us < 1000) return `${us.toFixed(1)} µs`;
    return `${(us / 1000).toFixed(2)} ms`;
  }

  /* ------------------------------------------------------------------------
     State Persistence (localStorage) & Runtime Structure Builders
     ------------------------------------------------------------------------ */
  function createEmptyState() {
    return {
      bays: INITIAL_BAYS.map((b) => ({
        bayId: b.bayId,
        type: b.type,
        distance: b.distance,
        occupiedBy: null
      })),
      activeVehicles: {}, // Serialized form of Hash Map (ticketId -> VehicleRecord)
      waitingQueue: [],   // Serialized form of FIFO Queue
      nextTicketSeq: 101,
      gridBudgetKw: 22,
      chargerMaxKw: 11,
      eventLog: [],
      lastMetrics: {
        greedyUs: 0,
        mergeSortUs: 0,
        binarySearchUs: 0,
        dpUs: 0,
        backtrackUs: 0
      }
    };
  }

  let memoryFallback = null;

  function canUseLocalStorage() {
    try {
      if (!global.localStorage) return false;
      const testKey = "__daa_ls_test__";
      global.localStorage.setItem(testKey, "1");
      global.localStorage.removeItem(testKey);
      return true;
    } catch (e) {
      return false;
    }
  }

  function loadState() {
    try {
      const raw = canUseLocalStorage()
        ? global.localStorage.getItem(STORAGE_KEY)
        : memoryFallback;
      if (!raw) {
        const fresh = createEmptyState();
        saveState(fresh);
        return fresh;
      }
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.bays) || parsed.bays.length !== 16) {
        const fresh = createEmptyState();
        saveState(fresh);
        return fresh;
      }
      return parsed;
    } catch (e) {
      return createEmptyState();
    }
  }

  function saveState(state) {
    const serialized = JSON.stringify(state);
    memoryFallback = serialized;
    try {
      if (canUseLocalStorage()) {
        global.localStorage.setItem(STORAGE_KEY, serialized);
      }
    } catch (e) {
      // Ignore storage quota errors in restricted environments
    }
  }

  // Reconstruct live data structures (2 Min-Heaps, Hash Map, FIFO Queue)
  function buildRuntimeStructures(state) {
    const standardHeap = new MinHeap();
    const evHeap = new MinHeap();

    for (const bay of state.bays) {
      if (!bay.occupiedBy) {
        const entry = { bayId: bay.bayId, type: bay.type, distance: bay.distance };
        if (bay.type === "EV") {
          evHeap.push(entry);
        } else {
          standardHeap.push(entry);
        }
      }
    }

    const activeMap = new Map();
    for (const ticketId of Object.keys(state.activeVehicles)) {
      activeMap.set(ticketId, state.activeVehicles[ticketId]);
    }

    const waitingQueue = new FIFOQueue(state.waitingQueue);

    return { standardHeap, evHeap, activeMap, waitingQueue };
  }

  function addLog(state, message) {
    const ts = new Date().toLocaleTimeString([], { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
    state.eventLog.unshift(`[${ts}] ${message}`);
    if (state.eventLog.length > 20) {
      state.eventLog.length = 20;
    }
  }

  function nextTicketId(state) {
    const id = `T-${state.nextTicketSeq}`;
    state.nextTicketSeq += 1;
    return id;
  }

  function currentClockStr(offsetMins = 0) {
    const d = new Date(Date.now() + offsetMins * 60000);
    return d.toLocaleTimeString([], { hour12: false, hour: "2-digit", minute: "2-digit" });
  }

  /* ------------------------------------------------------------------------
     3. Greedy Check-In & O(1) Hash Map Check-Out + FIFO Auto-Assign
     ------------------------------------------------------------------------ */
  function checkInVehicle(input) {
    const state = loadState();
    const t0 = nowUs();
    const { standardHeap, evHeap, activeMap, waitingQueue } = buildRuntimeStructures(state);

    const plate = (input.plate || "").trim().toUpperCase() || `VEH-${state.nextTicketSeq}`;
    const vehicleType = input.vehicleType === "EV" ? "EV" : "Standard";
    const stayHours = Math.max(1, Math.min(12, parseInt(input.stayHours, 10) || 2));
    const chargeNeeded = vehicleType === "EV" ? Math.max(0, Math.min(80, parseInt(input.chargeNeeded, 10) || 0)) : 0;
    const flexible = Boolean(input.flexible);
    const maxWalkDist = Math.max(10, Math.min(100, parseInt(input.maxWalkDist, 10) || 80));

    const targetHeap = vehicleType === "EV" ? evHeap : standardHeap;

    if (!targetHeap.isEmpty()) {
      // Greedy: pop minimum-distance free bay from matching Min-Heap in O(log B)
      const chosenBay = targetHeap.pop();
      const ticketId = nextTicketId(state);
      const record = {
        ticketId,
        plate,
        bayId: chosenBay.bayId,
        bayType: chosenBay.type,
        distance: chosenBay.distance,
        vehicleType,
        entryTime: input.entryTime || currentClockStr(),
        stayHours,
        chargeNeeded,
        flexible,
        maxWalkDist
      };

      const bayObj = state.bays.find((b) => b.bayId === chosenBay.bayId);
      bayObj.occupiedBy = ticketId;
      activeMap.set(ticketId, record);
      state.activeVehicles[ticketId] = record;

      const dt = nowUs() - t0;
      state.lastMetrics.greedyUs = dt;
      addLog(state, `CHECK-IN ${plate} (${vehicleType}) -> ${chosenBay.bayId} (${chosenBay.distance}m) [${ticketId}]`);
      saveState(state);

      return {
        status: "assigned",
        record,
        durationUs: dt,
        message: `Assigned ${plate} to ${chosenBay.bayId} (${chosenBay.distance}m). Ticket: ${ticketId}`
      };
    }

    // Matching Min-Heap empty -> enqueue in FIFO Waiting Queue
    const waitingItem = {
      waitId: `W-${state.nextTicketSeq}`,
      plate,
      vehicleType,
      stayHours,
      chargeNeeded,
      flexible,
      maxWalkDist,
      requestedAt: input.entryTime || currentClockStr()
    };
    state.nextTicketSeq += 1;
    waitingQueue.enqueue(waitingItem);
    state.waitingQueue = waitingQueue.toArray();

    const dt = nowUs() - t0;
    state.lastMetrics.greedyUs = dt;
    addLog(state, `QUEUED ${plate} (${vehicleType}) — all ${vehicleType} bays full`);
    saveState(state);

    return {
      status: "queued",
      waitingItem,
      durationUs: dt,
      message: `No free ${vehicleType} bay. ${plate} added to FIFO Waiting Queue (${waitingItem.waitId}).`
    };
  }

  function checkOutVehicle(ticketIdRaw) {
    const state = loadState();
    const t0 = nowUs();
    const { standardHeap, evHeap, activeMap, waitingQueue } = buildRuntimeStructures(state);

    const ticketId = (ticketIdRaw || "").trim().toUpperCase();
    // O(1) average Hash Map lookup
    const record = activeMap.get(ticketId);
    if (!record) {
      return {
        status: "error",
        durationUs: nowUs() - t0,
        message: `Ticket ID "${ticketId}" not found in Active Hash Map.`
      };
    }

    const bayObj = state.bays.find((b) => b.bayId === record.bayId);
    bayObj.occupiedBy = null;
    activeMap.delete(ticketId);
    delete state.activeVehicles[ticketId];

    // Push freed bay back into matching Min-Heap in O(log B)
    const freedHeapEntry = { bayId: bayObj.bayId, type: bayObj.type, distance: bayObj.distance };
    if (bayObj.type === "EV") {
      evHeap.push(freedHeapEntry);
    } else {
      standardHeap.push(freedHeapEntry);
    }

    addLog(state, `CHECK-OUT ${record.plate} (${ticketId}) freed ${bayObj.bayId}`);

    // FIFO Waiting Queue check: auto-assign front eligible waiting vehicle
    let autoAssigned = null;
    const nextWaiting = waitingQueue.dequeueFirstEligible(bayObj.type);
    if (nextWaiting) {
      const targetHeap = bayObj.type === "EV" ? evHeap : standardHeap;
      const assignedBay = targetHeap.pop();
      const newTicket = nextTicketId(state);
      const newRecord = {
        ticketId: newTicket,
        plate: nextWaiting.plate,
        bayId: assignedBay.bayId,
        bayType: assignedBay.type,
        distance: assignedBay.distance,
        vehicleType: nextWaiting.vehicleType,
        entryTime: currentClockStr(),
        stayHours: nextWaiting.stayHours,
        chargeNeeded: nextWaiting.chargeNeeded,
        flexible: nextWaiting.flexible,
        maxWalkDist: nextWaiting.maxWalkDist
      };
      const targetBayObj = state.bays.find((b) => b.bayId === assignedBay.bayId);
      targetBayObj.occupiedBy = newTicket;
      state.activeVehicles[newTicket] = newRecord;
      state.waitingQueue = waitingQueue.toArray();
      autoAssigned = newRecord;
      addLog(state, `AUTO-ASSIGN (FIFO) ${newRecord.plate} -> ${assignedBay.bayId} [${newTicket}]`);
    }

    const dt = nowUs() - t0;
    state.lastMetrics.greedyUs = dt;
    saveState(state);

    return {
      status: "checked_out",
      removed: record,
      autoAssigned,
      durationUs: dt,
      message: autoAssigned
        ? `Checked out ${record.plate} from ${bayObj.bayId}. Auto-assigned waiting ${autoAssigned.plate} (${autoAssigned.ticketId}).`
        : `Checked out ${record.plate} from ${bayObj.bayId}. Bay is now Free.`
    };
  }

  /* ------------------------------------------------------------------------
     4. Divide & Conquer: Merge Sort O(n log n) & Binary Search Range O(log n)
     ------------------------------------------------------------------------ */
  function mergeSort(items, key, order = "asc") {
    const t0 = nowUs();
    let comparisons = 0;

    function compareVals(a, b) {
      comparisons += 1;
      const va = a[key];
      const vb = b[key];
      if (va === vb) {
        return (a.bayId || "").localeCompare(b.bayId || "");
      }
      return order === "desc" ? vb - va : va - vb;
    }

    function merge(left, right) {
      const merged = [];
      let i = 0;
      let j = 0;
      while (i < left.length && j < right.length) {
        if (compareVals(left[i], right[j]) <= 0) {
          merged.push(left[i]);
          i += 1;
        } else {
          merged.push(right[j]);
          j += 1;
        }
      }
      while (i < left.length) merged.push(left[i++]);
      while (j < right.length) merged.push(right[j++]);
      return merged;
    }

    function sortRec(arr) {
      if (arr.length <= 1) return arr.slice();
      const mid = Math.floor(arr.length / 2);
      const left = sortRec(arr.slice(0, mid));
      const right = sortRec(arr.slice(mid));
      return merge(left, right);
    }

    const sorted = sortRec(items);
    const dt = nowUs() - t0;

    const state = loadState();
    state.lastMetrics.mergeSortUs = dt;
    saveState(state);

    return { sorted, comparisons, durationUs: dt };
  }

  function binarySearchRange(items, key, minVal, maxVal) {
    const t0 = nowUs();
    // Ensure ascending order via Merge Sort before Binary Search
    const sortRes = mergeSort(items, key, "asc");
    const arr = sortRes.sorted;
    let comparisons = 0;

    // Lower bound: first index where arr[idx][key] >= minVal
    function lowerBound(target) {
      let lo = 0;
      let hi = arr.length;
      while (lo < hi) {
        const mid = Math.floor((lo + hi) / 2);
        comparisons += 1;
        if (arr[mid][key] < target) {
          lo = mid + 1;
        } else {
          hi = mid;
        }
      }
      return lo;
    }

    // Upper bound: first index where arr[idx][key] > maxVal
    function upperBound(target) {
      let lo = 0;
      let hi = arr.length;
      while (lo < hi) {
        const mid = Math.floor((lo + hi) / 2);
        comparisons += 1;
        if (arr[mid][key] <= target) {
          lo = mid + 1;
        } else {
          hi = mid;
        }
      }
      return lo;
    }

    const leftIdx = lowerBound(minVal);
    const rightIdx = upperBound(maxVal);
    const matches = leftIdx < rightIdx ? arr.slice(leftIdx, rightIdx) : [];
    const dt = nowUs() - t0;

    const state = loadState();
    state.lastMetrics.binarySearchUs = dt;
    saveState(state);

    return {
      sorted: arr,
      matches,
      leftIdx,
      rightIdx,
      comparisons,
      sortComparisons: sortRes.comparisons,
      durationUs: dt
    };
  }

  /* ------------------------------------------------------------------------
     5. Dynamic Programming: EV Charging Power Scheduler (Bounded Knapsack DP)
     Maximizes total kWh delivered across hourly slots within gridBudgetKw
     and each EV's departure deadline (stayHours) and chargerMaxKw cap.
     ------------------------------------------------------------------------ */
  function runEvPowerDP(customBudgetKw, customChargerCapKw) {
    const state = loadState();
    const t0 = nowUs();

    const gridBudgetKw = Math.max(1, Math.min(100, parseInt(customBudgetKw ?? state.gridBudgetKw, 10) || 22));
    const chargerMaxKw = Math.max(1, Math.min(50, parseInt(customChargerCapKw ?? state.chargerMaxKw, 10) || 11));

    state.gridBudgetKw = gridBudgetKw;
    state.chargerMaxKw = chargerMaxKw;

    // Gather active EVs requiring > 0 kWh, ordered deterministically by bayId
    const evList = Object.values(state.activeVehicles)
      .filter((v) => v.vehicleType === "EV" && v.chargeNeeded > 0)
      .sort((a, b) => a.bayId.localeCompare(b.bayId));

    if (evList.length === 0) {
      const dt = nowUs() - t0;
      state.lastMetrics.dpUs = dt;
      saveState(state);
      return {
        evList: [],
        slots: [],
        totalRequested: 0,
        totalDelivered: 0,
        gridBudgetKw,
        chargerMaxKw,
        durationUs: dt
      };
    }

    const maxHorizon = evList.reduce((m, v) => Math.max(m, v.stayHours), 1);
    const remaining = evList.map((v) => v.chargeNeeded);
    const deliveredPerEv = evList.map(() => 0);
    const slots = [];

    for (let t = 1; t <= maxHorizon; t++) {
      // Eligible EVs in slot t: deadline >= t and remaining > 0
      const activeIdx = [];
      for (let i = 0; i < evList.length; i++) {
        if (t <= evList[i].stayHours && remaining[i] > 0) {
          activeIdx.push(i);
        }
      }

      const m = activeIdx.length;
      const slotAlloc = evList.map(() => 0);

      if (m > 0) {
        // 2D Bounded Knapsack DP table: dp[i][w], choice[i][w]
        const dp = Array.from({ length: m + 1 }, () => new Array(gridBudgetKw + 1).fill(0));
        const choice = Array.from({ length: m + 1 }, () => new Array(gridBudgetKw + 1).fill(0));

        for (let i = 1; i <= m; i++) {
          const evIdx = activeIdx[i - 1];
          const ev = evList[evIdx];
          const maxAdd = Math.min(chargerMaxKw, remaining[evIdx]);
          // Weight favors earliest deadline while strictly maximizing total kWh
          const urgencyWeight = 1000 + (maxHorizon + 1 - ev.stayHours);

          for (let w = 0; w <= gridBudgetKw; w++) {
            let bestVal = dp[i - 1][w];
            let bestK = 0;
            const limit = Math.min(maxAdd, w);
            for (let k = 1; k <= limit; k++) {
              const candidate = dp[i - 1][w - k] + k * urgencyWeight;
              if (candidate > bestVal) {
                bestVal = candidate;
                bestK = k;
              }
            }
            dp[i][w] = bestVal;
            choice[i][w] = bestK;
          }
        }

        // Backtrack DP choices to assign integer kW to each eligible EV
        let w = gridBudgetKw;
        for (let i = m; i >= 1; i--) {
          const k = choice[i][w];
          const evIdx = activeIdx[i - 1];
          slotAlloc[evIdx] = k;
          remaining[evIdx] -= k;
          deliveredPerEv[evIdx] += k;
          w -= k;
        }
      }

      const usedKw = slotAlloc.reduce((s, x) => s + x, 0);
      slots.push({
        hourSlot: t,
        allocations: slotAlloc,
        usedKw,
        budgetKw: gridBudgetKw
      });
    }

    const totalRequested = evList.reduce((s, v) => s + v.chargeNeeded, 0);
    const totalDelivered = deliveredPerEv.reduce((s, x) => s + x, 0);
    const dt = nowUs() - t0;

    state.lastMetrics.dpUs = dt;
    saveState(state);

    return {
      evList,
      slots,
      deliveredPerEv,
      remainingPerEv: remaining,
      totalRequested,
      totalDelivered,
      gridBudgetKw,
      chargerMaxKw,
      durationUs: dt
    };
  }

  /* ------------------------------------------------------------------------
     6. Backtracking: EV Rush Reassignment
     Triggered when EV arrives and all EV bays are occupied.
     Finds a bounded swap sequence (depth <= maxDepth) relocating flexible
     non-charging/Standard vehicles to free Standard bays within maxWalkDist.
     ------------------------------------------------------------------------ */
  function runRushBacktracking(maxDepth = 4) {
    const state = loadState();
    const t0 = nowUs();

    // Clone mutable occupancy array of the 16 bays
    const bays = state.bays.map((b) => ({
      bayId: b.bayId,
      type: b.type,
      distance: b.distance,
      occupant: b.occupiedBy ? { ...state.activeVehicles[b.occupiedBy] } : null
    }));

    const evBays = bays.filter((b) => b.type === "EV");
    const alreadyFreeEv = evBays.find((b) => !b.occupant);
    if (alreadyFreeEv) {
      const dt = nowUs() - t0;
      return {
        found: true,
        alreadyFree: true,
        freedEvBayId: alreadyFreeEv.bayId,
        moves: [],
        trace: [{ type: "SUCCESS", step: 0, text: `EV bay ${alreadyFreeEv.bayId} (${alreadyFreeEv.distance}m) is already free — no swap needed.` }],
        nodesExplored: 1,
        durationUs: dt
      };
    }

    const trace = [];
    const moves = [];
    let freedEvBayId = null;
    let nodesExplored = 0;

    function isRelocatable(occ) {
      if (!occ || !occ.flexible) return false;
      return occ.vehicleType === "Standard" || occ.chargeNeeded === 0;
    }

    function dfs(depth, lastFrom, lastTo) {
      nodesExplored += 1;

      // Goal check: any EV bay now unoccupied?
      const freeEv = bays.find((b) => b.type === "EV" && !b.occupant);
      if (freeEv) {
        freedEvBayId = freeEv.bayId;
        trace.push({
          type: "SUCCESS",
          step: depth,
          text: `GOAL REACHED: EV bay ${freeEv.bayId} (${freeEv.distance}m) is now free!`
        });
        return true;
      }

      if (depth >= maxDepth) {
        trace.push({
          type: "PRUNE",
          step: depth,
          text: `Depth limit (${maxDepth}) reached — backtracking.`
        });
        return false;
      }

      // Candidate vehicles to relocate: prioritize EV bays first, then Standard bays
      const occupiedSources = bays
        .filter((b) => b.occupant !== null)
        .sort((a, b) => (a.type === b.type ? a.bayId.localeCompare(b.bayId) : a.type === "EV" ? -1 : 1));

      const freeStandardTargets = bays.filter((b) => b.type === "Standard" && b.occupant === null);
      if (freeStandardTargets.length === 0) {
        trace.push({
          type: "PRUNE",
          step: depth,
          text: "No free Standard bays available to receive a relocated vehicle."
        });
        return false;
      }

      for (const src of occupiedSources) {
        const occ = src.occupant;
        if (!isRelocatable(occ)) {
          if (src.type === "EV" && depth === 0) {
            trace.push({
              type: "PRUNE",
              step: depth,
              text: `Skip ${src.bayId} (${occ.plate}): ${occ.chargeNeeded > 0 ? `charging ${occ.chargeNeeded} kWh` : "marked non-flexible"}.`
            });
          }
          continue;
        }

        for (const dst of freeStandardTargets) {
          // Avoid immediate inverse bounce
          if (lastFrom === dst.bayId && lastTo === src.bayId) {
            continue;
          }

          // Walking distance constraint check
          if (dst.distance > occ.maxWalkDist) {
            trace.push({
              type: "PRUNE",
              step: depth + 1,
              text: `Prune ${occ.plate} (${src.bayId} -> ${dst.bayId}): ${dst.distance}m exceeds max walk ${occ.maxWalkDist}m.`
            });
            continue;
          }

          // Apply move
          trace.push({
            type: "TRY",
            step: depth + 1,
            text: `Try moving ${occ.plate} (${occ.ticketId}): ${src.bayId} (${src.distance}m) -> ${dst.bayId} (${dst.distance}m)`
          });

          dst.occupant = occ;
          src.occupant = null;
          moves.push({
            ticketId: occ.ticketId,
            plate: occ.plate,
            fromBayId: src.bayId,
            fromDist: src.distance,
            toBayId: dst.bayId,
            toDist: dst.distance
          });

          if (dfs(depth + 1, src.bayId, dst.bayId)) {
            return true;
          }

          // Backtrack: undo move
          moves.pop();
          src.occupant = occ;
          dst.occupant = null;
          trace.push({
            type: "BACKTRACK",
            step: depth + 1,
            text: `Backtrack ${occ.plate}: undo ${src.bayId} -> ${dst.bayId}`
          });
        }
      }

      return false;
    }

    const found = dfs(0, null, null);
    const dt = nowUs() - t0;

    state.lastMetrics.backtrackUs = dt;
    saveState(state);

    return {
      found,
      alreadyFree: false,
      freedEvBayId,
      moves: found ? moves : [],
      trace,
      nodesExplored,
      durationUs: dt
    };
  }

  function commitRushSwap(moves, freedEvBayId, rushInput) {
    const state = loadState();
    const t0 = nowUs();

    for (const m of moves) {
      const fromBay = state.bays.find((b) => b.bayId === m.fromBayId);
      const toBay = state.bays.find((b) => b.bayId === m.toBayId);
      const rec = state.activeVehicles[m.ticketId];
      if (!fromBay || !toBay || !rec) {
        return { status: "error", message: "Lot state changed before swap commit." };
      }
      fromBay.occupiedBy = null;
      toBay.occupiedBy = m.ticketId;
      rec.bayId = toBay.bayId;
      rec.bayType = toBay.type;
      rec.distance = toBay.distance;
      addLog(state, `SWAP ${rec.plate} (${rec.ticketId}): ${m.fromBayId} -> ${m.toBayId}`);
    }

    const targetBay = state.bays.find((b) => b.bayId === freedEvBayId);
    if (!targetBay || targetBay.occupiedBy !== null) {
      return { status: "error", message: `Target EV bay ${freedEvBayId} is not free.` };
    }

    const ticketId = nextTicketId(state);
    const plate = (rushInput.plate || "").trim().toUpperCase() || `EV-RUSH-${state.nextTicketSeq}`;
    const stayHours = Math.max(1, Math.min(12, parseInt(rushInput.stayHours, 10) || 2));
    const chargeNeeded = Math.max(1, Math.min(80, parseInt(rushInput.chargeNeeded, 10) || 14));

    const rushRecord = {
      ticketId,
      plate,
      bayId: targetBay.bayId,
      bayType: targetBay.type,
      distance: targetBay.distance,
      vehicleType: "EV",
      entryTime: currentClockStr(),
      stayHours,
      chargeNeeded,
      flexible: false,
      maxWalkDist: 40
    };

    targetBay.occupiedBy = ticketId;
    state.activeVehicles[ticketId] = rushRecord;
    addLog(state, `RUSH ADMIT ${plate} -> ${targetBay.bayId} [${ticketId}] (${chargeNeeded} kWh)`);

    const dt = nowUs() - t0;
    state.lastMetrics.backtrackUs = dt;
    saveState(state);

    return {
      status: "admitted",
      record: rushRecord,
      durationUs: dt,
      message: `Executed ${moves.length} swap(s) and admitted Rush EV ${plate} into ${targetBay.bayId} (${ticketId}).`
    };
  }

  /* ------------------------------------------------------------------------
     7. Deterministic Preset Test Cases (4 Required Demo Presets + Reset)
     ------------------------------------------------------------------------ */
  function seedVehicle(state, bayId, plate, vehicleType, stayHours, chargeNeeded, flexible, maxWalkDist, entryTime) {
    const bay = state.bays.find((b) => b.bayId === bayId);
    if (!bay) return;
    const ticketId = nextTicketId(state);
    const rec = {
      ticketId,
      plate,
      bayId: bay.bayId,
      bayType: bay.type,
      distance: bay.distance,
      vehicleType,
      entryTime,
      stayHours,
      chargeNeeded,
      flexible,
      maxWalkDist
    };
    bay.occupiedBy = ticketId;
    state.activeVehicles[ticketId] = rec;
  }

  function loadPreset(presetKey) {
    const state = createEmptyState();

    if (presetKey === "normal") {
      seedVehicle(state, "B01", "KA01EV11", "EV",       3, 18, false, 40, "09:05");
      seedVehicle(state, "B02", "KA02ST21", "Standard", 2,  0, true,  75, "09:10");
      seedVehicle(state, "B03", "KA03EV33", "EV",       4, 22, false, 40, "09:18");
      seedVehicle(state, "B04", "KA04ST44", "Standard", 5,  0, true,  80, "09:22");
      seedVehicle(state, "B05", "KA05ST55", "Standard", 1,  0, false, 30, "09:30");
      seedVehicle(state, "B06", "KA06EV66", "EV",       2, 12, false, 50, "09:35");
      seedVehicle(state, "B07", "KA07ST77", "Standard", 6,  0, true,  80, "09:42");
      addLog(state, "PRESET LOADED: Normal Flow (7 vehicles parked, 9 bays free)");
    } else if (presetKey === "full_queue") {
      // Fill all 16 bays
      const samples = [
        ["B01", "EV-101", "EV",       3, 16, false, 40, "08:30"],
        ["B02", "ST-201", "Standard", 2,  0, true,  80, "08:32"],
        ["B03", "EV-102", "EV",       4, 20, false, 40, "08:35"],
        ["B04", "ST-202", "Standard", 5,  0, true,  80, "08:38"],
        ["B05", "ST-203", "Standard", 3,  0, false, 40, "08:41"],
        ["B06", "EV-103", "EV",       2, 11, false, 45, "08:44"],
        ["B07", "ST-204", "Standard", 4,  0, true,  80, "08:46"],
        ["B08", "EV-104", "EV",       5, 24, false, 50, "08:50"],
        ["B09", "ST-205", "Standard", 1,  0, true,  80, "08:55"],
        ["B10", "ST-206", "Standard", 6,  0, true,  80, "09:00"],
        ["B11", "EV-105", "EV",       3, 15, false, 60, "09:03"],
        ["B12", "ST-207", "Standard", 2,  0, false, 60, "09:07"],
        ["B13", "ST-208", "Standard", 4,  0, true,  80, "09:11"],
        ["B14", "EV-106", "EV",       2, 10, false, 70, "09:14"],
        ["B15", "ST-209", "Standard", 3,  0, true,  80, "09:19"],
        ["B16", "ST-210", "Standard", 5,  0, true,  80, "09:23"]
      ];
      for (const s of samples) seedVehicle(state, ...s);

      state.waitingQueue = [
        { waitId: "W-501", plate: "KA-WAIT-1", vehicleType: "Standard", stayHours: 3, chargeNeeded: 0,  flexible: true,  maxWalkDist: 80, requestedAt: "09:28" },
        { waitId: "W-502", plate: "KA-WAIT-2", vehicleType: "EV",       stayHours: 2, chargeNeeded: 14, flexible: false, maxWalkDist: 45, requestedAt: "09:31" },
        { waitId: "W-503", plate: "KA-WAIT-3", vehicleType: "Standard", stayHours: 4, chargeNeeded: 0,  flexible: true,  maxWalkDist: 80, requestedAt: "09:35" }
      ];
      addLog(state, "PRESET LOADED: Full Lot Queue (16/16 occupied, 3 waiting in FIFO queue)");
    } else if (presetKey === "ev_bottleneck") {
      state.gridBudgetKw = 22;
      state.chargerMaxKw = 11;
      // 5 EVs requesting 88 kWh total across deadlines 1..4 hrs
      seedVehicle(state, "B01", "EV-URG-1", "EV", 1, 11, false, 30, "09:00");
      seedVehicle(state, "B03", "EV-MID-2", "EV", 2, 20, false, 35, "09:05");
      seedVehicle(state, "B06", "EV-MID-3", "EV", 3, 24, false, 40, "09:10");
      seedVehicle(state, "B08", "EV-LNG-4", "EV", 4, 22, false, 50, "09:12");
      seedVehicle(state, "B11", "EV-TOP-5", "EV", 2, 11, false, 55, "09:15");
      seedVehicle(state, "B02", "ST-401",   "Standard", 3, 0, true, 75, "09:18");
      addLog(state, "PRESET LOADED: EV Power Bottleneck (88 kWh demand vs 22 kW/hr grid cap)");
    } else if (presetKey === "ev_rush") {
      // All 6 EV bays occupied:
      // B01, B06, B08, B11, B14 are actively charging; B03 holds a flexible 0-kWh EV with maxWalkDist=35m.
      // Only Standard bay B15 (68m) is free initially, while B04 (22m) holds a flexible Standard car with maxWalkDist=75m!
      // Backtracking prunes direct B03 -> B15 (68m > 35m), then finds 2-step chain: B04 -> B15, then B03 -> B04!
      seedVehicle(state, "B01", "EV-CHG-1",  "EV",       3, 18, false, 30, "08:40");
      seedVehicle(state, "B03", "EV-FLEX-0", "EV",       4,  0, true,  35, "08:45");
      seedVehicle(state, "B06", "EV-CHG-2",  "EV",       2, 12, false, 40, "08:50");
      seedVehicle(state, "B08", "EV-CHG-3",  "EV",       3, 16, false, 45, "08:55");
      seedVehicle(state, "B11", "EV-CHG-4",  "EV",       4, 20, false, 55, "09:00");
      seedVehicle(state, "B14", "EV-CHG-5",  "EV",       2,  9, false, 65, "09:05");

      // Standard bays: all occupied except B15 (68m)
      seedVehicle(state, "B02", "ST-LOCK-1", "Standard", 3,  0, false, 20, "08:42");
      seedVehicle(state, "B04", "ST-FLEX-2", "Standard", 5,  0, true,  75, "08:48");
      seedVehicle(state, "B05", "ST-LOCK-3", "Standard", 2,  0, false, 30, "08:52");
      seedVehicle(state, "B07", "ST-LOCK-4", "Standard", 4,  0, false, 40, "08:58");
      seedVehicle(state, "B09", "ST-LOCK-5", "Standard", 3,  0, false, 45, "09:02");
      seedVehicle(state, "B10", "ST-LOCK-6", "Standard", 2,  0, false, 50, "09:06");
      seedVehicle(state, "B12", "ST-LOCK-7", "Standard", 4,  0, false, 55, "09:09");
      seedVehicle(state, "B13", "ST-LOCK-8", "Standard", 3,  0, false, 60, "09:12");
      seedVehicle(state, "B16", "ST-LOCK-9", "Standard", 5,  0, false, 80, "09:16");
      addLog(state, "PRESET LOADED: EV Rush Reassignment (6/6 EV full, 2-step chain available)");
    } else {
      addLog(state, "RESET: All 16 bays cleared.");
    }

    saveState(state);
    return state;
  }

  /* ------------------------------------------------------------------------
     Shared UI Navigation Helper (Browser-History Backtrack)
     ------------------------------------------------------------------------ */
  function goBack() {
    if (global.history && global.history.length > 1) {
      global.history.back();
    } else {
      global.location.href = "index.html";
    }
  }

  // Export clean API on window.ParkEngine (and module.exports for Node testing)
  const ParkEngine = {
    INITIAL_BAYS,
    MinHeap,
    FIFOQueue,
    loadState,
    saveState,
    buildRuntimeStructures,
    checkInVehicle,
    checkOutVehicle,
    mergeSort,
    binarySearchRange,
    runEvPowerDP,
    runRushBacktracking,
    commitRushSwap,
    loadPreset,
    formatUs
  };

  global.ParkEngine = ParkEngine;
  global.goBack = goBack;

  if (typeof module !== "undefined" && module.exports) {
    module.exports = ParkEngine;
  }
})(typeof window !== "undefined" ? window : globalThis);
