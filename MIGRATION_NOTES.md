# Migration to ES6 Modules

## Created Modules:
1. `js/utils.js` - Utility functions (getCoordinateFromKey, formatNumber, getNeighbors, heuristic)
2. `js/pathfinding.js` - Pathfinding functions (findNextStep, createRoadBetweenTowns, getAdjacentLairs)
3. `js/agents.js` - All agent classes (Agent, TraderAgent, SettlerAgent, ExplorerAgent, GathererAgent, MerchantAgent, TaxCollectorAgent, MonsterAgent)
4. `js/systems.js` - Simulation systems (EventLogger, EconomySystem, PopulationSystem, SimulationManager)
5. `js/main.js` - Main entry point
6. `js/hexgrid.js` - HexgridConfigurator class (needs to be created)

## TODO:
1. Create `js/hexgrid.js` that:
   - Imports from all modules
   - Contains HexgridConfigurator class
   - Updates constructor to use imported classes:
     - `new EventLogger()` -> imported
     - `new SimulationManager(this)` -> imported
     - `new EconomySystem(this)` -> imported
     - `new PopulationSystem(this)` -> imported
   - Replaces method implementations with calls to imported functions:
     - `findNextStep()` -> calls `findNextStep(this, ...)` from pathfinding.js
     - `getNeighbors()` -> calls `getNeighbors(...)` from utils.js
     - `heuristic()` -> calls `heuristic(...)` from utils.js
     - `formatNumber()` -> calls `formatNumber(...)` from utils.js
     - `getCoordinateFromKey()` -> calls `getCoordinateFromKey(...)` from utils.js
     - `createRoadBetweenTowns()` -> calls `createRoadBetweenTowns(this, ...)` from pathfinding.js
     - `getAdjacentLairs()` -> calls `getAdjacentLairs(this, ...)` from pathfinding.js

2. Update `index.html` to use `type="module"` (already done)

3. Test and fix any issues
