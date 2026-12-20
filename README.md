# Parking Lot Slot & EV Charger Assigner (DAA Lab Project)

A lightweight, offline-first web application and C++17 core engine demonstrating **Design and Analysis of Algorithms (DAA)** concepts for a 16-bay smart parking lot (10 Standard bays + 6 EV Charger bays).

## Files

- `engine.cpp` — C++17 core engine implementing all data structures and algorithms with structured JSON output and `--test` CLI mode.
- `app.js` — Vanilla JS engine mirroring `engine.cpp` 1-to-1 with `localStorage` state synchronization across all pages.
- `styles.css` — Shared dark-theme stylesheet (`#0f1115`, `#171a21`, `#262b36`, `#e53935` accent).
- `index.html` — **Parking Lot Grid & Live Operations** (16-bay overview, Check-In, Check-Out, FIFO Waiting Queue, Operations Log).
- `algorithms.html` — **Sorted View & Range Lookup** (Merge Sort + Binary Search range queries).
- `ev-scheduler.html` — **EV Power Scheduler** (Dynamic Programming hourly power allocation matrix).
- `rush-reassign.html` — **EV Rush Reassignment** (Backtracking DFS swap search & trace).
- `inspector.html` — **Algorithm & Data Structure Inspector** (live Min-Heaps, Hash Map, FIFO Queue, timings, and 4 preset test cases).

## Data Structures & Algorithms Implemented

| Component | Structure / Paradigm | Complexity |
|---|---|---|
| Standard & EV Free Bays | Two Binary Min-Heaps (`std::priority_queue` / `MinHeap`) | `O(log B)` insert/pop |
| Active Vehicle Registry | Hash Map (`std::unordered_map` / `Map`) | `O(1)` avg lookup/delete |
| Overflow Waiting List | FIFO Queue (`std::queue` / `FIFOQueue`) | `O(1)` enqueue, `O(Q)` eligible match |
| Nearest Bay Assignment | Greedy Algorithm | `O(log B)` |
| Sorted View & Range Query | Divide & Conquer (Recursive Merge Sort + Binary Search) | `O(n log n)` sort, `O(log n)` search |
| EV Power Allocation | Dynamic Programming (Bounded Knapsack DP per slot) | `O(T · M · B · C)` |
| EV Rush Reassignment | Backtracking (Bounded DFS with distance & flexibility pruning) | Bounded depth `<= 4` |

## Running the Web UI

Open `index.html` directly in any modern browser (Chrome, Edge, Firefox). No server, database, or build step is required. State persists automatically via `localStorage`.

For a quick lab demonstration, open **DS Inspector** (`inspector.html`) and click any of the 4 preset buttons:
1. **Normal Flow**
2. **Full Lot Queue**
3. **EV Power Bottleneck**
4. **EV Rush Reassignment**

## Compiling & Running `engine.cpp` (C++17)

Compile with `g++`:

```bash
g++ -std=c++17 engine.cpp -o engine
```

Run the automated 4-preset JSON test suite for faculty demo:

```bash
./engine --test
```

Or run the interactive terminal menu:

```bash
./engine
```
