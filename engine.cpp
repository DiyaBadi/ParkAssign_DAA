/* ==========================================================================
   Parking Lot Slot & EV Charger Assigner — Core DAA Engine (C++17)
   Mirrors app.js 1-to-1 for terminal/JSON verification and lab viva demo.

   Compile: g++ -std=c++17 -O2 engine.cpp -o engine
   Run CLI: ./engine
   Run All 4 Preset Tests (JSON): ./engine --test
   ========================================================================== */

#include <algorithm>
#include <chrono>
#include <functional>
#include <iomanip>
#include <iostream>
#include <queue>
#include <sstream>
#include <string>
#include <unordered_map>
#include <vector>

// --------------------------------------------------------------------------
// Core Data Models
// --------------------------------------------------------------------------

struct Bay {
    std::string bayId;
    std::string type;     // "Standard" or "EV"
    int distance;         // meters from entrance gate
    std::string occupiedBy; // empty if free, else ticketId
};

struct VehicleRecord {
    std::string ticketId;
    std::string plate;
    std::string bayId;
    std::string bayType;
    int distance;
    std::string vehicleType; // "Standard" or "EV"
    std::string entryTime;
    int stayHours;
    int chargeNeeded;     // kWh (0 for Standard or non-charging EV)
    bool flexible;        // true if valet relocation is allowed
    int maxWalkDist;      // max distance (m) allowed on relocation
};

struct WaitingVehicle {
    std::string waitId;
    std::string plate;
    std::string vehicleType;
    int stayHours;
    int chargeNeeded;
    bool flexible;
    int maxWalkDist;
    std::string requestedAt;
};

// Comparator for Min-Heap (std::priority_queue is a max-heap by default,
// so return true when 'a' has GREATER distance than 'b').
struct BayMinCompare {
    bool operator()(const Bay& a, const Bay& b) const {
        if (a.distance != b.distance) {
            return a.distance > b.distance;
        }
        return a.bayId > b.bayId;
    }
};

struct TraceStep {
    std::string type; // "TRY", "PRUNE", "BACKTRACK", "SUCCESS"
    int depth;
    std::string text;
};

struct SwapMove {
    std::string ticketId;
    std::string plate;
    std::string fromBayId;
    int fromDist;
    std::string toBayId;
    int toDist;
};

struct DPSlot {
    int hourSlot;
    std::vector<int> allocations; // kWh per EV in evList
    int usedKw;
    int budgetKw;
};

struct DPResult {
    std::vector<VehicleRecord> evList;
    std::vector<DPSlot> slots;
    std::vector<int> deliveredPerEv;
    std::vector<int> remainingPerEv;
    int totalRequested = 0;
    int totalDelivered = 0;
    int gridBudgetKw = 22;
    int chargerMaxKw = 11;
    double durationUs = 0.0;
};

struct BacktrackResult {
    bool found = false;
    bool alreadyFree = false;
    std::string freedEvBayId;
    std::vector<SwapMove> moves;
    std::vector<TraceStep> trace;
    int nodesExplored = 0;
    double durationUs = 0.0;
};

// --------------------------------------------------------------------------
// JSON Escaping Helper
// --------------------------------------------------------------------------
static std::string jsonEscape(const std::string& s) {
    std::ostringstream oss;
    for (char c : s) {
        if (c == '"') oss << "\\\"";
        else if (c == '\\') oss << "\\\\";
        else if (c == '\n') oss << "\\n";
        else oss << c;
    }
    return oss.str();
}

// --------------------------------------------------------------------------
// ParkingEngine Class (Encapsulates all 7 DS & Algorithms)
// --------------------------------------------------------------------------
class ParkingEngine {
public:
    std::vector<Bay> bays;
    std::priority_queue<Bay, std::vector<Bay>, BayMinCompare> standardHeap;
    std::priority_queue<Bay, std::vector<Bay>, BayMinCompare> evHeap;
    std::unordered_map<std::string, VehicleRecord> activeRegistry;
    std::queue<WaitingVehicle> waitingQueue;

    int nextTicketSeq = 101;
    int gridBudgetKw = 22;
    int chargerMaxKw = 11;

    ParkingEngine() {
        resetEmpty();
    }

    void resetEmpty() {
        bays = {
            {"B01", "EV",       12, ""},
            {"B02", "Standard", 15, ""},
            {"B03", "EV",       18, ""},
            {"B04", "Standard", 22, ""},
            {"B05", "Standard", 26, ""},
            {"B06", "EV",       30, ""},
            {"B07", "Standard", 34, ""},
            {"B08", "EV",       38, ""},
            {"B09", "Standard", 42, ""},
            {"B10", "Standard", 46, ""},
            {"B11", "EV",       50, ""},
            {"B12", "Standard", 54, ""},
            {"B13", "Standard", 58, ""},
            {"B14", "EV",       62, ""},
            {"B15", "Standard", 68, ""},
            {"B16", "Standard", 75, ""}
        };
        activeRegistry.clear();
        while (!waitingQueue.empty()) waitingQueue.pop();
        nextTicketSeq = 101;
        gridBudgetKw = 22;
        chargerMaxKw = 11;
        rebuildHeaps();
    }

    void rebuildHeaps() {
        while (!standardHeap.empty()) standardHeap.pop();
        while (!evHeap.empty()) evHeap.pop();
        for (const auto& bay : bays) {
            if (bay.occupiedBy.empty()) {
                if (bay.type == "EV") evHeap.push(bay);
                else standardHeap.push(bay);
            }
        }
    }

    // ----------------------------------------------------------------------
    // 1. Greedy Check-In: O(log B) Min-Heap pop, or FIFO Queue enqueue
    // ----------------------------------------------------------------------
    std::string checkIn(const std::string& plate,
                        const std::string& vehicleType,
                        int stayHours,
                        int chargeNeeded,
                        bool flexible,
                        int maxWalkDist,
                        const std::string& entryTime = "09:30") {
        auto t0 = std::chrono::high_resolution_clock::now();

        auto& targetHeap = (vehicleType == "EV") ? evHeap : standardHeap;
        int finalCharge = (vehicleType == "EV") ? std::max(0, chargeNeeded) : 0;

        if (!targetHeap.empty()) {
            Bay chosen = targetHeap.top();
            targetHeap.pop();

            std::string ticketId = "T-" + std::to_string(nextTicketSeq++);
            VehicleRecord rec{
                ticketId, plate, chosen.bayId, chosen.type, chosen.distance,
                vehicleType, entryTime, stayHours, finalCharge, flexible, maxWalkDist
            };

            for (auto& b : bays) {
                if (b.bayId == chosen.bayId) {
                    b.occupiedBy = ticketId;
                    break;
                }
            }
            activeRegistry[ticketId] = rec;

            auto t1 = std::chrono::high_resolution_clock::now();
            double us = std::chrono::duration<double, std::micro>(t1 - t0).count();

            std::ostringstream oss;
            oss << std::fixed << std::setprecision(2)
                << "{\"status\":\"assigned\",\"ticketId\":\"" << ticketId
                << "\",\"bayId\":\"" << chosen.bayId
                << "\",\"distance\":" << chosen.distance
                << ",\"durationUs\":" << us << "}";
            return oss.str();
        }

        // Matching heap empty -> push to FIFO Waiting Queue
        std::string waitId = "W-" + std::to_string(nextTicketSeq++);
        waitingQueue.push(WaitingVehicle{
            waitId, plate, vehicleType, stayHours, finalCharge, flexible, maxWalkDist, entryTime
        });

        auto t1 = std::chrono::high_resolution_clock::now();
        double us = std::chrono::duration<double, std::micro>(t1 - t0).count();

        std::ostringstream oss;
        oss << std::fixed << std::setprecision(2)
            << "{\"status\":\"queued\",\"waitId\":\"" << waitId
            << "\",\"vehicleType\":\"" << vehicleType
            << "\",\"queueSize\":" << waitingQueue.size()
            << ",\"durationUs\":" << us << "}";
        return oss.str();
    }

    // ----------------------------------------------------------------------
    // 2. O(1) Hash Map Check-Out + Min-Heap Push + FIFO Auto-Assign
    // ----------------------------------------------------------------------
    std::string checkOut(const std::string& ticketId) {
        auto t0 = std::chrono::high_resolution_clock::now();

        auto it = activeRegistry.find(ticketId);
        if (it == activeRegistry.end()) {
            return "{\"status\":\"error\",\"message\":\"Ticket not found\"}";
        }

        VehicleRecord removed = it->second;
        activeRegistry.erase(it);

        Bay freedBay;
        for (auto& b : bays) {
            if (b.bayId == removed.bayId) {
                b.occupiedBy.clear();
                freedBay = b;
                break;
            }
        }

        if (freedBay.type == "EV") evHeap.push(freedBay);
        else standardHeap.push(freedBay);

        // Scan FIFO Queue for front eligible vehicle matching freedBay.type
        WaitingVehicle picked;
        bool hasAutoAssigned = false;
        std::queue<WaitingVehicle> tempQueue;
        while (!waitingQueue.empty()) {
            WaitingVehicle front = waitingQueue.front();
            waitingQueue.pop();
            if (!hasAutoAssigned && front.vehicleType == freedBay.type) {
                picked = front;
                hasAutoAssigned = true;
            } else {
                tempQueue.push(front);
            }
        }
        waitingQueue = tempQueue;

        std::string autoTicket;
        if (hasAutoAssigned) {
            auto& targetHeap = (freedBay.type == "EV") ? evHeap : standardHeap;
            Bay assigned = targetHeap.top();
            targetHeap.pop();

            autoTicket = "T-" + std::to_string(nextTicketSeq++);
            VehicleRecord newRec{
                autoTicket, picked.plate, assigned.bayId, assigned.type, assigned.distance,
                picked.vehicleType, "NOW", picked.stayHours, picked.chargeNeeded,
                picked.flexible, picked.maxWalkDist
            };
            for (auto& b : bays) {
                if (b.bayId == assigned.bayId) {
                    b.occupiedBy = autoTicket;
                    break;
                }
            }
            activeRegistry[autoTicket] = newRec;
        }

        auto t1 = std::chrono::high_resolution_clock::now();
        double us = std::chrono::duration<double, std::micro>(t1 - t0).count();

        std::ostringstream oss;
        oss << std::fixed << std::setprecision(2)
            << "{\"status\":\"checked_out\",\"freedBay\":\"" << freedBay.bayId
            << "\",\"autoAssigned\":" << (hasAutoAssigned ? "true" : "false")
            << ",\"autoTicket\":\"" << autoTicket
            << "\",\"durationUs\":" << us << "}";
        return oss.str();
    }

    // ----------------------------------------------------------------------
    // 3. Divide & Conquer: Merge Sort O(n log n) & Binary Search O(log n)
    // ----------------------------------------------------------------------
    static void mergeBays(std::vector<Bay>& arr, int l, int m, int r, int& comparisons) {
        std::vector<Bay> left(arr.begin() + l, arr.begin() + m + 1);
        std::vector<Bay> right(arr.begin() + m + 1, arr.begin() + r + 1);
        size_t i = 0, j = 0;
        int k = l;
        while (i < left.size() && j < right.size()) {
            comparisons++;
            if (left[i].distance < right[j].distance ||
                (left[i].distance == right[j].distance && left[i].bayId <= right[j].bayId)) {
                arr[k++] = left[i++];
            } else {
                arr[k++] = right[j++];
            }
        }
        while (i < left.size()) arr[k++] = left[i++];
        while (j < right.size()) arr[k++] = right[j++];
    }

    static void mergeSortBaysRec(std::vector<Bay>& arr, int l, int r, int& comparisons) {
        if (l >= r) return;
        int m = l + (r - l) / 2;
        mergeSortBaysRec(arr, l, m, comparisons);
        mergeSortBaysRec(arr, m + 1, r, comparisons);
        mergeBays(arr, l, m, r, comparisons);
    }

    static std::vector<Bay> binarySearchBayDistanceRange(std::vector<Bay> copyBays,
                                                         int minDist,
                                                         int maxDist,
                                                         int& sortComparisons,
                                                         int& bsComparisons) {
        sortComparisons = 0;
        bsComparisons = 0;
        if (!copyBays.empty()) {
            mergeSortBaysRec(copyBays, 0, static_cast<int>(copyBays.size()) - 1, sortComparisons);
        }

        // Lower bound: first bay with distance >= minDist
        int lo = 0, hi = static_cast<int>(copyBays.size());
        while (lo < hi) {
            int mid = lo + (hi - lo) / 2;
            bsComparisons++;
            if (copyBays[mid].distance < minDist) lo = mid + 1;
            else hi = mid;
        }
        int leftIdx = lo;

        // Upper bound: first bay with distance > maxDist
        lo = 0;
        hi = static_cast<int>(copyBays.size());
        while (lo < hi) {
            int mid = lo + (hi - lo) / 2;
            bsComparisons++;
            if (copyBays[mid].distance <= maxDist) lo = mid + 1;
            else hi = mid;
        }
        int rightIdx = lo;

        std::vector<Bay> matches;
        for (int idx = leftIdx; idx < rightIdx; ++idx) {
            matches.push_back(copyBays[idx]);
        }
        return matches;
    }

    // ----------------------------------------------------------------------
    // 4. Dynamic Programming: EV Power Scheduler (Bounded Knapsack DP)
    // ----------------------------------------------------------------------
    DPResult runEvPowerDP(int budgetKw, int capKw) const {
        auto t0 = std::chrono::high_resolution_clock::now();
        DPResult res;
        res.gridBudgetKw = budgetKw;
        res.chargerMaxKw = capKw;

        for (const auto& kv : activeRegistry) {
            if (kv.second.vehicleType == "EV" && kv.second.chargeNeeded > 0) {
                res.evList.push_back(kv.second);
            }
        }
        std::sort(res.evList.begin(), res.evList.end(),
                  [](const VehicleRecord& a, const VehicleRecord& b) {
                      return a.bayId < b.bayId;
                  });

        if (res.evList.empty()) {
            auto t1 = std::chrono::high_resolution_clock::now();
            res.durationUs = std::chrono::duration<double, std::micro>(t1 - t0).count();
            return res;
        }

        int maxHorizon = 1;
        for (const auto& ev : res.evList) {
            maxHorizon = std::max(maxHorizon, ev.stayHours);
            res.totalRequested += ev.chargeNeeded;
        }

        std::vector<int> remaining(res.evList.size(), 0);
        res.deliveredPerEv.assign(res.evList.size(), 0);
        for (size_t i = 0; i < res.evList.size(); ++i) {
            remaining[i] = res.evList[i].chargeNeeded;
        }

        for (int t = 1; t <= maxHorizon; ++t) {
            std::vector<int> activeIdx;
            for (int i = 0; i < static_cast<int>(res.evList.size()); ++i) {
                if (t <= res.evList[i].stayHours && remaining[i] > 0) {
                    activeIdx.push_back(i);
                }
            }

            int m = static_cast<int>(activeIdx.size());
            std::vector<int> slotAlloc(res.evList.size(), 0);

            if (m > 0) {
                std::vector<std::vector<int>> dp(m + 1, std::vector<int>(budgetKw + 1, 0));
                std::vector<std::vector<int>> choice(m + 1, std::vector<int>(budgetKw + 1, 0));

                for (int i = 1; i <= m; ++i) {
                    int evIdx = activeIdx[i - 1];
                    const VehicleRecord& ev = res.evList[evIdx];
                    int maxAdd = std::min(capKw, remaining[evIdx]);
                    int urgencyWeight = 1000 + (maxHorizon + 1 - ev.stayHours);

                    for (int w = 0; w <= budgetKw; ++w) {
                        int bestVal = dp[i - 1][w];
                        int bestK = 0;
                        int limit = std::min(maxAdd, w);
                        for (int k = 1; k <= limit; ++k) {
                            int candidate = dp[i - 1][w - k] + k * urgencyWeight;
                            if (candidate > bestVal) {
                                bestVal = candidate;
                                bestK = k;
                            }
                        }
                        dp[i][w] = bestVal;
                        choice[i][w] = bestK;
                    }
                }

                int w = budgetKw;
                for (int i = m; i >= 1; --i) {
                    int k = choice[i][w];
                    int evIdx = activeIdx[i - 1];
                    slotAlloc[evIdx] = k;
                    remaining[evIdx] -= k;
                    res.deliveredPerEv[evIdx] += k;
                    res.totalDelivered += k;
                    w -= k;
                }
            }

            int used = 0;
            for (int x : slotAlloc) used += x;
            res.slots.push_back(DPSlot{t, slotAlloc, used, budgetKw});
        }

        res.remainingPerEv = remaining;
        auto t1 = std::chrono::high_resolution_clock::now();
        res.durationUs = std::chrono::duration<double, std::micro>(t1 - t0).count();
        return res;
    }

    // ----------------------------------------------------------------------
    // 5. Backtracking: EV Rush Reassignment (Bounded DFS Swap Search)
    // ----------------------------------------------------------------------
    BacktrackResult runRushBacktracking(int maxDepth = 4) const {
        auto t0 = std::chrono::high_resolution_clock::now();
        BacktrackResult result;

        struct SimBay {
            std::string bayId;
            std::string type;
            int distance;
            bool hasOcc;
            VehicleRecord occ;
        };

        std::vector<SimBay> sim;
        for (const auto& b : bays) {
            SimBay sb{b.bayId, b.type, b.distance, false, {}};
            if (!b.occupiedBy.empty()) {
                auto it = activeRegistry.find(b.occupiedBy);
                if (it != activeRegistry.end()) {
                    sb.hasOcc = true;
                    sb.occ = it->second;
                }
            }
            sim.push_back(sb);
        }

        for (const auto& sb : sim) {
            if (sb.type == "EV" && !sb.hasOcc) {
                result.found = true;
                result.alreadyFree = true;
                result.freedEvBayId = sb.bayId;
                result.nodesExplored = 1;
                result.trace.push_back({"SUCCESS", 0, "EV bay " + sb.bayId + " already free."});
                auto t1 = std::chrono::high_resolution_clock::now();
                result.durationUs = std::chrono::duration<double, std::micro>(t1 - t0).count();
                return result;
            }
        }

        auto isRelocatable = [](const VehicleRecord& v) {
            return v.flexible && (v.vehicleType == "Standard" || v.chargeNeeded == 0);
        };

        std::function<bool(int, std::string, std::string)> dfs =
            [&](int depth, const std::string& lastFrom, const std::string& lastTo) -> bool {
            result.nodesExplored++;

            for (const auto& sb : sim) {
                if (sb.type == "EV" && !sb.hasOcc) {
                    result.freedEvBayId = sb.bayId;
                    result.trace.push_back({"SUCCESS", depth, "GOAL REACHED: EV bay " + sb.bayId + " is now free!"});
                    return true;
                }
            }

            if (depth >= maxDepth) {
                result.trace.push_back({"PRUNE", depth, "Depth limit reached — backtracking."});
                return false;
            }

            std::vector<int> srcIndices;
            std::vector<int> freeStdIndices;
            for (int i = 0; i < static_cast<int>(sim.size()); ++i) {
                if (sim[i].hasOcc) srcIndices.push_back(i);
                else if (sim[i].type == "Standard") freeStdIndices.push_back(i);
            }

            std::sort(srcIndices.begin(), srcIndices.end(), [&](int a, int b) {
                if (sim[a].type != sim[b].type) return sim[a].type == "EV";
                return sim[a].bayId < sim[b].bayId;
            });

            if (freeStdIndices.empty()) {
                result.trace.push_back({"PRUNE", depth, "No free Standard bays available."});
                return false;
            }

            for (int si : srcIndices) {
                if (!isRelocatable(sim[si].occ)) {
                    if (sim[si].type == "EV" && depth == 0) {
                        result.trace.push_back({"PRUNE", depth, "Skip " + sim[si].bayId + " (" + sim[si].occ.plate + "): charging or non-flexible."});
                    }
                    continue;
                }

                for (int di : freeStdIndices) {
                    if (lastFrom == sim[di].bayId && lastTo == sim[si].bayId) continue;

                    if (sim[di].distance > sim[si].occ.maxWalkDist) {
                        result.trace.push_back({
                            "PRUNE", depth + 1,
                            "Prune " + sim[si].occ.plate + " (" + sim[si].bayId + "->" + sim[di].bayId + "): " +
                            std::to_string(sim[di].distance) + "m > maxWalk " + std::to_string(sim[si].occ.maxWalkDist) + "m"
                        });
                        continue;
                    }

                    VehicleRecord moved = sim[si].occ;
                    result.trace.push_back({
                        "TRY", depth + 1,
                        "Try moving " + moved.plate + " (" + sim[si].bayId + " -> " + sim[di].bayId + ")"
                    });

                    sim[di].occ = moved;
                    sim[di].hasOcc = true;
                    sim[si].hasOcc = false;
                    result.moves.push_back({moved.ticketId, moved.plate, sim[si].bayId, sim[si].distance, sim[di].bayId, sim[di].distance});

                    if (dfs(depth + 1, sim[si].bayId, sim[di].bayId)) {
                        return true;
                    }

                    // Backtrack
                    result.moves.pop_back();
                    sim[si].occ = moved;
                    sim[si].hasOcc = true;
                    sim[di].hasOcc = false;
                    result.trace.push_back({
                        "BACKTRACK", depth + 1,
                        "Backtrack " + moved.plate + ": undo " + sim[si].bayId + " -> " + sim[di].bayId
                    });
                }
            }

            return false;
        };

        result.found = dfs(0, "", "");
        if (!result.found) result.moves.clear();
        auto t1 = std::chrono::high_resolution_clock::now();
        result.durationUs = std::chrono::duration<double, std::micro>(t1 - t0).count();
        return result;
    }

    // ----------------------------------------------------------------------
    // 6. Preset Loaders (Matching app.js Presets 1-to-1)
    // ----------------------------------------------------------------------
    void seedBay(const std::string& bayId, const std::string& plate, const std::string& vehicleType,
                 int stayHours, int chargeNeeded, bool flexible, int maxWalkDist, const std::string& entryTime) {
        for (auto& b : bays) {
            if (b.bayId == bayId) {
                std::string ticketId = "T-" + std::to_string(nextTicketSeq++);
                b.occupiedBy = ticketId;
                activeRegistry[ticketId] = VehicleRecord{
                    ticketId, plate, b.bayId, b.type, b.distance,
                    vehicleType, entryTime, stayHours, chargeNeeded, flexible, maxWalkDist
                };
                break;
            }
        }
    }

    void loadPreset(const std::string& preset) {
        resetEmpty();
        if (preset == "normal") {
            seedBay("B01", "KA01EV11", "EV",       3, 18, false, 40, "09:05");
            seedBay("B02", "KA02ST21", "Standard", 2,  0, true,  75, "09:10");
            seedBay("B03", "KA03EV33", "EV",       4, 22, false, 40, "09:18");
            seedBay("B04", "KA04ST44", "Standard", 5,  0, true,  80, "09:22");
            seedBay("B05", "KA05ST55", "Standard", 1,  0, false, 30, "09:30");
            seedBay("B06", "KA06EV66", "EV",       2, 12, false, 50, "09:35");
            seedBay("B07", "KA07ST77", "Standard", 6,  0, true,  80, "09:42");
        } else if (preset == "full_queue") {
            seedBay("B01", "EV-101", "EV",       3, 16, false, 40, "08:30");
            seedBay("B02", "ST-201", "Standard", 2,  0, true,  80, "08:32");
            seedBay("B03", "EV-102", "EV",       4, 20, false, 40, "08:35");
            seedBay("B04", "ST-202", "Standard", 5,  0, true,  80, "08:38");
            seedBay("B05", "ST-203", "Standard", 3,  0, false, 40, "08:41");
            seedBay("B06", "EV-103", "EV",       2, 11, false, 45, "08:44");
            seedBay("B07", "ST-204", "Standard", 4,  0, true,  80, "08:46");
            seedBay("B08", "EV-104", "EV",       5, 24, false, 50, "08:50");
            seedBay("B09", "ST-205", "Standard", 1,  0, true,  80, "08:55");
            seedBay("B10", "ST-206", "Standard", 6,  0, true,  80, "09:00");
            seedBay("B11", "EV-105", "EV",       3, 15, false, 60, "09:03");
            seedBay("B12", "ST-207", "Standard", 2,  0, false, 60, "09:07");
            seedBay("B13", "ST-208", "Standard", 4,  0, true,  80, "09:11");
            seedBay("B14", "EV-106", "EV",       2, 10, false, 70, "09:14");
            seedBay("B15", "ST-209", "Standard", 3,  0, true,  80, "09:19");
            seedBay("B16", "ST-210", "Standard", 5,  0, true,  80, "09:23");
            waitingQueue.push({"W-501", "KA-WAIT-1", "Standard", 3,  0, true,  80, "09:28"});
            waitingQueue.push({"W-502", "KA-WAIT-2", "EV",       2, 14, false, 45, "09:31"});
            waitingQueue.push({"W-503", "KA-WAIT-3", "Standard", 4,  0, true,  80, "09:35"});
        } else if (preset == "ev_bottleneck") {
            gridBudgetKw = 22;
            chargerMaxKw = 11;
            seedBay("B01", "EV-URG-1", "EV", 1, 11, false, 30, "09:00");
            seedBay("B03", "EV-MID-2", "EV", 2, 20, false, 35, "09:05");
            seedBay("B06", "EV-MID-3", "EV", 3, 24, false, 40, "09:10");
            seedBay("B08", "EV-LNG-4", "EV", 4, 22, false, 50, "09:12");
            seedBay("B11", "EV-TOP-5", "EV", 2, 11, false, 55, "09:15");
            seedBay("B02", "ST-401",   "Standard", 3, 0, true, 75, "09:18");
        } else if (preset == "ev_rush") {
            seedBay("B01", "EV-CHG-1",  "EV",       3, 18, false, 30, "08:40");
            seedBay("B03", "EV-FLEX-0", "EV",       4,  0, true,  35, "08:45");
            seedBay("B06", "EV-CHG-2",  "EV",       2, 12, false, 40, "08:50");
            seedBay("B08", "EV-CHG-3",  "EV",       3, 16, false, 45, "08:55");
            seedBay("B11", "EV-CHG-4",  "EV",       4, 20, false, 55, "09:00");
            seedBay("B14", "EV-CHG-5",  "EV",       2,  9, false, 65, "09:05");
            seedBay("B02", "ST-LOCK-1", "Standard", 3,  0, false, 20, "08:42");
            seedBay("B04", "ST-FLEX-2", "Standard", 5,  0, true,  75, "08:48");
            seedBay("B05", "ST-LOCK-3", "Standard", 2,  0, false, 30, "08:52");
            seedBay("B07", "ST-LOCK-4", "Standard", 4,  0, false, 40, "08:58");
            seedBay("B09", "ST-LOCK-5", "Standard", 3,  0, false, 45, "09:02");
            seedBay("B10", "ST-LOCK-6", "Standard", 2,  0, false, 50, "09:06");
            seedBay("B12", "ST-LOCK-7", "Standard", 4,  0, false, 55, "09:09");
            seedBay("B13", "ST-LOCK-8", "Standard", 3,  0, false, 60, "09:12");
            seedBay("B16", "ST-LOCK-9", "Standard", 5,  0, false, 80, "09:16");
        }
        rebuildHeaps();
    }

    // ----------------------------------------------------------------------
    // JSON Serializers
    // ----------------------------------------------------------------------
    std::string stateToJson() const {
        std::ostringstream oss;
        oss << "{\n"
            << "  \"freeStandardHeapCount\": " << standardHeap.size() << ",\n"
            << "  \"freeEvHeapCount\": " << evHeap.size() << ",\n"
            << "  \"activeRegistryCount\": " << activeRegistry.size() << ",\n"
            << "  \"waitingQueueCount\": " << waitingQueue.size() << ",\n"
            << "  \"nearestStandardBay\": \"" << (standardHeap.empty() ? "NONE" : standardHeap.top().bayId) << "\",\n"
            << "  \"nearestEvBay\": \"" << (evHeap.empty() ? "NONE" : evHeap.top().bayId) << "\"\n"
            << "}";
        return oss.str();
    }

    static std::string dpToJson(const DPResult& dp) {
        std::ostringstream oss;
        oss << std::fixed << std::setprecision(2);
        oss << "{\n"
            << "  \"gridBudgetKw\": " << dp.gridBudgetKw << ",\n"
            << "  \"chargerMaxKw\": " << dp.chargerMaxKw << ",\n"
            << "  \"totalRequestedKwh\": " << dp.totalRequested << ",\n"
            << "  \"totalDeliveredKwh\": " << dp.totalDelivered << ",\n"
            << "  \"durationUs\": " << dp.durationUs << ",\n"
            << "  \"slots\": [\n";
        for (size_t s = 0; s < dp.slots.size(); ++s) {
            const auto& sl = dp.slots[s];
            oss << "    {\"hourSlot\": " << sl.hourSlot << ", \"usedKw\": " << sl.usedKw << ", \"allocations\": [";
            for (size_t i = 0; i < sl.allocations.size(); ++i) {
                oss << sl.allocations[i] << (i + 1 < sl.allocations.size() ? ", " : "");
            }
            oss << "]}" << (s + 1 < dp.slots.size() ? "," : "") << "\n";
        }
        oss << "  ]\n}";
        return oss.str();
    }

    static std::string backtrackToJson(const BacktrackResult& bt) {
        std::ostringstream oss;
        oss << std::fixed << std::setprecision(2);
        oss << "{\n"
            << "  \"found\": " << (bt.found ? "true" : "false") << ",\n"
            << "  \"freedEvBayId\": \"" << jsonEscape(bt.freedEvBayId) << "\",\n"
            << "  \"nodesExplored\": " << bt.nodesExplored << ",\n"
            << "  \"durationUs\": " << bt.durationUs << ",\n"
            << "  \"moves\": [\n";
        for (size_t i = 0; i < bt.moves.size(); ++i) {
            const auto& m = bt.moves[i];
            oss << "    {\"ticketId\": \"" << m.ticketId << "\", \"plate\": \"" << m.plate
                << "\", \"from\": \"" << m.fromBayId << "\", \"to\": \"" << m.toBayId << "\"}"
                << (i + 1 < bt.moves.size() ? "," : "") << "\n";
        }
        oss << "  ],\n  \"traceCount\": " << bt.trace.size() << "\n}";
        return oss.str();
    }
};

// --------------------------------------------------------------------------
// Automated Test Mode (--test): Exercises all 4 presets + D&C in JSON
// --------------------------------------------------------------------------
static void runAllPresetTests() {
    ParkingEngine eng;

    std::cout << "=== DAA ENGINE TEST SUITE (JSON OUTPUT) ===\n\n";

    // 1. Normal Flow + Divide & Conquer
    eng.loadPreset("normal");
    int sortCmp = 0, bsCmp = 0;
    auto matches = ParkingEngine::binarySearchBayDistanceRange(eng.bays, 15, 45, sortCmp, bsCmp);
    std::cout << "[1] Preset: Normal Flow\n" << eng.stateToJson() << "\n";
    std::cout << "Merge Sort Comparisons: " << sortCmp
              << " | Binary Search [15m..45m] Comparisons: " << bsCmp
              << " | Matches: " << matches.size() << "\n\n";

    // 2. Full Lot Queue + Check-Out Auto-Assign
    eng.loadPreset("full_queue");
    std::cout << "[2] Preset: Full Lot Queue (Before Check-Out)\n" << eng.stateToJson() << "\n";
    std::cout << "Check-Out T-102 (Standard B02): " << eng.checkOut("T-102") << "\n\n";

    // 3. EV Power Bottleneck (DP)
    eng.loadPreset("ev_bottleneck");
    DPResult dp = eng.runEvPowerDP(22, 11);
    std::cout << "[3] Preset: EV Power Bottleneck (Bounded Knapsack DP)\n"
              << ParkingEngine::dpToJson(dp) << "\n\n";

    // 4. EV Rush Reassignment (Backtracking)
    eng.loadPreset("ev_rush");
    BacktrackResult bt = eng.runRushBacktracking(4);
    std::cout << "[4] Preset: EV Rush Reassignment (Backtracking)\n"
              << ParkingEngine::backtrackToJson(bt) << "\n";
}

// --------------------------------------------------------------------------
// Interactive Terminal Menu (for Faculty Demo)
// --------------------------------------------------------------------------
int main(int argc, char* argv[]) {
    if (argc > 1 && std::string(argv[1]) == "--test") {
        runAllPresetTests();
        return 0;
    }

    ParkingEngine eng;
    int choice = -1;

    while (true) {
        std::cout << "\n--- ParkAssign DAA C++17 Engine ---\n"
                  << "1. Check In Vehicle (Greedy Min-Heap)\n"
                  << "2. Check Out Ticket (Hash Map + FIFO)\n"
                  << "3. Merge Sort + Binary Search Range [min..max m]\n"
                  << "4. Run EV Power DP Scheduler\n"
                  << "5. Run EV Rush Backtracking\n"
                  << "6. Load Preset (normal / full_queue / ev_bottleneck / ev_rush)\n"
                  << "7. Print State JSON\n"
                  << "8. Run All 4 Preset Tests\n"
                  << "0. Exit\n"
                  << "Select: ";
        if (!(std::cin >> choice)) break;

        if (choice == 0) break;
        else if (choice == 1) {
            std::string plate, type;
            int stay, kwh, walk;
            int flexInt;
            std::cout << "Plate Type(Standard/EV) StayHrs ChargeKwh Flexible(1/0) MaxWalkM: ";
            std::cin >> plate >> type >> stay >> kwh >> flexInt >> walk;
            std::cout << eng.checkIn(plate, type, stay, kwh, flexInt != 0, walk) << "\n";
        } else if (choice == 2) {
            std::string tid;
            std::cout << "Ticket ID: ";
            std::cin >> tid;
            std::cout << eng.checkOut(tid) << "\n";
        } else if (choice == 3) {
            int mn, mx, sCmp = 0, bCmp = 0;
            std::cout << "MinDist MaxDist: ";
            std::cin >> mn >> mx;
            auto res = ParkingEngine::binarySearchBayDistanceRange(eng.bays, mn, mx, sCmp, bCmp);
            std::cout << "{\"sortComparisons\":" << sCmp << ",\"bsComparisons\":" << bCmp
                      << ",\"matches\":" << res.size() << "}\n";
        } else if (choice == 4) {
            int budget, cap;
            std::cout << "GridBudgetKw ChargerCapKw: ";
            std::cin >> budget >> cap;
            std::cout << ParkingEngine::dpToJson(eng.runEvPowerDP(budget, cap)) << "\n";
        } else if (choice == 5) {
            std::cout << ParkingEngine::backtrackToJson(eng.runRushBacktracking(4)) << "\n";
        } else if (choice == 6) {
            std::string p;
            std::cout << "Preset name: ";
            std::cin >> p;
            eng.loadPreset(p);
            std::cout << eng.stateToJson() << "\n";
        } else if (choice == 7) {
            std::cout << eng.stateToJson() << "\n";
        } else if (choice == 8) {
            runAllPresetTests();
        }
    }

    return 0;
}
