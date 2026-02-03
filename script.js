// ============================================================================
// SIMULATION SYSTEM - Bare Bones
// ============================================================================

class EventLogger {
    constructor() {
        this.history = [];
        this.currentTick = 0;
    }
    
    logEvent(type, data = {}) {
        const event = {
            tick: this.currentTick,
            timestamp: new Date().toISOString(),
            type: type,
            ...data
        };
        this.history.push(event);
    }
    
    clearHistory() {
        this.history = [];
        this.currentTick = 0;
    }
    
    incrementTick() {
        this.currentTick++;
    }
}

// ============================================================================
// REMOVED: Duplicate SimulationManager classes (leftover code)
// The real SimulationManager class is defined later in the file
// ============================================================================

// ============================================================================
// BASE AGENT CLASS
// ============================================================================

class Agent {
    constructor(id, type, startPos, config = {}) {
        this.id = id;
        this.type = type;
        this.current = { col: startPos.col, row: startPos.row };
        this.goal = null;
        this.reached = false;
        this.pathDeviation = config.pathDeviation || 0.1; // More goal-oriented
    }
    
    setGoal(destination, hexgrid) {
        this.goal = { col: destination.col, row: destination.row };
        this.reached = false;
    }
    
    moveTo(position, hexgrid) {
        this.current = { col: position.col, row: position.row };
        
        // Monsters don't affect traversability - they're destructive, not constructive
        if (this.type === 'monster') {
            // Monsters don't create paths or affect traversability
            // But track moves for settlement logic
            if (this.movesMade !== undefined) {
                this.movesMade++;
            }
            return;
        }
        
        // Update traversable value with capping
        // Settlers and other base agents have minimal impact on traversability
        const key = `${position.col},${position.row}`;
        const baseValue = hexgrid.baseTraversabilityValues.get(key) || 3;
        const currentValue = hexgrid.traversableValues.get(key) || baseValue;
        
        // Base agents (settlers) have minimal impact (0.1) - they don't create roads
        const increment = 0.1;
        const newValue = Math.min(hexgrid.maxTraversabilityValue, currentValue + increment);
        hexgrid.traversableValues.set(key, newValue);
        
        // Base agents don't create roads - only update existing roads
        const currentTick = hexgrid.eventLogger.currentTick || 0;
        const hexData = hexgrid.hexData.get(key);
        if (hexData && hexData.road && typeof hexData.road === 'object') {
            // Update lastUsed for existing road
            hexData.road.lastUsed = currentTick;
        }
        // No road creation for base agents
        
        // Update visuals if simulation is running
        if (hexgrid.simulationRunning) {
            hexgrid.updateTraversableVisuals();
        }
    }
    
    logJourneyComplete(hexgrid) {
        hexgrid.logEvent('agent_journey_complete', {
            agentId: this.id,
            agentType: this.type,
            from: `${this.current.col},${this.current.row}`,
            to: this.goal ? `${this.goal.col},${this.goal.row}` : 'unknown'
        });
    }
    
    update(hexgrid) {
        // Base update method - subclasses override this
    }
}

// ============================================================================
// AGENT CLASSES
// ============================================================================

class TraderAgent extends Agent {
    constructor(id, startPos, config) {
        super(id, 'trader', startPos, config);
        this.cargo = config.cargo || {};
        this.gold = config.gold || 100;
        this.homeTown = startPos;
        const hexgrid = config.hexgrid || (startPos.hexgrid);
        const settings = hexgrid?.agentSettings?.trader || {};
        this.pathDeviation = config.pathDeviation || settings.pathDeviation || 0.1;
        this.returnHomeChance = config.returnHomeChance || settings.returnHomeChance || 0.15;
        this.traversabilityIncrement = config.traversabilityIncrement || settings.traversabilityIncrement || 3;
    }
    
    moveTo(position, hexgrid) {
        // Traders are the primary road builders - they establish trade routes
        this.current = { col: position.col, row: position.row };
        
        const key = `${position.col},${position.row}`;
        const baseValue = hexgrid.baseTraversabilityValues.get(key) || 3;
        const currentValue = hexgrid.traversableValues.get(key) || baseValue;
        
        // Traders improve traversability (they establish trade routes)
        // Cap at maxTraversabilityValue
        const increment = this.traversabilityIncrement || 3;
        const newValue = Math.min(hexgrid.maxTraversabilityValue, currentValue + increment);
        hexgrid.traversableValues.set(key, newValue);
        
        // Only traders create roads - use a fixed threshold based on trader activity
        const currentTick = hexgrid.eventLogger.currentTick || 0;
        const hexData = hexgrid.hexData.get(key);
        if (hexData && hexData.road && typeof hexData.road === 'object') {
            // Update lastUsed for existing road
            hexData.road.lastUsed = currentTick;
        } else {
            // For road creation, only consider agent movement (subtract base terrain)
            const baseValue = hexgrid.baseTraversabilityValues.get(key) || 3;
            const agentImprovement = newValue - baseValue;
            
            // Use configurable trail threshold from hexgrid (increased to reduce scattered roads)
            let trailThreshold = hexgrid.trailThreshold || 15; // Increased from 8 to 15
            
            // Water hexes require 2x the threshold
            const terrain = hexgrid.terrainData.get(key);
            if (terrain && (terrain.type === 'Ocean' || terrain.type === 'Deep Ocean')) {
                trailThreshold = trailThreshold * 2;
            }
            
            if (agentImprovement >= trailThreshold) {
                hexgrid.initializeRoad(key, currentTick);
            }
        }
        
        // Update visuals if simulation is running
        if (hexgrid.simulationRunning) {
            hexgrid.updateTraversableVisuals();
        }
    }
    
    update(hexgrid) {
        super.update(hexgrid);
        
        // Ensure trader always has a goal (a town to visit)
        // Traders should never wander aimlessly - they must have a destination
        if (!this.goal || this.reached) {
            // Find a new destination immediately
            this.findNewDestination(hexgrid);
            // If still no goal after trying to find one, return home
            if (!this.goal) {
                this.setGoal(this.homeTown, hexgrid);
            }
        }
        
        // Create roads as trader moves (only if home settlement is town or larger)
        if (this.goal && !this.reached) {
            const homeKey = `${this.homeTown.col},${this.homeTown.row}`;
            const homeData = hexgrid.hexData.get(homeKey);
            const homeSize = homeData?.town?.size || 'settlement';
            
            // Only create roads if home settlement is town or larger
            if (homeSize === 'town' || homeSize === 'city' || homeSize === 'keep') {
                const currentKey = `${this.current.col},${this.current.row}`;
                hexgrid.initializeRoad(currentKey, hexgrid.eventLogger.currentTick);
            }
        }
        
        if (this.reached && this.goal) {
            // Trade at destination
            const goalKey = `${this.goal.col},${this.goal.row}`;
            const townData = hexgrid.hexData.get(goalKey);
            
            if (townData && townData.town) {
                // Simple trade: exchange goods for gold
                const economy = hexgrid.economySystem;
                if (economy) {
                    const tradeResult = economy.processTrade(this, goalKey);
                    hexgrid.logEvent('agent_trade', {
                        agentId: this.id,
                        agentType: this.type,
                        location: goalKey,
                        result: tradeResult
                    });
                }
                
                // Create road path between home and destination if home is town or larger
                const homeKey = `${this.homeTown.col},${this.homeTown.row}`;
                const homeData = hexgrid.hexData.get(homeKey);
                const homeSize = homeData?.town?.size || 'settlement';
                
                if (homeSize === 'town' || homeSize === 'city' || homeSize === 'keep') {
                    // Create road between towns using pathfinding
                    hexgrid.createRoadBetweenTowns(
                        { key: homeKey, col: this.homeTown.col, row: this.homeTown.row },
                        { key: goalKey, col: this.goal.col, row: this.goal.row }
                    );
                }
            }
            
            // After trading, find a new destination
            // Traders should complete their journey before changing goals
            // Only return home occasionally to keep traders moving between cities
            if (Math.random() < this.returnHomeChance) {
                this.setGoal(this.homeTown, hexgrid);
            } else {
                this.findNewDestination(hexgrid);
            }
        }
    }
    
    findNewDestination(hexgrid) {
        const towns = [];
        hexgrid.hexData.forEach((data, key) => {
            if (data.town && data.town.size !== 'ruin' && key !== `${this.homeTown.col},${this.homeTown.row}`) {
                const [col, row] = key.split(',').map(Number);
                const townSize = data.town.size || 'settlement';
                const sizeWeight = this.getTownSizeWeight(townSize);
                towns.push({ col, row, key, sizeWeight });
            }
        });
        
        if (towns.length > 0) {
            // Weight selection by town size (larger towns much more desirable - cities/keeps prioritized)
            const totalWeight = towns.reduce((sum, t) => sum + t.sizeWeight, 0);
            let random = Math.random() * totalWeight;
            let destination = towns[0];
            
            for (const town of towns) {
                random -= town.sizeWeight;
                if (random <= 0) {
                    destination = town;
                    break;
                }
            }
            
            this.setGoal(destination, hexgrid);
        } else {
            // No other towns available - return home
            this.setGoal(this.homeTown, hexgrid);
        }
    }
    
    getTownSizeWeight(size) {
        // Larger towns are much more desirable - cities and keeps get strong preference
        // This ensures traders prioritize moving between cities to strengthen connections
        const weights = {
            'settlement': 1,
            'hamlet': 2,
            'town': 4,
            'city': 16,  // Increased from 8 to 16 - cities are very attractive
            'keep': 32   // Increased from 16 to 32 - keeps are most attractive
        };
        return weights[size] || 1;
    }
}

class SettlerAgent extends Agent {
    constructor(id, startPos, config) {
        super(id, 'settler', startPos, config);
        this.population = config.population || 10;
        this.settled = false;
        const hexgrid = config.hexgrid || (startPos.hexgrid);
        const settings = hexgrid?.agentSettings?.settler || {};
        this.pathDeviation = config.pathDeviation || settings.pathDeviation || 0.15;
        this.movesRemaining = config.maxMoves || settings.maxMoves || 20;
        this.movesMade = 0; // Track how many moves we've made
        this.bestLocation = null; // Track the best location found so far
        this.bestValue = -Infinity; // Track the best value found
        this.minDistanceFromSettlements = config.minDistanceFromSettlements || settings.minDistanceFromSettlements || 2;
        this.searchRadius = config.searchRadius || settings.searchRadius || 8;
    }
    
    // Check if a location is too close to an existing settlement/town/city
    isTooCloseToSettlement(hexgrid, col, row) {
        // Check all hexes in hexData for towns (exclude ruins - they can be resettled)
        for (const [key, data] of hexgrid.hexData.entries()) {
            if (data.town && data.town.size !== 'ruin') {
                const [townCol, townRow] = key.split(',').map(Number);
                // Calculate Manhattan distance (hex distance)
                const distance = Math.abs(col - townCol) + Math.abs(row - townRow);
                if (distance <= this.minDistanceFromSettlements) {
                    return true; // Too close to an existing settlement
                }
            }
        }
        return false; // Far enough from all settlements
    }
    
    update(hexgrid) {
        super.update(hexgrid);
        
        if (this.settled) return; // Already settled, do nothing
        
        const currentKey = `${this.current.col},${this.current.row}`;
        const hexData = hexgrid.hexData.get(currentKey);
        const terrain = hexgrid.terrainData.get(currentKey);
        
        // Check if current location is suitable and evaluate its value
        if (!hexData || !hexData.town) {
            // Check if location is too close to existing settlements
            if (this.isTooCloseToSettlement(hexgrid, this.current.col, this.current.row)) {
                // Too close, continue searching
            } else if (terrain && (this.isSuitableTerrain(terrain.type) || this.canSettleInWater(hexgrid, currentKey, terrain))) {
                const hexValue = hexgrid.calculateHexValue(this.current.col, this.current.row);
                
                // Track the best location found
                if (hexValue > this.bestValue) {
                    this.bestValue = hexValue;
                    this.bestLocation = { col: this.current.col, row: this.current.row, key: currentKey };
                }
                
                // If we've made enough moves or found an excellent spot, settle here
                if (this.movesMade >= this.movesRemaining || hexValue > 150) {
                    // Double-check distance before settling
                    if (!this.isTooCloseToSettlement(hexgrid, this.current.col, this.current.row)) {
                        // For water, check if we can actually settle (5% chance if fishing is good)
                        if (this.isWaterTerrain(terrain.type)) {
                            if (this.canSettleInWater(hexgrid, currentKey, terrain)) {
                                this.foundSettlement(hexgrid, currentKey, terrain, hexValue);
                                return;
                            }
                        } else {
                            this.foundSettlement(hexgrid, currentKey, terrain, hexValue);
                            return;
                        }
                    }
                }
            }
        }
        
        // Only find a new goal if we've actually reached our current goal
        // This prevents settlers from constantly changing goals and wandering
        if (this.reached || !this.goal) {
            this.findBestLocation(hexgrid);
        }
    }
    
    moveTo(position, hexgrid) {
        // Settlers create paths across water more easily than other agents
        const key = `${position.col},${position.row}`;
        const terrain = hexgrid.terrainData.get(key);
        const isWater = terrain && (terrain.type === 'Ocean' || terrain.type === 'Deep Ocean');
        
        // Settlers improve traversability more in water (1.0 vs 0.1 for land)
        const baseValue = hexgrid.baseTraversabilityValues.get(key) || 3;
        const currentValue = hexgrid.traversableValues.get(key) || baseValue;
        const increment = isWater ? 1.0 : 0.1; // Much better at creating paths in water
        const newValue = Math.min(hexgrid.maxTraversabilityValue, currentValue + increment);
        hexgrid.traversableValues.set(key, newValue);
        
        // Update position
        this.current = { col: position.col, row: position.row };
        this.movesMade++;
        
        // Update existing roads if present
        const currentTick = hexgrid.eventLogger.currentTick || 0;
        const hexData = hexgrid.hexData.get(key);
        if (hexData && hexData.road && typeof hexData.road === 'object') {
            hexData.road.lastUsed = currentTick;
        }
        
        // Update visuals if simulation is running
        if (hexgrid.simulationRunning) {
            hexgrid.updateTraversableVisuals();
        }
        
        // If we've made enough moves, settle at the best location we've found (if not too close)
        if (this.movesMade >= this.movesRemaining && this.bestLocation) {
            const bestTerrain = hexgrid.terrainData.get(this.bestLocation.key);
            if (bestTerrain && (this.isSuitableTerrain(bestTerrain.type) || this.canSettleInWater(hexgrid, this.bestLocation.key, bestTerrain)) && 
                !this.isTooCloseToSettlement(hexgrid, this.bestLocation.col, this.bestLocation.row)) {
                const hexValue = hexgrid.calculateHexValue(this.bestLocation.col, this.bestLocation.row);
                this.foundSettlement(hexgrid, this.bestLocation.key, bestTerrain, hexValue);
            }
        }
    }
    
    canSettleInWater(hexgrid, key, terrain) {
        // 5% chance to settle in water if fishing is good enough
        if (!terrain || (terrain.type !== 'Ocean' && terrain.type !== 'Deep Ocean')) {
            return false;
        }
        
        // Check if there's a fish resource (good fishing)
        const hexData = hexgrid.hexData.get(key);
        const hasFish = hexData && hexData.resource === 'fish';
        
        if (!hasFish) {
            return false; // No fish, can't settle
        }
        
        // 5% chance to settle in water if fishing is good
        return Math.random() < 0.05;
    }
    
    findBestLocation(hexgrid) {
        // First, check if there are distant land masses reachable via sea routes
        // Settlers should prioritize resettling distant land masses
        const distantLandMassTarget = this.findDistantLandMassTarget(hexgrid);
        
        if (distantLandMassTarget) {
            // Target a distant land mass for resettlement
            this.setGoal(distantLandMassTarget, hexgrid);
            return;
        }
        
        // Otherwise, search for the highest value non-water hex within a reasonable radius
        const searchRadius = this.searchRadius || 8;
        const candidates = [];
        
        for (let col = Math.max(0, this.current.col - searchRadius); 
             col < Math.min(hexgrid.width, this.current.col + searchRadius + 1); 
             col++) {
            for (let row = Math.max(0, this.current.row - searchRadius); 
                 row < Math.min(hexgrid.height, this.current.row + searchRadius + 1); 
                 row++) {
                const key = `${col},${row}`;
                const terrain = hexgrid.terrainData.get(key);
                const hexData = hexgrid.hexData.get(key);
                
                // Skip if has a town, or out of bounds
                if (!terrain) continue;
                if (hexData && hexData.town) continue;
                
                // Skip if too close to an existing settlement
                if (this.isTooCloseToSettlement(hexgrid, col, row)) continue;
                
                // Consider suitable terrain OR water with good fishing (5% chance)
                const isWater = this.isWaterTerrain(terrain.type);
                const canSettle = isWater ? this.canSettleInWater(hexgrid, key, terrain) : this.isSuitableTerrain(terrain.type);
                
                if (canSettle) {
                    const hexValue = hexgrid.calculateHexValue(col, row);
                    const distance = Math.abs(col - this.current.col) + Math.abs(row - this.current.row);
                    
                    // Prefer closer, higher value hexes
                    const score = hexValue - (distance * 2); // Penalize distance
                    candidates.push({ col, row, key, value: hexValue, score });
                }
            }
        }
        
        if (candidates.length > 0) {
            // Sort by score (value - distance penalty)
            candidates.sort((a, b) => b.score - a.score);
            
            // Pick from top candidates with some randomness
            const topCandidates = candidates.slice(0, Math.min(5, candidates.length));
            const selected = topCandidates[Math.floor(Math.random() * topCandidates.length)];
            
            this.setGoal(selected, hexgrid);
        } else {
            // No suitable location found, settle at current location if suitable and not too close
            const currentKey = `${this.current.col},${this.current.row}`;
            const terrain = hexgrid.terrainData.get(currentKey);
            const canSettle = terrain && (this.isSuitableTerrain(terrain.type) || this.canSettleInWater(hexgrid, currentKey, terrain));
            if (canSettle && !this.isTooCloseToSettlement(hexgrid, this.current.col, this.current.row)) {
                const hexValue = hexgrid.calculateHexValue(this.current.col, this.current.row);
                // For water, check if we can actually settle (5% chance if fishing is good)
                if (this.isWaterTerrain(terrain.type)) {
                    if (this.canSettleInWater(hexgrid, currentKey, terrain)) {
                        this.foundSettlement(hexgrid, currentKey, terrain, hexValue);
                    }
                } else {
                    this.foundSettlement(hexgrid, currentKey, terrain, hexValue);
                }
            }
        }
    }
    
    foundSettlement(hexgrid, key, terrain, hexValue) {
        if (this.settled) return;
        
        // Final check: ensure we're not too close to an existing settlement
        const [col, row] = key.split(',').map(Number);
        if (this.isTooCloseToSettlement(hexgrid, col, row)) {
            // Too close, can't settle here - continue searching
            this.bestLocation = null;
            this.bestValue = -Infinity;
            return;
        }
        
        const hexData = hexgrid.hexData.get(key) || {};
        
        // Check if this is a ruin being resettled
        const isResettlement = hexData.town && hexData.town.size === 'ruin';
        const ruinData = hexData.ruin;
        
        // Create new settlement (preserve ruin data if resettling)
        hexgrid.hexData.set(key, hexData);
        hexData.town = {
            name: `Settlement ${this.id}`,
            population: this.population,
            size: 'settlement',
            founded: hexgrid.eventLogger.currentTick,
            tradeRoutes: []
        };
        
        // Initialize settlement wealth
        // If resettling, use preserved ruin wealth, otherwise calculate initial wealth
        let initialWealth;
        if (isResettlement && ruinData && ruinData.wealth > 0) {
            initialWealth = ruinData.wealth;
            hexgrid.logEvent('ruin_resettled', {
                agentId: this.id,
                location: key,
                preservedWealth: ruinData.wealth,
                formerSize: ruinData.formerSize,
                tick: hexgrid.eventLogger.currentTick
            });
        } else {
            initialWealth = hexgrid.calculateInitialWealth(terrain.name, terrain.value || 0);
        }
        hexData.wealth = initialWealth;
        
        // Register with economy system
        if (hexgrid.economySystem) {
            hexgrid.economySystem.registerTown(key, hexData.town);
        }
        if (hexgrid.populationSystem) {
            hexgrid.populationSystem.registerTown(key, hexData.town);
        }
        
        hexgrid.logEvent('settlement_founded', {
            agentId: this.id,
            location: key,
            population: this.population,
            wealth: initialWealth,
            value: hexValue,
            movesMade: this.movesMade
        });
        
        // Log to hex events
        hexgrid.logHexEvent(key, 'settlement_founded', {
            agentId: this.id,
            population: this.population,
            wealth: initialWealth,
            value: hexValue,
            isResettlement: isResettlement
        });
        
        this.settled = true;
        
        // Update hex visuals to show settlement icon
        hexgrid.updateHexVisuals(key);
        
        // Ensure settlement icons are visible
        const hex = hexgrid.hexgrid.querySelector(`[data-coordinate="${hexgrid.getCoordinateFromKey(key)}"]`);
        if (hex && hexgrid.showSettlementIcons) {
            hex.classList.remove('hide-settlement-icons');
        }
        
        // The settler will be removed by the simulation manager on next update
        // (it checks for agent.settled and filters them out)
    }
    
    isSuitableTerrain(terrainType) {
        // Non-water terrain suitable for settlement
        const suitable = ['Plains', 'Hills', 'Coast', 'Mountains'];
        return suitable.includes(terrainType);
    }
    
    isWaterTerrain(terrainType) {
        // Water terrain that settlers should avoid
        const waterTypes = ['Deep Ocean', 'Ocean'];
        return waterTypes.includes(terrainType);
    }
    
    findDistantLandMassTarget(hexgrid) {
        // Find land masses that don't have settlements and are reachable via sea routes
        const simulationManager = hexgrid.simulationManager;
        if (!simulationManager) return null;
        
        // Get current land mass (where settler is)
        const currentKey = `${this.current.col},${this.current.row}`;
        const currentTerrain = hexgrid.terrainData.get(currentKey);
        const waterTypes = ['Ocean', 'Deep Ocean', 'Coast'];
        
        // If settler is on water, they might be following a sea route - allow this
        if (currentTerrain && waterTypes.includes(currentTerrain.type)) {
            return null; // Already on water, continue current path
        }
        
        // Detect all land masses
        const landMasses = simulationManager.detectLandMasses();
        
        // Find land masses without settlements
        const unoccupiedLandMasses = [];
        for (const mass of landMasses) {
            let hasSettlement = false;
            for (const hex of mass) {
                const hexData = hexgrid.hexData.get(hex.key);
                if (hexData && hexData.town && hexData.town.size !== 'ruin') {
                    hasSettlement = true;
                    break;
                }
            }
            
            if (!hasSettlement) {
                // Check if this land mass is different from current one
                const isCurrentMass = mass.some(h => h.key === currentKey);
                if (!isCurrentMass) {
                    unoccupiedLandMasses.push(mass);
                }
            }
        }
        
        // If there are unoccupied distant land masses, target the closest one
        if (unoccupiedLandMasses.length > 0) {
            // Find closest coast hex in unoccupied land masses
            let closestCoast = null;
            let minDistance = Infinity;
            
            for (const mass of unoccupiedLandMasses) {
                const coastHexes = simulationManager.findCoastHexes(mass);
                for (const coast of coastHexes) {
                    const distance = Math.abs(coast.col - this.current.col) + Math.abs(coast.row - this.current.row);
                    if (distance < minDistance && distance > 5) { // Must be at least 5 hexes away
                        minDistance = distance;
                        closestCoast = coast;
                    }
                }
            }
            
            if (closestCoast) {
                // Find a good settlement location on this land mass
                const targetMass = unoccupiedLandMasses.find(m => 
                    m.some(h => h.key === closestCoast.key)
                );
                if (targetMass) {
                    const candidates = [];
                    for (const hex of targetMass) {
                        const terrain = hexgrid.terrainData.get(hex.key);
                        const hexData = hexgrid.hexData.get(hex.key);
                        
                        if (terrain && !hexData?.town && this.isSuitableTerrain(terrain.type)) {
                            const hexValue = hexgrid.calculateHexValue(hex.col, hex.row);
                            candidates.push({ ...hex, value: hexValue });
                        }
                    }
                    
                    if (candidates.length > 0) {
                        // Pick highest value location
                        candidates.sort((a, b) => b.value - a.value);
                        return candidates[0];
                    }
                }
            }
        }
        
        return null;
    }
}

class ExplorerAgent extends Agent {
    constructor(id, startPos, config) {
        super(id, 'explorer', startPos, config);
        this.discovered = new Set();
        const hexgrid = config.hexgrid || (startPos.hexgrid);
        const settings = hexgrid?.agentSettings?.explorer || {};
        this.explorationRadius = config.explorationRadius || settings.explorationRadius || 5;
        this.pathDeviation = config.pathDeviation || settings.pathDeviation || 0.5;
        this.resourceDiscoveryChance = config.resourceDiscoveryChance || settings.resourceDiscoveryChance || 0.05;
        this.lastHexKey = null; // Track last hex to detect when entering a new hex
    }
    
    moveTo(position, hexgrid) {
        super.moveTo(position, hexgrid);
        
        // Check for resource discovery when entering a new hex (1% chance)
        const currentKey = `${position.col},${position.row}`;
        
        // Only check if this is a new hex (not the same as last)
        if (currentKey !== this.lastHexKey) {
            this.lastHexKey = currentKey;
            
            const hexData = hexgrid.hexData.get(currentKey);
            const terrain = hexgrid.terrainData.get(currentKey);
            
            // 1% chance to discover a resource when entering a hex
            // Only if hex doesn't already have a resource
            if (terrain && (!hexData || !hexData.resource)) {
                if (Math.random() < 0.01) {
                    const discoveredResource = this.discoverResource(hexgrid, currentKey, terrain);
                    if (discoveredResource) {
                        // Place the resource
                        if (!hexData) {
                            hexgrid.hexData.set(currentKey, {
                                resource: discoveredResource.resource,
                                resourceValue: discoveredResource.resourceValue,
                                resourceQuantity: hexgrid.resourceConfig[discoveredResource.resource]?.quantity || 1000
                            });
                        } else {
                            hexData.resource = discoveredResource.resource;
                            hexData.resourceValue = discoveredResource.resourceValue;
                            hexData.resourceQuantity = hexgrid.resourceConfig[discoveredResource.resource]?.quantity || 1000;
                        }
                        
                        hexgrid.updateHexVisuals(currentKey);
                        
                        hexgrid.logEvent('resource_discovered', {
                            agentId: this.id,
                            agentType: this.type,
                            location: currentKey,
                            resource: discoveredResource.resource,
                            resourceValue: discoveredResource.resourceValue,
                            tick: hexgrid.eventLogger.currentTick
                        });
                        
                        // Log to hex events
                        hexgrid.logHexEvent(currentKey, 'resource_discovered', {
                            discoveredBy: this.id,
                            resource: discoveredResource.resource,
                            resourceValue: discoveredResource.resourceValue
                        });
                    }
                }
            }
        }
    }
    
    update(hexgrid) {
        super.update(hexgrid);
        
        // Mark current area as discovered
        const currentKey = `${this.current.col},${this.current.row}`;
        this.discovered.add(currentKey);
        
        // Lair discovery disabled for now - will be enabled later in development
        // Chance to discover a lair when entering a hex (3% chance each time)
        // const currentHexData = hexgrid.hexData.get(currentKey);
        // const terrain = hexgrid.terrainData.get(currentKey);
        // 
        // // Can discover lairs in any terrain type, but only if one doesn't already exist
        // if (terrain && (!currentHexData || !currentHexData.lair)) {
        //     if (Math.random() < 0.03) {
        //         // Discover a lair
        //         if (!currentHexData) {
        //             hexgrid.hexData.set(currentKey, { lair: true });
        //         } else {
        //             currentHexData.lair = true;
        //         }
        //         
        //         hexgrid.logEvent('lair_discovered', {
        //             agentId: this.id,
        //             agentType: this.type,
        //             location: currentKey,
        //             coordinates: { col: this.current.col, row: this.current.row },
        //             terrainType: terrain.type,
        //             tick: hexgrid.eventLogger.currentTick
        //         });
        //         
        //         // Update visual
        //         hexgrid.updateHexVisuals(currentKey);
        //     }
        // }
        
        // Discover neighboring hexes and potentially discover resources
        const neighbors = hexgrid.getNeighbors(this.current.col, this.current.row);
        neighbors.forEach(neighbor => {
            const key = `${neighbor.col},${neighbor.row}`;
            if (!this.discovered.has(key)) {
                this.discovered.add(key);
                const terrain = hexgrid.terrainData.get(key);
                const hexData = hexgrid.hexData.get(key);
                
                // Chance to discover a resource
                if (!hexData || !hexData.resource) {
                    if (Math.random() < this.resourceDiscoveryChance) {
                        const discoveredResource = this.discoverResource(hexgrid, key, terrain);
                        if (discoveredResource) {
                            hexgrid.logEvent('resource_discovered', {
                                agentId: this.id,
                                agentType: this.type,
                                location: key,
                                resource: discoveredResource.resource,
                                resourceValue: discoveredResource.resourceValue,
                                tick: hexgrid.eventLogger.currentTick
                            });
                        }
                    }
                }
                
                hexgrid.logEvent('terrain_discovered', {
                    agentId: this.id,
                    agentType: this.type,
                    location: key,
                    coordinates: { col: neighbor.col, row: neighbor.row },
                    terrainType: terrain?.type || 'Unknown',
                    wealth: hexData?.wealth || 0,
                    hasFeatures: {
                        town: !!hexData?.town,
                        forest: !!hexData?.forest,
                        swamp: !!hexData?.swamp,
                        lair: !!hexData?.lair,
                        resource: !!hexData?.resource
                    },
                    tick: hexgrid.eventLogger.currentTick
                });
            }
        });
        
        // Find unexplored area
        if (!this.goal || this.reached) {
            this.findUnexploredArea(hexgrid);
        }
    }
    
    findUnexploredArea(hexgrid) {
        // Simple: move to random direction
        const neighbors = hexgrid.getNeighbors(this.current.col, this.current.row);
        const unexplored = neighbors.filter(n => {
            const key = `${n.col},${n.row}`;
            return !this.discovered.has(key) && 
                   n.col >= 0 && n.col < hexgrid.width &&
                   n.row >= 0 && n.row < hexgrid.height;
        });
        
        if (unexplored.length > 0) {
            const target = unexplored[Math.floor(Math.random() * unexplored.length)];
            this.setGoal(target, hexgrid);
        }
    }
    
    discoverResource(hexgrid, key, terrain) {
        // Explorers can discover resources based on terrain type
        if (!terrain) return null;
        
        let resource = null;
        let resourceValue = 0;
        
        // Determine resource based on terrain
        if (terrain.type === 'Ocean' || terrain.type === 'Deep Ocean') {
            // Discover fish
            resource = 'fish';
            resourceValue = hexgrid.resourceConfig.fish.value;
        } else if (terrain.type === 'Mountains') {
            // Discover gold
            resource = 'gold';
            resourceValue = hexgrid.resourceConfig.gold.value;
        } else if (terrain.type === 'Hills') {
            // Discover timber or coal (random)
            resource = Math.random() < 0.6 ? 'timber' : 'coal';
            resourceValue = resource === 'timber' 
                ? hexgrid.resourceConfig.timber.value 
                : hexgrid.resourceConfig.coal.value;
        } else if (terrain.type === 'Plains' || terrain.type === 'Coast') {
            // Small chance for timber in plains/coast
            if (Math.random() < 0.3) {
                resource = 'timber';
                resourceValue = hexgrid.resourceConfig.timber.value;
            }
        }
        
        if (resource) {
            const hexData = hexgrid.hexData.get(key);
            // Resources have a finite quantity that depletes over time
            const initialQuantity = {
                'fish': 1000,    // Fish replenishes but can be overfished
                'timber': 500,   // Trees can be cut down
                'coal': 300,     // Coal mines can be exhausted
                'gold': 200      // Gold mines can be depleted
            };
            const quantity = initialQuantity[resource] || 500;
            
            if (!hexData) {
                hexgrid.hexData.set(key, { resource, resourceValue, resourceQuantity: quantity });
            } else {
                hexData.resource = resource;
                hexData.resourceValue = resourceValue;
                // Only set quantity if it doesn't exist (preserve existing depleted resources)
                if (hexData.resourceQuantity === undefined) {
                    hexData.resourceQuantity = quantity;
                }
            }
            
            // If fish, apply wealth impact
            if (resource === 'fish') {
                hexgrid.applyFishWealthImpact(key, resourceValue);
            }
            
            // Update visual
            const [col, row] = key.split(',').map(Number);
            const coordinate = (col + 1).toString().padStart(2, '0') + (row + 1).toString().padStart(2, '0');
            const hex = hexgrid.hexgrid.querySelector(`[data-coordinate="${coordinate}"]`);
            if (hex) {
                hex.classList.remove('has-resource-fish', 'has-resource-gold', 'has-resource-timber', 'has-resource-coal');
                hex.classList.add(`has-resource-${resource}`);
            }
            
            // Update hex values after resource discovery
            hexgrid.updateAllHexValues();
            
            // Impact economy - add resource to nearby towns
            const neighbors = hexgrid.getNeighbors(col, row);
            neighbors.forEach(neighbor => {
                const neighborKey = `${neighbor.col},${neighbor.row}`;
                const neighborData = hexgrid.hexData.get(neighborKey);
                if (neighborData && neighborData.town && hexgrid.economySystem) {
                    // Add resource to town's economy
                    const townData = hexgrid.economySystem.towns.get(neighborKey);
                    if (townData) {
                        // Increase town wealth based on discovered resource
                        const wealthBonus = Math.floor(resourceValue * 0.2);
                        townData.wealth = (townData.wealth || 0) + wealthBonus;
                        
                        // Add resource to town's available resources
                        if (!townData.resources) {
                            townData.resources = {};
                        }
                        townData.resources[resource] = (townData.resources[resource] || 0) + 1;
                    }
                }
            });
            
            return { resource, resourceValue };
        }
        
        return null;
    }
}

class GathererAgent extends Agent {
    constructor(id, startPos, config) {
        super(id, 'gatherer', startPos, config);
        this.homeSettlement = startPos;
        this.gatheredResources = {}; // {resourceType: count}
        const hexgrid = config.hexgrid || (startPos.hexgrid);
        const settings = hexgrid?.agentSettings?.gatherer || {};
        this.maxCarryCapacity = config.maxCarryCapacity || settings.maxCarryCapacity || 3;
        this.currentLoad = 0;
        this.pathDeviation = config.pathDeviation || settings.pathDeviation || 0.15;
        this.traversabilityIncrement = config.traversabilityIncrement || settings.traversabilityIncrement || 0.1;
        this.state = 'seeking'; // 'seeking', 'gathering', 'returning'
        this.targetResource = null; // {col, row, key, resource}
    }
    
    moveTo(position, hexgrid) {
        // Gatherers have minimal impact on traversability - they don't create roads
        this.current = { col: position.col, row: position.row };
        
        const key = `${position.col},${position.row}`;
        const baseValue = hexgrid.baseTraversabilityValues.get(key) || 3;
        const currentValue = hexgrid.traversableValues.get(key) || baseValue;
        
        // Gatherers have minimal impact - they don't create roads
        const increment = this.traversabilityIncrement || 0.1;
        const newValue = Math.min(hexgrid.maxTraversabilityValue, currentValue + increment);
        hexgrid.traversableValues.set(key, newValue);
        
        // Gatherers don't create roads - only update existing roads
        const currentTick = hexgrid.eventLogger.currentTick || 0;
        const hexData = hexgrid.hexData.get(key);
        if (hexData && hexData.road && typeof hexData.road === 'object') {
            // Update lastUsed for existing road
            hexData.road.lastUsed = currentTick;
        }
        // No road creation for gatherers
        
        // Update visuals if simulation is running
        if (hexgrid.simulationRunning) {
            hexgrid.updateTraversableVisuals();
        }
    }
    
    update(hexgrid) {
        super.update(hexgrid);
        
        const currentKey = `${this.current.col},${this.current.row}`;
        const homeKey = `${this.homeSettlement.col},${this.homeSettlement.row}`;
        
        // Check if at home and have resources to deliver
        if (currentKey === homeKey && this.currentLoad > 0) {
            this.deliverResources(hexgrid);
            this.state = 'seeking';
            this.targetResource = null;
        }
        
        // Check if at target resource
        if (this.targetResource && currentKey === this.targetResource.key) {
            this.gatherResource(hexgrid, this.targetResource.key, this.targetResource.resource);
            this.state = 'returning';
            this.targetResource = null;
        }
        
        // State machine
        // Only change goals when we've actually reached our current goal
        if (this.reached || !this.goal) {
            if (this.state === 'seeking' && this.currentLoad < this.maxCarryCapacity) {
                this.findNearestResource(hexgrid);
            } else if (this.state === 'returning' || this.currentLoad >= this.maxCarryCapacity) {
                this.returnHome(hexgrid);
            } else if (this.state === 'gathering') {
                // Already at resource, will gather next update
            }
        }
    }
    
    findNearestResource(hexgrid) {
        const resources = [];
        const maxDistance = 15; // Max search radius
        
        // Find all resources within range
        for (let col = 0; col < hexgrid.width; col++) {
            for (let row = 0; row < hexgrid.height; row++) {
                const key = `${col},${row}`;
                const hexData = hexgrid.hexData.get(key);
                
                // Skip ruins - gatherers don't gather from ruins
                if (hexData && hexData.town && hexData.town.size === 'ruin') {
                    continue;
                }
                
                if (hexData && hexData.resource) {
                    const distance = Math.abs(col - this.current.col) + Math.abs(row - this.current.row);
                    if (distance <= maxDistance) {
                        resources.push({
                            col,
                            row,
                            key,
                            resource: hexData.resource,
                            distance
                        });
                    }
                }
            }
        }
        
        if (resources.length === 0) {
            // No resources found, wander or return home
            this.returnHome(hexgrid);
            return;
        }
        
        // Sort by distance and pick closest
        resources.sort((a, b) => a.distance - b.distance);
        this.targetResource = resources[0];
        this.state = 'gathering';
        this.setGoal(this.targetResource, hexgrid);
    }
    
    gatherResource(hexgrid, resourceKey, resourceType) {
        // Don't gather from ruins
        const hexData = hexgrid.hexData.get(resourceKey);
        if (hexData && hexData.town && hexData.town.size === 'ruin') {
            // This is a ruin - skip gathering and find new resource
            this.targetResource = null;
            this.findNearestResource(hexgrid);
            return;
        }
        
        // Check if resource is depleted
        const quantity = hexData?.resourceQuantity || 0;
        if (quantity <= 0) {
            // Resource is depleted, remove it
            if (hexData) {
                delete hexData.resource;
                delete hexData.resourceValue;
                delete hexData.resourceQuantity;
            }
            
            // Update visual
            const [col, row] = resourceKey.split(',').map(Number);
            const coordinate = (col + 1).toString().padStart(2, '0') + (row + 1).toString().padStart(2, '0');
            const hex = hexgrid.hexgrid.querySelector(`[data-coordinate="${coordinate}"]`);
            if (hex) {
                hex.classList.remove('has-resource-fish', 'has-resource-gold', 'has-resource-timber', 'has-resource-coal');
            }
            
            // Find new resource
            this.targetResource = null;
            this.findNearestResource(hexgrid);
            return;
        }
        
        // Decrease resource quantity
        const gatherAmount = 1; // Gather 1 unit per visit
        if (hexData) {
            hexData.resourceQuantity = Math.max(0, quantity - gatherAmount);
        }
        
        // Increment gathered resource count
        if (!this.gatheredResources[resourceType]) {
            this.gatheredResources[resourceType] = 0;
        }
        this.gatheredResources[resourceType] += gatherAmount;
        this.currentLoad += gatherAmount;
        
        hexgrid.logEvent('resource_gathered', {
            agentId: this.id,
            agentType: this.type,
            location: resourceKey,
            resource: resourceType,
            quantityRemaining: hexData?.resourceQuantity || 0,
            currentLoad: this.currentLoad,
            tick: hexgrid.eventLogger.currentTick
        });
        
        // If resource is now depleted, remove it
        if (hexData && hexData.resourceQuantity <= 0) {
            delete hexData.resource;
            delete hexData.resourceValue;
            delete hexData.resourceQuantity;
            
            // Update visual
            const [col, row] = resourceKey.split(',').map(Number);
            const coordinate = (col + 1).toString().padStart(2, '0') + (row + 1).toString().padStart(2, '0');
            const hex = hexgrid.hexgrid.querySelector(`[data-coordinate="${coordinate}"]`);
            if (hex) {
                hex.classList.remove('has-resource-fish', 'has-resource-gold', 'has-resource-timber', 'has-resource-coal');
            }
        }
    }
    
    returnHome(hexgrid) {
        this.state = 'returning';
        this.setGoal(this.homeSettlement, hexgrid);
    }
    
    deliverResources(hexgrid) {
        const homeKey = `${this.homeSettlement.col},${this.homeSettlement.row}`;
        
        // Track resource routes (paths taken to gather resources)
        // The traversable values already track this, but we can mark high-traffic paths as routes
        Object.keys(this.gatheredResources).forEach(resourceType => {
            // Find the resource that was gathered
            for (let col = 0; col < hexgrid.width; col++) {
                for (let row = 0; row < hexgrid.height; row++) {
                    const key = `${col},${row}`;
                    const hexData = hexgrid.hexData.get(key);
                    if (hexData && hexData.resource === resourceType) {
                        // Mark high traversable paths as resource routes
                        const traversableValue = hexgrid.traversableValues.get(key) || 0;
                        if (traversableValue > 5) {
                            // This path is well-traveled, mark as resource route
                            if (!hexgrid.resourceRoutes.has(key)) {
                                hexgrid.resourceRoutes.set(key, []);
                            }
                        }
                    }
                }
            }
        });
        
        // Add resources to settlement's gathered resources
        const economySystem = hexgrid.economySystem;
        if (economySystem) {
            if (!economySystem.gatheredResources) {
                economySystem.gatheredResources = new Map();
            }
            
            const townGathered = economySystem.gatheredResources.get(homeKey) || {};
            Object.keys(this.gatheredResources).forEach(resourceType => {
                if (!townGathered[resourceType]) {
                    townGathered[resourceType] = 0;
                }
                townGathered[resourceType] += this.gatheredResources[resourceType];
            });
            
            economySystem.gatheredResources.set(homeKey, townGathered);
        }
        
        hexgrid.logEvent('resources_delivered', {
            agentId: this.id,
            agentType: this.type,
            location: homeKey,
            resources: { ...this.gatheredResources },
            tick: hexgrid.eventLogger.currentTick
        });
        
        // Clear gathered resources
        this.gatheredResources = {};
        this.currentLoad = 0;
    }
}

class MerchantAgent extends Agent {
    constructor(id, startPos, config) {
        super(id, 'merchant', startPos, config);
        this.tradeRoutes = [];
        const hexgrid = config.hexgrid || (startPos.hexgrid);
        const settings = hexgrid?.agentSettings?.merchant || {};
        this.wealth = config.wealth || settings.initialWealth || 500;
        this.pathDeviation = config.pathDeviation || settings.pathDeviation || 0.1;
    }
    
    update(hexgrid) {
        super.update(hexgrid);
        
        // Ensure merchant always has a goal (a town to visit)
        // Merchants should never wander aimlessly - they must have a destination
        if (!this.goal || this.reached) {
            // Find a new trading destination immediately
            this.findTradingDestination(hexgrid);
        }
        
        if (this.reached && this.goal) {
            const goalKey = `${this.goal.col},${this.goal.row}`;
            const currentKey = `${this.current.col},${this.current.row}`;
            
            // Check if either town is a ruin - don't establish trade routes to/from ruins
            const fromData = hexgrid.hexData.get(currentKey);
            const toData = hexgrid.hexData.get(goalKey);
            const fromIsRuin = fromData?.town?.size === 'ruin';
            const toIsRuin = toData?.town?.size === 'ruin';
            
            if (fromIsRuin || toIsRuin) {
                // Don't establish trade routes involving ruins
                this.findTradingDestination(hexgrid);
                return;
            }
            
            // Establish trade route and increase wealth of both towns
            const routeKey = `${currentKey}-${goalKey}`;
            if (!this.tradeRoutes.includes(routeKey)) {
                this.tradeRoutes.push(routeKey);
                
                // Increase wealth of both towns when trade route is established
                hexgrid.increaseWealthForPath(currentKey, goalKey);
                
                const fromData = hexgrid.hexData.get(currentKey);
                const toData = hexgrid.hexData.get(goalKey);
                hexgrid.logEvent('trade_route_established', {
                    agentId: this.id,
                    agentType: this.type,
                    from: currentKey,
                    to: goalKey,
                    fromCoordinates: { col: this.current.col, row: this.current.row },
                    toCoordinates: { col: this.goal.col, row: this.goal.row },
                    fromWealth: fromData?.wealth || 0,
                    toWealth: toData?.wealth || 0,
                    routeCount: this.tradeRoutes.length,
                    tick: hexgrid.eventLogger.currentTick
                });
            }
            
            // Find next trading destination (prefer wealthy towns)
            this.findTradingDestination(hexgrid);
        }
    }
    
    findTradingDestination(hexgrid) {
        const towns = [];
        hexgrid.hexData.forEach((data, key) => {
            // Don't visit ruins
            if (data.town && data.town.size !== 'ruin') {
                const [col, row] = key.split(',').map(Number);
                // Get wealth from economy system (source of truth)
                const economyData = hexgrid.economySystem?.towns.get(key);
                const wealth = economyData?.wealth || data.wealth || 0;
                const townSize = data.town.size || 'settlement';
                const sizeWeight = this.getTownSizeWeight(townSize);
                // Combine wealth and size for attractiveness
                const attractiveness = (wealth || 0) * sizeWeight;
                towns.push({ col, row, key, attractiveness });
            }
        });
        
        if (towns.length > 0) {
            // Weight selection by attractiveness (wealth * size)
            const totalAttractiveness = towns.reduce((sum, t) => sum + t.attractiveness + 50, 0);
            let random = Math.random() * totalAttractiveness;
            let destination = towns[0];
            
            for (const town of towns) {
                random -= town.attractiveness + 50;
                if (random <= 0) {
                    destination = town;
                    break;
                }
            }
            
            this.setGoal(destination, hexgrid);
        } else {
            // No towns available - stay at current location (don't set goal to avoid wandering)
            // This should rarely happen, but prevents merchants from wandering aimlessly
        }
    }
    
    getTownSizeWeight(size) {
        // Larger towns are more desirable
        const weights = {
            'settlement': 1,
            'hamlet': 2,
            'town': 4,
            'city': 8,
            'keep': 16
        };
        return weights[size] || 1;
    }
}

class TaxCollectorAgent extends Agent {
    constructor(id, startPos, config) {
        super(id, 'taxcollector', startPos, config);
        this.homeKeep = config.homeKeep;
        const hexgrid = config.hexgrid || (startPos.hexgrid);
        const settings = hexgrid?.agentSettings?.taxcollector || {};
        this.pathDeviation = config.pathDeviation || settings.pathDeviation || 0.2;
        this.visitedTowns = new Set();
        this.taxRate = config.taxRate || settings.taxRate || 0.1;
    }
    
    update(hexgrid) {
        super.update(hexgrid);
        
        if (this.reached && this.goal) {
            const goalKey = `${this.goal.col},${this.goal.row}`;
            const goalData = hexgrid.hexData.get(goalKey);
            
            // Collect taxes from town
            if (goalData && goalData.town && !this.visitedTowns.has(goalKey)) {
                this.visitedTowns.add(goalKey);
                
                const economyData = hexgrid.economySystem.towns.get(goalKey);
                if (economyData) {
                    const oldWealth = economyData.wealth;
                    const taxAmount = Math.floor(economyData.wealth * this.taxRate);
                    economyData.wealth = Math.max(0, economyData.wealth - taxAmount);
                    
                    // Add tax to home keep
                    const keepData = hexgrid.economySystem.towns.get(this.homeKeep.key);
                    if (keepData) {
                        keepData.wealth = (keepData.wealth || 0) + taxAmount;
                    }
                    
                    // Also update hexData wealth
                    goalData.wealth = Math.max(0, (goalData.wealth || 0) - taxAmount);
                    const keepHexData = hexgrid.hexData.get(this.homeKeep.key);
                    if (keepHexData && keepHexData.town) {
                        keepHexData.wealth = (keepHexData.wealth || 0) + taxAmount;
                    }
                    
                    hexgrid.logEvent('tax_collected', {
                        agentId: this.id,
                        from: goalKey,
                        to: this.homeKeep.key,
                        amount: taxAmount,
                        remainingWealth: economyData.wealth
                    });
                    
                    // Log wealth decrease to hex events
                    if (taxAmount > 0 && oldWealth > economyData.wealth) {
                        hexgrid.logHexEvent(goalKey, 'wealth_decrease', {
                            reason: 'tax_collection',
                            oldWealth: oldWealth,
                            newWealth: economyData.wealth,
                            decrease: taxAmount,
                            taxRate: (this.taxRate * 100).toFixed(1) + '%',
                            collectedBy: this.id,
                            sentTo: this.homeKeep.key
                        });
                    }
                }
            }
            
            // Find next town to visit or return home
            this.findNextDestination(hexgrid);
        }
    }
    
    findNextDestination(hexgrid) {
        // Find nearby towns that haven't been visited
        const [keepCol, keepRow] = this.homeKeep.key.split(',').map(Number);
        const unvisitedTowns = [];
        
        hexgrid.hexData.forEach((data, key) => {
            if (data.town && key !== this.homeKeep.key && !this.visitedTowns.has(key)) {
                const [col, row] = key.split(',').map(Number);
                const distance = Math.abs(col - keepCol) + Math.abs(row - keepRow);
                if (distance <= 5) {
                    unvisitedTowns.push({ col, row, key });
                }
            }
        });
        
        if (unvisitedTowns.length > 0) {
            // Visit unvisited town
            const destination = unvisitedTowns[Math.floor(Math.random() * unvisitedTowns.length)];
            this.setGoal(destination, hexgrid);
        } else {
            // Return home if all towns visited
            this.setGoal(this.homeKeep, hexgrid);
        }
    }
}

class MonsterAgent extends Agent {
    constructor(id, startPos, config) {
        super(id, 'monster', startPos, config);
        this.homeLair = config.homeLair;
        const hexgrid = config.hexgrid || (startPos.hexgrid);
        const settings = hexgrid?.agentSettings?.monster || {};
        this.pathDeviation = config.pathDeviation || settings.pathDeviation || 0.1;
        this.destroyed = false; // Flag to mark monster for removal
        this.movesMade = 0; // Track moves to determine when to settle
        this.maxMovesBeforeSettle = config.maxMovesBeforeSettle || settings.maxMovesBeforeSettle || 20;
        this.settled = false; // Flag to mark if monster has settled a new lair
    }
    
    update(hexgrid) {
        super.update(hexgrid);
        
        // Check if monster should be destroyed
        if (this.destroyed) {
            return;
        }
        
        // Check if monster is in same hex as another agent - kill that agent
        const currentKey = `${this.current.col},${this.current.row}`;
        const simulationManager = hexgrid.simulationManager;
        if (simulationManager) {
            simulationManager.agents.forEach(agent => {
                if (agent.id !== this.id && !agent.destroyed) {
                    const agentKey = `${agent.current.col},${agent.current.row}`;
                    if (agentKey === currentKey) {
                        // Monster kills this agent
                        agent.destroyed = true;
                        
                        // Increase danger of the monster's home lair
                        if (this.homeLair && this.homeLair.key) {
                            this.increaseLairDanger(hexgrid, this.homeLair.key, 1);
                        }
                        
                        hexgrid.logEvent('agent_killed_by_monster', {
                            monsterId: this.id,
                            agentId: agent.id,
                            agentType: agent.type,
                            location: currentKey,
                            tick: hexgrid.eventLogger.currentTick
                        });
                    }
                }
            });
        }
        
        if (this.reached && this.goal) {
            const goalKey = `${this.goal.col},${this.goal.row}`;
            const goalData = hexgrid.hexData.get(goalKey);
            
            // Attack city if it exists and isn't already a ruin
            if (goalData && goalData.town && goalData.town.size !== 'ruin') {
                this.attackTown(hexgrid, goalKey, goalData);
                // After attacking, monster is destroyed (no lair creation)
                this.destroyed = true;
            } else {
                // Reached goal but no city - find new target or settle
                this.findNextTarget(hexgrid);
            }
        }
        
        // If no goal and haven't settled, try to find a target
        if (!this.goal && !this.settled && !this.destroyed) {
            // If we've made enough moves, destroy monster instead of creating lair
            if (this.movesMade >= this.maxMovesBeforeSettle) {
                this.destroyed = true;
            } else {
                // Try to find a new target
                this.findNextTarget(hexgrid);
                // If no target found, destroy monster instead of creating lair
                if (!this.goal) {
                    this.destroyed = true;
                }
            }
        }
    }
    
    attackTown(hexgrid, townKey, townData) {
        const populationSystem = hexgrid.populationSystem;
        const economySystem = hexgrid.economySystem;
        const townPopData = populationSystem?.towns.get(townKey);
        const townEconData = economySystem?.towns.get(townKey);
        
        if (!townPopData && !townEconData) return;
        
        // Randomly choose to attack either population OR wealth (0-50% reduction)
        const attackType = Math.random() < 0.5 ? 'population' : 'wealth';
        const damagePercent = Math.random() * 0.5; // 0 to 50%
        
        let totalDamage = 0; // Track total damage for lair danger increase
        
        if (attackType === 'population' && townPopData) {
            const oldPopulation = townPopData.population || 0;
            const damage = Math.floor(oldPopulation * damagePercent);
            townPopData.population = Math.max(0, oldPopulation - damage);
            totalDamage = damage; // Use population damage
            
            // Update hexData population
            if (townData && townData.town) {
                townData.town.population = townPopData.population;
            }
            
            hexgrid.logEvent('monster_attack', {
                agentId: this.id,
                agentType: this.type,
                location: townKey,
                attackType: 'population',
                damagePercent: (damagePercent * 100).toFixed(1) + '%',
                damage: damage,
                oldPopulation: oldPopulation,
                newPopulation: townPopData.population,
                tick: hexgrid.eventLogger.currentTick
            });
            
            // Log to hex events
            hexgrid.logHexEvent(townKey, 'monster_attack', {
                attackType: 'population',
                damagePercent: (damagePercent * 100).toFixed(1) + '%',
                damage: damage,
                oldPopulation: oldPopulation,
                newPopulation: townPopData.population
            });
            
            // Also log as population_decrease for consistency
            hexgrid.logHexEvent(townKey, 'population_decrease', {
                reason: 'monster_attack',
                oldPopulation: oldPopulation,
                newPopulation: townPopData.population,
                decrease: damage,
                damagePercent: (damagePercent * 100).toFixed(1) + '%',
                attacker: this.id
            });
            
            // Check if town becomes a ruin (population reaches 0)
            if (townPopData.population <= 0) {
                populationSystem.convertToRuin(townKey, townPopData);
            } else {
                hexgrid.updateHexVisuals(townKey);
            }
        } else if (attackType === 'wealth' && townEconData) {
            const oldWealth = townEconData.wealth || 0;
            const damage = Math.floor(oldWealth * damagePercent);
            townEconData.wealth = Math.max(0, oldWealth - damage);
            totalDamage = damage; // Use wealth damage
            
            // Also update hexData wealth
            if (townData) {
                townData.wealth = townEconData.wealth;
            }
            
            hexgrid.logEvent('monster_attack', {
                agentId: this.id,
                agentType: this.type,
                location: townKey,
                attackType: 'wealth',
                damagePercent: (damagePercent * 100).toFixed(1) + '%',
                damage: damage,
                oldWealth: oldWealth,
                newWealth: townEconData.wealth,
                tick: hexgrid.eventLogger.currentTick
            });
            
            // Log to hex events
            hexgrid.logHexEvent(townKey, 'monster_attack', {
                attackType: 'wealth',
                damagePercent: (damagePercent * 100).toFixed(1) + '%',
                damage: damage,
                oldWealth: oldWealth,
                newWealth: townEconData.wealth
            });
            
            // Also log as wealth_decrease for consistency
            hexgrid.logHexEvent(townKey, 'wealth_decrease', {
                reason: 'monster_attack',
                oldWealth: oldWealth,
                newWealth: townEconData.wealth,
                decrease: damage,
                damagePercent: (damagePercent * 100).toFixed(1) + '%',
                attacker: this.id
            });
            
            // Log to hex events
            hexgrid.logHexEvent(townKey, 'monster_attack', {
                attackType: 'wealth',
                damagePercent: (damagePercent * 100).toFixed(1) + '%',
                damage: damage,
                oldWealth: oldWealth,
                newWealth: townEconData.wealth
            });
            
            hexgrid.updateHexVisuals(townKey);
        }
        
        // Increase danger of the monster's home lair by the damage amount
        if (totalDamage > 0 && this.homeLair && this.homeLair.key) {
            this.increaseLairDanger(hexgrid, this.homeLair.key, totalDamage);
        }
    }
    
    increaseLairDanger(hexgrid, lairKey, amount) {
        const hexData = hexgrid.hexData.get(lairKey);
        if (!hexData || !hexData.lair) return;
        
        // Skip if abandoned lair
        const lairData = typeof hexData.lair === 'object' ? hexData.lair : {};
        if (lairData.status === 'abandoned') return;
        
        // Initialize danger if it doesn't exist (default to 1)
        if (hexData.lair === true) {
            hexData.lair = { danger: 1, status: 'active' };
        } else if (typeof hexData.lair === 'object') {
            if (hexData.lair.danger === undefined) {
                hexData.lair.danger = 1;
            }
            if (hexData.lair.status === undefined) {
                hexData.lair.status = 'active';
            }
        }
        
        // Increase danger (slowly - only a fraction of the damage)
        if (typeof hexData.lair === 'object' && hexData.lair.status === 'active') {
            // Danger increases slowly: 10% of damage amount
            const oldDanger = hexData.lair.danger || 1;
            const dangerIncrease = Math.max(0.1, amount * 0.1);
            hexData.lair.danger = oldDanger + dangerIncrease;
            
            // Log danger increase to hex events
            hexgrid.logHexEvent(lairKey, 'lair_danger_increased', {
                oldDanger: oldDanger,
                newDanger: hexData.lair.danger,
                increase: dangerIncrease,
                damageAmount: amount,
                reason: 'monster_attack_success'
            });
            
            // Check for lair destruction based on danger
            // Higher danger = higher chance of destruction
            // Formula: 0.1% base + 0.05% per danger point
            const destructionChance = 0.001 + (hexData.lair.danger * 0.0005);
            if (Math.random() < destructionChance) {
                this.abandonLair(hexgrid, lairKey, hexData);
                return;
            }
            
            // Update the danger ticker visual
            hexgrid.updateHexVisuals(lairKey);
            
            hexgrid.logEvent('lair_danger_increased', {
                lair: lairKey,
                amount: amount,
                dangerIncrease: dangerIncrease,
                newDanger: hexData.lair.danger,
                tick: hexgrid.eventLogger.currentTick
            });
        }
    }
    
    abandonLair(hexgrid, lairKey, hexData) {
        // Convert active lair to abandoned lair
        if (hexData.lair && typeof hexData.lair === 'object') {
            hexData.lair = {
                danger: 0,
                status: 'abandoned',
                abandonedAt: hexgrid.eventLogger.currentTick
            };
            
            // Remove traversability penalties for this hex and adjacent hexes
            hexgrid.updateHexVisuals(lairKey);
            const [col, row] = lairKey.split(',').map(Number);
            const neighbors = hexgrid.getNeighbors(col, row);
            neighbors.forEach(neighbor => {
                const neighborKey = `${neighbor.col},${neighbor.row}`;
                if (neighbor.col >= 0 && neighbor.col < hexgrid.width &&
                    neighbor.row >= 0 && neighbor.row < hexgrid.height) {
                    hexgrid.updateHexVisuals(neighborKey);
                }
            });
            
            hexgrid.logEvent('lair_abandoned', {
                lair: lairKey,
                tick: hexgrid.eventLogger.currentTick
            });
        }
    }
    
    findNextTarget(hexgrid) {
        // Monsters target cities specifically (not just any town)
        const cities = [];
        hexgrid.hexData.forEach((data, key) => {
            if (data.town && data.town.size !== 'ruin') {
                const size = data.town.size || 'settlement';
                // Only target cities and keeps
                if (size === 'city' || size === 'keep') {
                    const [col, row] = key.split(',').map(Number);
                    const distance = Math.abs(col - this.current.col) + Math.abs(row - this.current.row);
                    cities.push({ col, row, key, distance });
                }
            }
        });
        
        if (cities.length > 0) {
            // Find nearest city
            cities.sort((a, b) => a.distance - b.distance);
            const target = cities[0];
            this.setGoal(target, hexgrid);
        } else {
            // No cities left - destroy monster instead of creating lair
            if (!this.settled) {
                this.destroyed = true;
            }
        }
    }
    
    createNewLair(hexgrid, key) {
        if (this.settled) return; // Already settled
        
        const hexData = hexgrid.hexData.get(key);
        if (!hexData) {
            hexgrid.hexData.set(key, { lair: true });
        } else {
            // Don't create lair if there's already a town or lair here
            if (hexData.town || hexData.lair) {
                // Try to find a nearby empty hex
                const neighbors = hexgrid.getNeighbors(this.current.col, this.current.row);
                for (const neighbor of neighbors) {
                    const neighborKey = `${neighbor.col},${neighbor.row}`;
                    const neighborData = hexgrid.hexData.get(neighborKey);
                    if (!neighborData || (!neighborData.town && !neighborData.lair)) {
                        // Found empty hex nearby
                        if (!neighborData) {
                            hexgrid.hexData.set(neighborKey, { lair: true });
                        } else {
                            neighborData.lair = true;
                        }
                        hexgrid.updateHexVisuals(neighborKey);
                        hexgrid.logEvent('lair_founded', {
                            agentId: this.id,
                            agentType: this.type,
                            location: neighborKey,
                            tick: hexgrid.eventLogger.currentTick
                        });
                        
                        // Log to hex events
                        hexgrid.logHexEvent(neighborKey, 'lair_founded', {
                            foundedBy: this.id,
                            danger: 1,
                            status: 'active'
                        });
                        
                        this.settled = true;
                        this.destroyed = true; // Remove monster after settling
                        return;
                    }
                }
                // No nearby empty hex found, destroy monster
                this.destroyed = true;
                return;
            }
            hexData.lair = { danger: 1, status: 'active' };
        }
        
        hexgrid.updateHexVisuals(key);
        hexgrid.logEvent('lair_founded', {
            agentId: this.id,
            agentType: this.type,
            location: key,
            tick: hexgrid.eventLogger.currentTick
        });
        
        // Log to hex events
        hexgrid.logHexEvent(key, 'lair_founded', {
            foundedBy: this.id,
            danger: 1,
            status: 'active'
        });
        
        this.settled = true;
        this.destroyed = true; // Remove monster after settling
    }
}

// ============================================================================
// HERO AGENT
// ============================================================================

class HeroAgent extends Agent {
    constructor(id, startPos, config) {
        super(id, 'hero', startPos, config);
        this.heroCost = config.heroCost || 0; // Cost paid (50% of city wealth)
        this.heroPopulationCost = config.heroPopulationCost || 0; // Population cost (10% of city population)
        this.homeSettlement = config.homeSettlement || null; // Reference to spawning settlement
        const hexgrid = config.hexgrid || (startPos.hexgrid);
        const settings = hexgrid?.agentSettings?.hero || {};
        this.pathDeviation = config.pathDeviation || settings.pathDeviation || 0.1;
        this.destroyed = false;
    }
    
    findLairTarget(hexgrid) {
        // Find nearest active lair
        const lairs = [];
        hexgrid.hexData.forEach((data, key) => {
            if (data.lair && typeof data.lair === 'object') {
                const lairData = data.lair;
                if (lairData.status === 'active') {
                    const [col, row] = key.split(',').map(Number);
                    const distance = Math.abs(col - this.current.col) + Math.abs(row - this.current.row);
                    lairs.push({ col, row, key, distance });
                }
            }
        });
        
        if (lairs.length > 0) {
            // Find nearest lair
            lairs.sort((a, b) => a.distance - b.distance);
            const target = lairs[0];
            this.setGoal(target, hexgrid);
        }
    }
    
    abandonLair(hexgrid, lairKey, hexData) {
        // Convert active lair to abandoned lair
        if (hexData.lair && typeof hexData.lair === 'object') {
            hexData.lair = {
                danger: 0,
                status: 'abandoned',
                abandonedAt: hexgrid.eventLogger.currentTick,
                abandonedBy: this.id
            };
            
            // Remove traversability penalties for this hex and adjacent hexes
            hexgrid.updateHexVisuals(lairKey);
            const [col, row] = lairKey.split(',').map(Number);
            const neighbors = hexgrid.getNeighbors(col, row);
            neighbors.forEach(neighbor => {
                const neighborKey = `${neighbor.col},${neighbor.row}`;
                if (neighbor.col >= 0 && neighbor.col < hexgrid.width &&
                    neighbor.row >= 0 && neighbor.row < hexgrid.height) {
                    hexgrid.updateHexVisuals(neighborKey);
                }
            });
            
            hexgrid.logEvent('lair_abandoned', {
                lair: lairKey,
                abandonedBy: this.id,
                heroCost: this.heroCost,
                tick: hexgrid.eventLogger.currentTick
            });
            
            // Log to hex events
            hexgrid.logHexEvent(lairKey, 'lair_abandoned', {
                abandonedBy: this.id,
                heroCost: this.heroCost,
                reason: 'hero_attack'
            });
        }
    }
    
    update(hexgrid) {
        super.update(hexgrid);
        
        // Check if warrior should be destroyed
        if (this.destroyed) {
            return;
        }
        
        // If no goal, find a lair target
        if (!this.goal || this.reached) {
            this.findLairTarget(hexgrid);
        }
        
        // If reached goal and it's a lair, resolve combat
        if (this.reached && this.goal) {
            const lairKey = `${this.current.col},${this.current.row}`;
            const hexData = hexgrid.hexData.get(lairKey);
            const lairData = hexData?.lair;
            
            if (lairData && typeof lairData === 'object' && lairData.status === 'active') {
                const lairDanger = lairData.danger || 1;
                
                if (this.heroCost > lairDanger) {
                    // Hero wins - abandon lair
                    this.abandonLair(hexgrid, lairKey, hexData);
                    hexgrid.logEvent('hero_defeated_lair', {
                        heroId: this.id,
                        lair: lairKey,
                        heroCost: this.heroCost,
                        lairDanger: lairDanger,
                        tick: hexgrid.eventLogger.currentTick
                    });
                } else if (lairDanger > this.heroCost) {
                    // Lair wins - increase danger by 30%
                    const oldDanger = lairDanger;
                    lairData.danger = Math.floor(lairDanger * 1.3);
                    hexgrid.logEvent('hero_failed_attack', {
                        heroId: this.id,
                        lair: lairKey,
                        heroCost: this.heroCost,
                        oldDanger: oldDanger,
                        newDanger: lairData.danger,
                        tick: hexgrid.eventLogger.currentTick
                    });
                    hexgrid.logHexEvent(lairKey, 'lair_danger_increased', {
                        oldDanger: oldDanger,
                        newDanger: lairData.danger,
                        increase: lairData.danger - oldDanger,
                        reason: 'hero_attack_failed',
                        heroCost: this.heroCost
                    });
                    hexgrid.updateHexVisuals(lairKey);
                }
                
                // Hero always destroyed after combat (regardless of outcome)
                this.destroyed = true;
            }
        }
    }
}

// ============================================================================
// SIMULATION SYSTEM - Economy System
// ============================================================================

class EconomySystem {
    constructor(hexgrid) {
        this.hexgrid = hexgrid;
        this.resources = new Map(); // resource name -> { price, supply, demand }
        this.tradeRoutes = new Map(); // route key -> { from, to, volume, profit }
        this.towns = new Map(); // town key -> { resources, wealth, population }
        this.gatheredResources = new Map(); // town key -> {fish: count, gold: count, timber: count, coal: count}
        
        this.initializeResources();
    }
    
    initializeResources() {
        const resourceTypes = ['grain', 'wood', 'stone', 'metal', 'cloth', 'spices'];
        resourceTypes.forEach(resource => {
            this.resources.set(resource, {
                basePrice: 10 + Math.random() * 20,
                supply: 100,
                demand: 50 + Math.random() * 50,
                price: 10 + Math.random() * 20
            });
        });
    }
    
    update(tick) {
        // Update prices based on supply and demand
        this.resources.forEach((data, resource) => {
            const supplyDemandRatio = data.supply / (data.demand + 1);
            data.price = data.basePrice * (1 / supplyDemandRatio);
            data.price = Math.max(1, Math.min(100, data.price)); // Clamp price
        });
        
        // Update town economies
        this.towns.forEach((townData, townKey) => {
            this.updateTownEconomy(townKey, townData);
        });
        
        // Log price changes periodically
        if (tick % 10 === 0) {
            this.resources.forEach((data, resource) => {
                this.hexgrid.logEvent('price_change', {
                    resource: resource,
                    price: data.price,
                    supply: data.supply,
                    demand: data.demand
                });
            });
        }
    }
    
    updateTownEconomy(townKey, townData) {
        // Don't process economy for ruins
        const hexData = this.hexgrid.hexData.get(townKey);
        if (hexData?.town?.size === 'ruin') {
            return;
        }
        
        // Simple economy: towns produce and consume resources
        if (!townData.resources) {
            townData.resources = {};
        }
        
        // Towns produce resources based on terrain
        const terrain = this.hexgrid.terrainData.get(townKey);
        if (terrain) {
            const production = this.getTerrainProduction(terrain.type);
            Object.keys(production).forEach(resource => {
                if (!townData.resources[resource]) {
                    townData.resources[resource] = 0;
                }
                townData.resources[resource] += production[resource];
            });
        }
        
        // Convert gathered resources to wealth
        const gathered = this.gatheredResources.get(townKey) || {};
        let wealthFromResources = 0;
        
        if (gathered.fish) {
            const resourceValue = this.hexgrid.resourceConfig.fish.value || 10;
            wealthFromResources += gathered.fish * resourceValue * 0.3; // Reduced from 0.5
        }
        if (gathered.gold) {
            const resourceValue = this.hexgrid.resourceConfig.gold.value || 100;
            wealthFromResources += gathered.gold * resourceValue * 0.2; // Reduced from 1.0 (80% reduction)
        }
        if (gathered.timber) {
            const resourceValue = this.hexgrid.resourceConfig.timber.value || 15;
            wealthFromResources += gathered.timber * resourceValue * 0.2; // Reduced from 0.3
        }
        if (gathered.coal) {
            const resourceValue = this.hexgrid.resourceConfig.coal.value || 25;
            wealthFromResources += gathered.coal * resourceValue * 0.25; // Reduced from 0.4
        }
        
        // Increase wealth over time based on trade routes
        // Trade route value is based on the wealth of both settlements
        const tradeRoutes = townData.tradeRoutes || [];
        let wealthIncrease = 0;
        if (tradeRoutes.length > 0) {
            // Calculate trade route value based on wealth of connected settlements
            tradeRoutes.forEach(routeKey => {
                // Route key format: "fromKey-toKey" or just the other key
                let otherKey = null;
                if (routeKey.includes('-')) {
                    const [fromKey, toKey] = routeKey.split('-');
                    otherKey = fromKey === townKey ? toKey : fromKey;
                } else {
                    // If route key is just a single key, use it
                    otherKey = routeKey;
                }
                
                // Get wealth of the other settlement
                const otherEconData = this.towns.get(otherKey);
                const otherWealth = otherEconData?.wealth || 0;
                const thisWealth = townData.wealth || 0;
                
                // Trade route value is based on the average wealth of both settlements
                // More valuable settlements create more valuable trade routes
                const avgWealth = (thisWealth + otherWealth) / 2;
                // Reduced scaling: 1 per 1000 wealth instead of 500 (slower wealth growth)
                const routeValue = Math.max(1, Math.floor(avgWealth / 1000) + 1);
                wealthIncrease += routeValue;
            });
        }
        
        // Add wealth from resources
        wealthIncrease += Math.floor(wealthFromResources);
        
        // Population consumes wealth - the more population, the slower wealth grows
        // Cost scales exponentially with population to make larger cities more expensive
        const population = hexData?.town?.population || 0;
        // Base cost per person, but scales up for larger populations
        // Formula: baseCost * (1 + population/1000) - makes cities exponentially more expensive
        const baseCostPerPerson = 0.02; // Increased from 0.01
        const populationMultiplier = 1 + (population / 1000); // Larger cities cost more per person
        const populationCost = Math.floor(population * baseCostPerPerson * populationMultiplier);
        wealthIncrease -= populationCost;
        
        // Update wealth (can be negative if population costs exceed income)
        const currentWealth = townData.wealth || 0;
        const newWealth = Math.max(0, currentWealth + wealthIncrease); // Prevent negative wealth
        townData.wealth = newWealth;
        
        // Always synchronize hexData wealth with economy system wealth
        if (hexData && hexData.town) {
            hexData.wealth = newWealth;
        }
            
        
        // Don't clear gathered resources here - let population system use them first
        // They'll be cleared after both wealth and population have processed them
    }
    
    getTerrainProduction(terrainType) {
        const production = {
            'Plains': { grain: 10, cloth: 2 },
            'Hills': { stone: 8, metal: 3 },
            'Mountains': { stone: 15, metal: 10 },
            'Coast': { cloth: 5, spices: 3 }
        };
        return production[terrainType] || {};
    }
    
    processTrade(agent, location) {
        if (agent.type !== 'trader') return null;
        
        const townData = this.towns.get(location) || { resources: {}, wealth: 100 };
        
        // Simple trade: agent buys low, sells high
        let profit = 0;
        const trades = [];
        
        // Sell cargo
        Object.keys(agent.cargo).forEach(resource => {
            const amount = agent.cargo[resource];
            if (amount > 0) {
                const resourceData = this.resources.get(resource);
                if (resourceData) {
                    const salePrice = resourceData.price * amount;
                    agent.gold += salePrice;
                    profit += salePrice;
                    trades.push({ type: 'sell', resource, amount, price: salePrice });
                    
                    // Update supply/demand
                    resourceData.supply += amount;
                }
            }
        });
        
        // Buy new cargo
        const resources = Array.from(this.resources.keys());
        const buyResource = resources[Math.floor(Math.random() * resources.length)];
        const resourceData = this.resources.get(buyResource);
        
        if (resourceData && agent.gold >= resourceData.price) {
            const amount = Math.floor(agent.gold / resourceData.price);
            if (amount > 0) {
                agent.cargo[buyResource] = (agent.cargo[buyResource] || 0) + amount;
                agent.gold -= amount * resourceData.price;
                trades.push({ type: 'buy', resource: buyResource, amount, price: amount * resourceData.price });
                
                // Update supply/demand
                resourceData.supply = Math.max(0, resourceData.supply - amount);
            }
        }
        
        return { profit, trades, gold: agent.gold };
    }
    
    registerTown(townKey, townData) {
        const hexData = this.hexgrid.hexData.get(townKey);
        const isRuin = hexData?.town?.size === 'ruin';
        
        // For ruins, population should always be 0, not defaulted to 10
        const population = isRuin ? 0 : (townData.population || 10);
        
        this.towns.set(townKey, {
            resources: townData.resources || {},
            wealth: townData.wealth || 100,
            population: population,
            size: townData.size || 'settlement',
            tradeRoutes: townData.tradeRoutes || [] // Track incoming trade routes
        });
    }
}

// ============================================================================
// SIMULATION SYSTEM - Population System
// ============================================================================

class PopulationSystem {
    constructor(hexgrid) {
        this.hexgrid = hexgrid;
        this.towns = new Map(); // town key -> { population, growthRate, maxPopulation, decayRate, isDecaying }
        this.resourceDemandThreshold = 0.5; // 50% of demand must be met to avoid decay (more lenient)
        this.resourceDemandPerPerson = 0.05; // Base resource demand per person (reduced from 0.1)
    }
    
    update(tick) {
        this.towns.forEach((townData, townKey) => {
            this.updateTownPopulation(townKey, townData, tick);
            this.updateTownEvolution(townKey, townData, tick);
        });
    }
    
    updateTownPopulation(townKey, townData, tick) {
        const hexData = this.hexgrid.hexData.get(townKey);
        
        // If hexData doesn't exist or doesn't have a town, skip processing
        if (!hexData || !hexData.town) {
            return;
        }
        
        const isRuin = hexData.town.size === 'ruin';
        
        // Don't process ruins - they don't grow or decay
        if (isRuin) {
            // Ensure ruins always have 0 population
            townData.population = 0;
            hexData.town.population = 0;
            
            // Chance per tick for a ruin to become a lair
            const ruinSettings = this.hexgrid.settlementSettings?.ruin || {};
            const convertChance = ruinSettings.convertToLairChance || 0.03;
            if (Math.random() < convertChance) {
                this.convertRuinToLair(townKey, hexData);
            }
            
            return;
        }
        
        if (!townData.population) {
            townData.population = 10;
        }
        
        // Initialize decay tracking if not present
        if (townData.decayRate === undefined) {
            townData.decayRate = 0;
        }
        if (townData.isDecaying === undefined) {
            townData.isDecaying = false;
        }
        
        // Check for decay conditions every tick
        this.checkAndApplyDecay(townKey, townData, tick);
        
        // Check if settlement should become ruins
        if (this.checkRuinCondition(townKey, townData)) {
            this.convertToRuin(townKey, townData);
            return; // Don't process growth if becoming ruins
        }
        
        // Periodic settler spawning from cities and keeps
        const size = hexData.town.size || 'settlement';
        const settlementSettings = this.hexgrid.settlementSettings || {};
        const citySettings = settlementSettings.city || {};
        const keepSettings = settlementSettings.keep || {};
        const spawnInterval = size === 'keep' 
            ? (keepSettings.settlerSpawnInterval || 50)
            : (citySettings.settlerSpawnInterval || 50);
        if ((size === 'city' || size === 'keep') && tick % spawnInterval === 0) {
            // Chance to spawn a settler periodically from large settlements
            const settlementSettings = this.hexgrid.settlementSettings || {};
            const citySettings = settlementSettings.city || {};
            const keepSettings = settlementSettings.keep || {};
            const spawnChance = size === 'keep' 
                ? (keepSettings.settlerSpawnChance || 0.3)
                : (citySettings.settlerSpawnChance || 0.15);
            if (Math.random() < spawnChance) {
                this.spawnSettlers(townKey, hexData.town, 1);
                this.hexgrid.logEvent('settler_spawned_periodic', {
                    fromTown: townKey,
                    size: size,
                    tick: tick
                });
            }
        }
        
        // Calculate growth rate based on terrain, resources, and wealth
        const growthRate = this.calculateGrowthRate(townKey, townData);
        townData.growthRate = growthRate;
        
        // Grow population periodically (only if not decaying)
        // More frequent growth (every 5 ticks) to ensure active settlements grow faster
        if (tick % 5 === 0 && !townData.isDecaying) {
            const oldPopulation = townData.population;
            const maxPopulation = this.getMaxPopulation(townKey);
            
            // Base growth
            let populationGrowth = Math.floor(townData.population * growthRate);
            
            // Add growth from gathered resources
            const economySystem = this.hexgrid.economySystem;
            if (economySystem && economySystem.gatheredResources) {
                const gathered = economySystem.gatheredResources.get(townKey) || {};
                
                // Convert resources to population growth (increased multipliers for faster growth)
                if (gathered.fish) {
                    populationGrowth += Math.floor(gathered.fish * 0.3); // Increased from 0.1 (tripled)
                }
                if (gathered.timber) {
                    populationGrowth += Math.floor(gathered.timber * 0.4); // Increased from 0.2 (doubled)
                }
                if (gathered.coal) {
                    populationGrowth += Math.floor(gathered.coal * 0.3); // Increased from 0.15 (doubled)
                }
                if (gathered.gold) {
                    populationGrowth += Math.floor(gathered.gold * 0.15); // Increased from 0.05 (tripled)
                }
                
                // Clear gathered resources after population growth uses them
                // (Decay system checks them before this, wealth system already processed them)
                if (Object.keys(gathered).length > 0) {
                    economySystem.gatheredResources.set(townKey, {});
                }
            }
            
            if (townData.population + populationGrowth < maxPopulation) {
                townData.population = Math.min(
                    maxPopulation,
                    townData.population + populationGrowth
                );
            } else {
                townData.population = maxPopulation;
            }
            
            // Update hexData population
            const hexData = this.hexgrid.hexData.get(townKey);
            if (hexData && hexData.town) {
                hexData.town.population = townData.population;
            }
            
            if (townData.population !== oldPopulation) {
                this.hexgrid.logEvent('population_growth', {
                    location: townKey,
                    oldPopulation: oldPopulation,
                    newPopulation: townData.population,
                    growthRate: growthRate
                });
            }
        }
        
        // Check for migration
        if (tick % 50 === 0 && Math.random() < 0.1) {
            this.triggerMigration(townKey, townData);
        }
    }
    
    calculateGrowthRate(townKey, townData) {
        let rate = 0.02; // Base growth rate (increased from 0.01 - doubled)
        
        // Wealth bonus - more wealth means faster growth (up to a point)
        const economySystem = this.hexgrid.economySystem;
        if (economySystem) {
            const townEconData = economySystem.towns.get(townKey);
            const wealth = townEconData?.wealth || 0;
            // Wealth bonus: +0.01 growth rate per 1000 wealth (capped at +0.05)
            const wealthBonus = Math.min(0.05, Math.floor(wealth / 1000) * 0.01);
            rate += wealthBonus;
        }
        
        // Terrain bonus
        const terrain = this.hexgrid.terrainData.get(townKey);
        if (terrain) {
            if (terrain.type === 'Plains') rate += 0.02;
            if (terrain.type === 'Coast') rate += 0.015;
        }
        
        // Economy bonus - wealth directly drives population growth
        // More wealth = faster population growth (wealth enables growth)
        const economy = this.hexgrid.economySystem;
        if (economy) {
            const townEconomy = economy.towns.get(townKey);
            if (townEconomy && townEconomy.wealth) {
                // Wealth bonus scales with wealth (capped to prevent runaway growth)
                // Formula: wealth / 1000 gives bonus, max 0.03 bonus
                const wealthBonus = Math.min(0.03, townEconomy.wealth / 1000);
                rate += wealthBonus;
            }
        }
        
        return Math.min(0.05, rate); // Cap growth rate
    }
    
    getMaxPopulation(townKey) {
        const terrain = this.hexgrid.terrainData.get(townKey);
        const baseMax = 1000;
        
        if (terrain) {
            if (terrain.type === 'Plains') return baseMax * 1.5;
            if (terrain.type === 'Coast') return baseMax * 1.3;
            if (terrain.type === 'Mountains') return baseMax * 0.5;
        }
        
        return baseMax;
    }
    
    triggerMigration(fromTownKey, fromTownData) {
        // Create settler agent to migrate
        const [col, row] = fromTownKey.split(',').map(Number);
        const oldPopulation = fromTownData.population;
        const population = Math.floor(fromTownData.population * 0.1); // 10% migrate
        
        if (population >= 5) {
            const settler = new SettlerAgent(
                `settler_${Date.now()}_${Math.random()}`,
                { col, row },
                { population: population, hexgrid: this.hexgrid }
            );
            
            // Find destination
            const towns = [];
            this.hexgrid.hexData.forEach((data, key) => {
                if (data.town && key !== fromTownKey) {
                    const [c, r] = key.split(',').map(Number);
                    towns.push({ col: c, row: r, key });
                }
            });
            
            if (towns.length > 0) {
                const destination = towns[Math.floor(Math.random() * towns.length)];
                settler.setGoal(destination, this.hexgrid);
                
                this.hexgrid.simulationManager.addAgent(settler);
                
                // Calculate resource shortage for logging
                const demand = this.calculateResourceDemand(fromTownKey, fromTownData);
                const supply = this.calculateResourceSupply(fromTownKey);
                const deficit = demand - supply;
                
                this.hexgrid.logEvent('migration', {
                    from: fromTownKey,
                    to: destination.key,
                    fromCoordinates: fromTownKey.split(',').map(Number),
                    toCoordinates: { col: destination.col, row: destination.row },
                    population: population,
                    agentId: settler.id,
                    tick: this.hexgrid.eventLogger.currentTick
                });
                
                // Log population decrease to hex events
                this.hexgrid.logHexEvent(fromTownKey, 'population_decrease', {
                    reason: 'migration',
                    oldPopulation: oldPopulation,
                    newPopulation: oldPopulation - population,
                    decrease: population,
                    migrants: population,
                    destination: destination.key,
                    resourceDemand: demand,
                    resourceSupply: supply,
                    resourceDeficit: deficit
                });
            }
        }
    }
    
    spawnSettlers(townKey, townData, count) {
        // Spawn new settlers from a town
        const [col, row] = townKey.split(',').map(Number);
        const townPos = { col, row, key: townKey };
        
        for (let i = 0; i < count; i++) {
            const settlerId = `settler_${this.hexgrid.eventLogger.currentTick}_${townKey}_${i}_${Math.random()}`;
            const settler = new SettlerAgent(settlerId, townPos, {
                population: 10,
                hexgrid: this.hexgrid
            });
            
            if (this.hexgrid.simulationManager) {
                this.hexgrid.simulationManager.addAgent(settler);
            }
            
            this.hexgrid.logEvent('settler_spawned', {
                fromTown: townKey,
                settlerId: settlerId,
                tick: this.hexgrid.eventLogger.currentTick
            });
        }
    }
    
    registerTown(townKey, townData) {
        const hexData = this.hexgrid.hexData.get(townKey);
        const isRuin = hexData?.town?.size === 'ruin';
        
        // For ruins, population should always be 0, not defaulted to 10
        const population = isRuin ? 0 : (townData.population || 10);
        
        // Ensure hexData also has 0 population for ruins
        if (isRuin && hexData && hexData.town) {
            hexData.town.population = 0;
        }
        
        this.towns.set(townKey, {
            population: population,
            growthRate: 0.01,
            maxPopulation: this.getMaxPopulation(townKey),
            size: townData.size || 'settlement'
        });
    }
    
    // Calculate resource demand based on population
    calculateResourceDemand(townKey, townData) {
        // Ruins have no population and no resource demand
        const hexData = this.hexgrid.hexData.get(townKey);
        if (hexData?.town?.size === 'ruin') {
            return 0;
        }
        const population = townData.population || 10;
        const size = this.hexgrid.hexData.get(townKey)?.town?.size || 'settlement';
        
        // Base demand per person
        let baseDemand = population * this.resourceDemandPerPerson;
        
        // Larger settlements need more resources (exponential scaling)
        const sizeMultiplier = {
            'settlement': 1.0,
            'hamlet': 1.2,
            'town': 1.5,
            'city': 2.0,
            'keep': 2.5
        };
        
        const multiplier = sizeMultiplier[size] || 1.0;
        return baseDemand * multiplier;
    }
    
    // Calculate available resource supply from gatherers
    calculateResourceSupply(townKey) {
        const economySystem = this.hexgrid.economySystem;
        if (!economySystem || !economySystem.gatheredResources) {
            return 0;
        }
        
        const gathered = economySystem.gatheredResources.get(townKey) || {};
        
        // Convert all resources to a unified "resource points" value
        // Different resources have different values
        let totalSupply = 0;
        
        if (gathered.fish) {
            totalSupply += gathered.fish * 0.5; // Fish is basic sustenance
        }
        if (gathered.timber) {
            totalSupply += gathered.timber * 1.0; // Timber is valuable for building
        }
        if (gathered.coal) {
            totalSupply += gathered.coal * 0.8; // Coal is useful but not as essential
        }
        if (gathered.gold) {
            totalSupply += gathered.gold * 0.3; // Gold is luxury, less essential for survival
        }
        
        return totalSupply;
    }
    
    // Check decay conditions and apply decay if needed
    checkAndApplyDecay(townKey, townData, tick) {
        // Only check decay periodically to avoid over-aggressive decay
        if (tick % 10 !== 0) {
            return; // Check every 10 ticks instead of every tick
        }
        
        // Only cities and keeps consume resources - settlements, hamlets, and towns don't
        const hexData = this.hexgrid.hexData.get(townKey);
        const size = hexData?.town?.size || 'settlement';
        if (size !== 'city' && size !== 'keep') {
            // Skip resource consumption for settlements, hamlets, and towns
            return;
        }
        
        const demand = this.calculateResourceDemand(townKey, townData);
        const supply = this.calculateResourceSupply(townKey);
        const threshold = demand * this.resourceDemandThreshold;
        
        if (supply < threshold && demand > 0) {
            // Settlement is over capacity - start/continue decay
            townData.isDecaying = true;
            
            // Increase decay rate more aggressively
            // Larger settlements decay faster (size multiplier)
            const hexData = this.hexgrid.hexData.get(townKey);
            const size = hexData?.town?.size || 'settlement';
            const sizeDecayMultiplier = {
                'settlement': 1.0,
                'hamlet': 1.2,
                'town': 1.5,
                'city': 2.0,
                'keep': 2.5
            };
            const multiplier = sizeDecayMultiplier[size] || 1.0;
            // Faster decay rate increase for larger settlements
            townData.decayRate = Math.min(1.0, townData.decayRate * (1.08 * multiplier) + (0.01 * multiplier));
            
            // Apply decay to population and wealth (only when checking)
            this.applyDecay(townKey, townData);
            
            // Log decay event periodically
            if (tick % 50 === 0) {
                this.hexgrid.logEvent('settlement_decay', {
                    location: townKey,
                    population: townData.population,
                    decayRate: townData.decayRate,
                    demand: demand,
                    supply: supply,
                    deficit: demand - supply,
                    tick: tick
                });
            }
        } else {
            // Resources are sufficient - reduce decay rate
            if (townData.decayRate > 0) {
                townData.decayRate *= 0.95; // Faster recovery
                
                // If decay rate is very low, fully stabilize
                if (townData.decayRate < 0.01) {
                    townData.decayRate = 0;
                    townData.isDecaying = false;
                    
                    this.hexgrid.logEvent('settlement_stabilized', {
                        location: townKey,
                        population: townData.population,
                        tick: tick
                    });
                }
            } else {
                townData.isDecaying = false;
            }
        }
    }
    
    // Apply decay to population and wealth
    applyDecay(townKey, townData, decayRate) {
        const rate = decayRate || townData.decayRate || 0;
        if (rate <= 0) return;
        
        // Get hexData for settlement size
        const hexData = this.hexgrid.hexData.get(townKey);
        
        // Calculate resource shortage details for event logging
        const demand = this.calculateResourceDemand(townKey, townData);
        const supply = this.calculateResourceSupply(townKey);
        const deficit = demand - supply;
        const shortagePercent = demand > 0 ? ((deficit / demand) * 100).toFixed(1) : 0;
        
        // Apply population decay - increased rates, more aggressive for larger settlements
        const size = hexData?.town?.size || 'settlement';
        const sizeDecayMultiplier = {
            'settlement': 1.0,
            'hamlet': 1.2,
            'town': 1.5,
            'city': 2.0,
            'keep': 2.5
        };
        const multiplier = sizeDecayMultiplier[size] || 1.0;
        // Increased from 1% to 2% per check, scaled by settlement size
        const oldPopulation = townData.population;
        const populationDecay = Math.max(1, Math.floor(townData.population * rate * 0.02 * multiplier));
        townData.population = Math.max(0, townData.population - populationDecay);
        
        // Log population decrease to hex events if it occurred
        if (populationDecay > 0 && oldPopulation > townData.population) {
            this.hexgrid.logHexEvent(townKey, 'population_decrease', {
                reason: 'resource_shortage',
                oldPopulation: oldPopulation,
                newPopulation: townData.population,
                decrease: populationDecay,
                decayRate: rate,
                resourceDemand: demand,
                resourceSupply: supply,
                resourceDeficit: deficit,
                shortagePercent: shortagePercent + '%',
                size: size
            });
        }
        
        // Apply wealth decay - increased from 0.5% to 1.5% per check, scaled by settlement size
        const economySystem = this.hexgrid.economySystem;
        if (economySystem) {
            const townEconData = economySystem.towns.get(townKey);
            if (townEconData && townEconData.wealth) {
                const oldWealth = townEconData.wealth;
                const wealthDecay = Math.max(1, Math.floor(townEconData.wealth * rate * 0.015 * multiplier));
                townEconData.wealth = Math.max(0, townEconData.wealth - wealthDecay);
                
                // Log wealth decrease to hex events if it occurred
                if (wealthDecay > 0 && oldWealth > townEconData.wealth) {
                    this.hexgrid.logHexEvent(townKey, 'wealth_decrease', {
                        reason: 'resource_shortage',
                        oldWealth: oldWealth,
                        newWealth: townEconData.wealth,
                        decrease: wealthDecay,
                        decayRate: rate,
                        resourceDemand: demand,
                        resourceSupply: supply,
                        resourceDeficit: deficit,
                        shortagePercent: shortagePercent + '%',
                        size: size
                    });
                }
                
                // Sync to hexData (already retrieved at top of function)
                if (hexData) {
                    hexData.wealth = townEconData.wealth;
                }
            }
        }
        
        // Update hexData population (hexData already retrieved at top of function)
        if (hexData && hexData.town) {
            hexData.town.population = townData.population;
        }
    }
    
    // Check if settlement should become ruins
    checkRuinCondition(townKey, townData) {
        // Check population
        if (townData.population <= 0) {
            return true;
        }
        
        // Check wealth
        const economySystem = this.hexgrid.economySystem;
        if (economySystem) {
            const townEconData = economySystem.towns.get(townKey);
            if (townEconData && townEconData.wealth <= 0) {
                return true;
            }
        }
        
        return false;
    }
    
    // Convert settlement to ruins
    convertToRuin(townKey, townData, fromWar = false) {
        const hexData = this.hexgrid.hexData.get(townKey);
        if (!hexData || !hexData.town) {
            return;
        }
        
        // Get current wealth before converting
        const economySystem = this.hexgrid.economySystem;
        let preservedWealth = 0;
        if (economySystem) {
            const townEconData = economySystem.towns.get(townKey);
            if (townEconData) {
                preservedWealth = townEconData.wealth || 0;
            }
        }
        if (!preservedWealth) {
            preservedWealth = hexData.wealth || 0;
        }
        
        // Store ruin data (preserve wealth and settlement info)
        hexData.ruin = {
            formerSize: hexData.town.size,
            formerName: hexData.town.name,
            formerPopulation: hexData.town.population,
            wealth: preservedWealth,
            founded: hexData.town.founded,
            ruined: this.hexgrid.eventLogger.currentTick,
            fromWar: fromWar
        };
        
        // Mark town as ruin - minimize town object, move details to ruin
        // Keep only size: 'ruin' and population: 0 in town object
        const formerTownData = { ...hexData.town };
        hexData.town = {
            size: 'ruin',
            population: 0 // Explicitly set to 0
        };
        townData.population = 0;
        
        // Ensure population system also has 0 population
        const populationSystem = this.hexgrid.populationSystem;
        if (populationSystem) {
            const townPopData = populationSystem.towns.get(townKey);
            if (townPopData) {
                townPopData.population = 0;
            }
        }
        
        // Clear active wealth (but preserve in ruin data)
        if (economySystem) {
            const townEconData = economySystem.towns.get(townKey);
            if (townEconData) {
                townEconData.wealth = 0;
            }
        }
        hexData.wealth = 0;
        
        // GARBAGE COLLECTION: Remove all agents whose home settlement is this ruin
        const simulationManager = this.hexgrid.simulationManager;
        if (simulationManager) {
            const agentsToRemove = [];
            simulationManager.agents.forEach(agent => {
                // Check if agent's home is this settlement
                let homeKey = null;
                if (agent.homeTown) {
                    homeKey = `${agent.homeTown.col},${agent.homeTown.row}`;
                } else if (agent.homeSettlement) {
                    homeKey = `${agent.homeSettlement.col},${agent.homeSettlement.row}`;
                }
                
                if (homeKey === townKey) {
                    // This agent's home settlement is now a ruin - remove it
                    agentsToRemove.push(agent.id);
                }
            });
            
            // Remove agents
            agentsToRemove.forEach(agentId => {
                simulationManager.removeAgent(agentId);
            });
            
            if (agentsToRemove.length > 0) {
                this.hexgrid.logEvent('agents_removed_ruin', {
                    location: townKey,
                    agentCount: agentsToRemove.length,
                    tick: this.hexgrid.eventLogger.currentTick
                });
            }
        }
        
        // Remove from active systems (but keep in hexData for resettlement)
        // Don't remove from towns map - we'll check for ruin status when processing
        
        // Reset decay state
        townData.decayRate = 0;
        townData.isDecaying = false;
        
        this.hexgrid.logEvent('town_ruined', {
            location: townKey,
            reason: 'resource_decay',
            preservedWealth: preservedWealth,
            tick: this.hexgrid.eventLogger.currentTick
        });
        
        // Update visual
        this.hexgrid.updateHexVisuals(townKey);
    }
    
    convertRuinToLair(townKey, hexData) {
        // Convert a ruin to a lair, preserving ruin data
        if (!hexData || !hexData.town || hexData.town.size !== 'ruin') {
            return; // Not a ruin
        }
        
        // Get preserved wealth from ruin data (it should already exist)
        let preservedWealth = 0;
        if (hexData.ruin && hexData.ruin.wealth) {
            preservedWealth = hexData.ruin.wealth;
        } else {
            // If ruin data doesn't exist, create it with current wealth
            preservedWealth = hexData.wealth || 0;
            hexData.ruin = {
                formerSize: hexData.town.size,
                formerName: hexData.town.name || 'Town',
                formerPopulation: hexData.town.population || 0,
                wealth: preservedWealth,
                founded: hexData.town.founded,
                ruined: this.hexgrid.eventLogger.currentTick
            };
        }
        
        // Remove town data (ruin is now a lair)
        delete hexData.town;
        
        // Mark as lair (preserves ruin data and wealth, initializes danger to 1)
        hexData.lair = { danger: 1, status: 'active' };
        
        // Spawn a monster agent immediately at this location
        const [col, row] = townKey.split(',').map(Number);
        const lairPos = { col, row, key: townKey };
        
        const simulationManager = this.hexgrid.simulationManager;
        if (simulationManager) {
            const monster = new MonsterAgent(
                `monster_${this.hexgrid.eventLogger.currentTick}_${townKey}_${Math.random()}`,
                lairPos,
                {
                    homeLair: lairPos,
                    hexgrid: this.hexgrid
                }
            );
            
            // Find a target city for the monster
            const cities = [];
            this.hexgrid.hexData.forEach((townData, key) => {
                if (townData.town && townData.town.size !== 'ruin') {
                    const size = townData.town.size || 'settlement';
                    if (size === 'city' || size === 'keep') {
                        const [tCol, tRow] = key.split(',').map(Number);
                        const distance = Math.abs(tCol - col) + Math.abs(tRow - row);
                        cities.push({ col: tCol, row: tRow, key, distance });
                    }
                }
            });
            
            if (cities.length > 0) {
                cities.sort((a, b) => a.distance - b.distance);
                const target = cities[0];
                monster.setGoal(target, this.hexgrid);
            }
            
            simulationManager.addAgent(monster);
            
            this.hexgrid.logEvent('ruin_became_lair', {
                location: townKey,
                preservedWealth: hexData.ruin.wealth,
                tick: this.hexgrid.eventLogger.currentTick
            });
            
            // Log to hex events
            this.hexgrid.logHexEvent(townKey, 'ruin_became_lair', {
                formerSize: hexData.ruin.formerSize,
                preservedWealth: hexData.ruin.wealth,
                danger: 1,
                status: 'active',
                monsterSpawned: true
            });
        }
        
        // Update visual
        this.hexgrid.updateHexVisuals(townKey);
    }
    
    checkAndWageWar(cityKey, cityHexData, cityTownData) {
        // Check if there's another city within 2 hexes
        const [cityCol, cityRow] = cityKey.split(',').map(Number);
        const nearbyCities = [];
        
        this.hexgrid.hexData.forEach((data, key) => {
            if (data.town && data.town.size === 'city' && key !== cityKey) {
                const [col, row] = key.split(',').map(Number);
                const distance = Math.abs(cityCol - col) + Math.abs(cityRow - row);
                if (distance <= 2) {
                    // Get population and wealth for this city
                    const popData = this.towns.get(key);
                    const econData = this.hexgrid.economySystem?.towns.get(key);
                    const population = popData?.population || data.town.population || 0;
                    const wealth = econData?.wealth || data.wealth || 0;
                    
                    nearbyCities.push({
                        key,
                        col,
                        row,
                        distance,
                        population,
                        wealth,
                        hexData: data,
                        townData: popData
                    });
                }
            }
        });
        
        // If there are nearby cities, wage war
        if (nearbyCities.length > 0) {
            // Find the closest city (or first one if multiple)
            nearbyCities.sort((a, b) => a.distance - b.distance);
            const enemyCity = nearbyCities[0];
            
            // Get current city's population and wealth
            const currentPop = cityTownData?.population || cityHexData.town?.population || 0;
            const currentEconData = this.hexgrid.economySystem?.towns.get(cityKey);
            const currentWealth = currentEconData?.wealth || cityHexData.wealth || 0;
            
            // Determine attacker (larger population attacks)
            const attackerKey = currentPop > enemyCity.population ? cityKey : enemyCity.key;
            const defenderKey = attackerKey === cityKey ? enemyCity.key : cityKey;
            
            const attackerData = attackerKey === cityKey ? {
                key: cityKey,
                population: currentPop,
                wealth: currentWealth,
                hexData: cityHexData,
                townData: cityTownData
            } : {
                key: enemyCity.key,
                population: enemyCity.population,
                wealth: enemyCity.wealth,
                hexData: enemyCity.hexData,
                townData: enemyCity.townData
            };
            
            const defenderData = defenderKey === cityKey ? {
                key: cityKey,
                population: currentPop,
                wealth: currentWealth,
                hexData: cityHexData,
                townData: cityTownData
            } : {
                key: enemyCity.key,
                population: enemyCity.population,
                wealth: enemyCity.wealth,
                hexData: enemyCity.hexData,
                townData: enemyCity.townData
            };
            
            // Determine winner (most wealth wins)
            const winnerKey = attackerData.wealth > defenderData.wealth ? attackerKey : defenderKey;
            const loserKey = winnerKey === attackerKey ? defenderKey : attackerKey;
            
            const winnerData = winnerKey === cityKey ? {
                key: cityKey,
                population: currentPop,
                wealth: currentWealth,
                hexData: cityHexData,
                townData: cityTownData
            } : {
                key: enemyCity.key,
                population: enemyCity.population,
                wealth: enemyCity.wealth,
                hexData: enemyCity.hexData,
                townData: enemyCity.townData
            };
            
            const loserData = loserKey === cityKey ? {
                key: cityKey,
                population: currentPop,
                wealth: currentWealth,
                hexData: cityHexData,
                townData: cityTownData
            } : {
                key: enemyCity.key,
                population: enemyCity.population,
                wealth: enemyCity.wealth,
                hexData: enemyCity.hexData,
                townData: enemyCity.townData
            };
            
            // Log war event
            this.hexgrid.logEvent('city_war', {
                attacker: attackerKey,
                defender: defenderKey,
                attackerPopulation: attackerData.population,
                defenderPopulation: defenderData.population,
                attackerWealth: attackerData.wealth,
                defenderWealth: defenderData.wealth,
                winner: winnerKey,
                loser: loserKey,
                tick: this.hexgrid.eventLogger.currentTick
            });
            
            // Log to both cities' hex events
            this.hexgrid.logHexEvent(attackerKey, 'city_war', {
                attacker: attackerKey,
                defender: defenderKey,
                attackerPopulation: attackerData.population,
                defenderPopulation: defenderData.population,
                attackerWealth: attackerData.wealth,
                defenderWealth: defenderData.wealth,
                winner: winnerKey,
                loser: loserKey
            });
            
            this.hexgrid.logHexEvent(defenderKey, 'city_war', {
                attacker: attackerKey,
                defender: defenderKey,
                attackerPopulation: attackerData.population,
                defenderPopulation: defenderData.population,
                attackerWealth: attackerData.wealth,
                defenderWealth: defenderData.wealth,
                winner: winnerKey,
                loser: loserKey
            });
            
            // Apply consequences to winner
            const winnerEconData = this.hexgrid.economySystem?.towns.get(winnerKey);
            const winnerPopData = this.towns.get(winnerKey);
            
            if (winnerEconData) {
                // Winner loses 50% of wealth
                const wealthLoss = Math.floor(winnerEconData.wealth * 0.5);
                winnerEconData.wealth = Math.max(0, winnerEconData.wealth - wealthLoss);
                
                // Sync to hexData
                const winnerHexData = this.hexgrid.hexData.get(winnerKey);
                if (winnerHexData) {
                    winnerHexData.wealth = winnerEconData.wealth;
                }
                
                // Log wealth decrease
                this.hexgrid.logHexEvent(winnerKey, 'wealth_decrease', {
                    reason: 'city_war',
                    oldWealth: winnerEconData.wealth + wealthLoss,
                    newWealth: winnerEconData.wealth,
                    decrease: wealthLoss
                });
            }
            
            if (winnerPopData) {
                // Winner loses 100% of population (population goes to 0)
                const oldPopulation = winnerPopData.population;
                winnerPopData.population = 0;
                
                // Sync to hexData
                const winnerHexData = this.hexgrid.hexData.get(winnerKey);
                if (winnerHexData && winnerHexData.town) {
                    winnerHexData.town.population = 0;
                }
                
                // Log population decrease
                this.hexgrid.logHexEvent(winnerKey, 'population_decrease', {
                    reason: 'city_war',
                    oldPopulation: oldPopulation,
                    newPopulation: 0,
                    decrease: oldPopulation
                });
            }
            
            // Apply consequences to loser - convert to ruin
            const loserPopData = this.towns.get(loserKey);
            if (loserPopData) {
                this.convertToRuin(loserKey, loserPopData, true); // true = from war
            }
            
            // Update visuals for both cities
            this.hexgrid.updateHexVisuals(winnerKey);
            this.hexgrid.updateHexVisuals(loserKey);
        }
    }
    
    updateTownEvolution(townKey, townData, tick) {
        // Check for town evolution every 10 ticks for faster response
        if (tick % 10 !== 0) return;
        
        const hexData = this.hexgrid.hexData.get(townKey);
        if (!hexData || !hexData.town) return;
        
        // Don't process evolution for ruins
        if (hexData.town.size === 'ruin') {
            return;
        }
        
        const currentSize = hexData.town.size || 'settlement';
        const population = townData.population || 10;
        
        // Also update the town data's population field
        if (hexData.town.population !== population) {
            hexData.town.population = population;
        }
        
        // Determine new size based on population thresholds only
        let newSize = currentSize;
        
        // Evolution thresholds (population-based only)
        // Settlement → Town at 10 population
        // Town → City at 100 population
        // City → Keep at 500 population
        if (currentSize === 'settlement' && population >= 10) {
            newSize = 'town';
        } else if (currentSize === 'town' && population >= 100) {
            newSize = 'city';
        } else if (currentSize === 'city' && population >= 500) {
            newSize = 'keep';
        }
        
        // Update size if changed
        if (newSize !== currentSize) {
            const oldSize = currentSize;
            hexData.town.size = newSize;
            
            console.log(`[Town Evolution] ${townKey}: ${oldSize} → ${newSize} (population: ${population})`);
            
            this.hexgrid.logEvent('town_evolved', {
                location: townKey,
                oldSize: oldSize,
                newSize: newSize,
                population: population,
                tick: tick
            });
            
            // Log to hex events
            this.hexgrid.logHexEvent(townKey, 'city_upgrade', {
                oldSize: oldSize,
                newSize: newSize,
                population: population
            });
            
            // When settlement evolves to town (at 10 population), spawn traders
            if (newSize === 'town' && oldSize === 'settlement') {
                // Spawn traders to establish trade routes
                this.hexgrid.simulationManager.spawnAgentsForSettlement(townKey, hexData.town);
            }
            
            // When settlement evolves to city (at 100 population), check for nearby cities and wage war
            if (newSize === 'city' && oldSize === 'town') {
                // Check for nearby cities within 2 hexes
                this.checkAndWageWar(townKey, hexData, townData);
                
                // Spawn 1 settler to found a new settlement (if city survives the war)
                const hexDataAfterWar = this.hexgrid.hexData.get(townKey);
                if (hexDataAfterWar && hexDataAfterWar.town && hexDataAfterWar.town.size !== 'ruin') {
                    this.spawnSettlers(townKey, hexDataAfterWar.town, 1);
                }
            }
            
            // When city evolves to keep, spawn a settler to expand
            if (newSize === 'keep' && oldSize === 'city') {
                // Spawn 1 settler to found a new settlement
                this.spawnSettlers(townKey, hexData.town, 1);
            }
            
            // Update visual immediately after evolution
            this.hexgrid.updateHexVisuals(townKey);
            
            // Explicitly ensure icon is updated with new size
            const hex = this.hexgrid.hexgrid.querySelector(`[data-coordinate="${this.hexgrid.getCoordinateFromKey(townKey)}"]`);
            if (hex) {
                this.hexgrid.updateTownSizeVisual(hex, newSize);
                // Ensure settlement icons are visible if enabled
                if (this.hexgrid.showSettlementIcons) {
                    hex.classList.remove('hide-settlement-icons');
                }
            }
            
            // If evolved to keep, spawn tax collector
            if (newSize === 'keep') {
                this.spawnTaxCollector(townKey);
            }
        }
    }
    
    spawnTaxCollector(keepKey) {
        const [col, row] = keepKey.split(',').map(Number);
        const keepPos = { col, row, key: keepKey };
        
        // Find nearby towns (within 5 hexes)
        const nearbyTowns = [];
        this.hexgrid.hexData.forEach((data, key) => {
            if (data.town && key !== keepKey) {
                const [c, r] = key.split(',').map(Number);
                const distance = Math.abs(c - col) + Math.abs(r - row);
                if (distance <= 5) {
                    nearbyTowns.push({ col: c, row: r, key });
                }
            }
        });
        
        if (nearbyTowns.length > 0) {
            const taxCollector = new TaxCollectorAgent(
                `taxcollector_${Date.now()}_${Math.random()}`,
                keepPos,
                { homeKeep: keepPos, hexgrid: this.hexgrid }
            );
            
            // Set first destination
            const destination = nearbyTowns[Math.floor(Math.random() * nearbyTowns.length)];
            taxCollector.setGoal(destination, this.hexgrid);
            
            this.hexgrid.simulationManager.addAgent(taxCollector);
            
            this.hexgrid.logEvent('tax_collector_spawned', {
                keep: keepKey,
                destination: destination.key,
                nearbyTowns: nearbyTowns.length
            });
        }
    }
}

// ============================================================================
// SIMULATION SYSTEM - Simulation Manager
// ============================================================================

class SimulationManager {
    constructor(hexgrid) {
        this.hexgrid = hexgrid;
        this.agents = [];
        this.systems = [];
        this.running = false;
        this.paused = false;
        this.tick = 0;
        this.speed = 1; // ticks per update
    }
    
    registerSystem(system) {
        this.systems.push(system);
    }
    
    addAgent(agent) {
        this.agents.push(agent);
    }
    
    removeAgent(agentId) {
        this.agents = this.agents.filter(a => a.id !== agentId);
    }
    
    update() {
        if (!this.running || this.paused) return;
        
        this.tick++;
        this.hexgrid.eventLogger.incrementTick();
        
        // Apply decay to traversable values every tick
        this.hexgrid.applyDecay();
        
        // Decay roads based on usage
        this.hexgrid.decayRoads(this.tick);
        
        // Update roads based on traversability distribution periodically (every 20 ticks)
        if (this.tick % 20 === 0) {
            this.hexgrid.updateRoadsByPercentile();
            // Also update road tiers based on traversability (roads persist but are hidden until trail threshold)
            this.hexgrid.updateRoadTiersWithoutDeletion();
        }
        
        // Create curving paths between towns and high traversability hexes every 10 iterations
        // Only run if simulation is actually running and grid exists
        if (this.tick % 10 === 0 && this.running && this.hexgrid && this.hexgrid.hexgrid) {
            try {
                this.hexgrid.createCurvingPathsBetweenTowns();
            } catch (error) {
                console.warn('Error creating curving paths:', error);
            }
        }
        
        // Update all systems
        this.systems.forEach(system => {
            if (system.update) {
                system.update(this.tick);
            }
        });
        
        // Spawn monsters from lairs (2% chance per lair per update)
        this.spawnMonsters();
        
        // Check if less than 3 settlements exist - spawn settler on coast if so
        if (this.tick % 50 === 0) { // Check every 50 ticks
            this.checkAndSpawnLoneSettlementSettler();
        }
        
        // Create sea routes between disparate land masses periodically
        if (this.tick % 100 === 0) { // Check every 100 ticks
            this.createSeaRoutesBetweenLandMasses();
        }
        
        // Update all agents
        const activeAgents = [];
        this.agents.forEach(agent => {
            // Remove settled settlers (they've founded a settlement)
            if (agent.settled) {
                return; // Don't add to activeAgents, effectively removing them
            }
            
            // Remove destroyed agents (e.g., monsters after attacking, agents killed by monsters)
            if (agent.destroyed) {
                return; // Don't add to activeAgents, effectively removing them
            }
            
            // Don't remove traders - they should keep moving between cities
            // Only remove if they've been inactive for a very long time
            // (removed the 10% removal chance to keep traders active)
            
            agent.update(this.hexgrid);
            
            // Check again after update - monster might have been destroyed
            if (agent.destroyed) {
                return;
            }
            
            // Don't move if settled
            if (agent.settled) {
                return;
            }
            
            // Move agent if it has a goal
            if (agent.goal && !agent.reached) {
                const pathDeviation = agent.pathDeviation || 0.1; // More goal-oriented default
                // Pass agent type so gatherers get less traversability influence
                const next = this.hexgrid.findNextStep(agent.current, agent.goal, pathDeviation, agent.type);
                if (next) {
                    agent.moveTo(next, this.hexgrid);
                    
                    // Check if reached goal
                    const currentKey = `${agent.current.col},${agent.current.row}`;
                    const goalKey = `${agent.goal.col},${agent.goal.row}`;
                    if (currentKey === goalKey) {
                        agent.reached = true;
                        agent.logJourneyComplete(this.hexgrid);
                    }
                } else {
                    agent.reached = true;
                    agent.logJourneyComplete(this.hexgrid);
                }
            }
            
            activeAgents.push(agent);
        });
        
        this.agents = activeAgents;
        
        // Update visuals
        this.updateAgentVisuals();
        
        // Update statistics tables
        this.updateStatisticsTables();
    }
    
    updateStatisticsTables() {
        // Update agent counts table
        this.updateAgentCountsTable();
        
        // Update settlements table
        this.updateSettlementsTable();
        
        // Update traversability histogram
        this.updateTraversabilityHistogram();
    }
    
    updateAgentCountsTable() {
        const tbody = document.getElementById('agentCountsBody');
        if (!tbody) return;
        
        // Count agents by type
        const agentCounts = {};
        this.agents.forEach(agent => {
            if (!agent.destroyed && !agent.settled) {
                const type = agent.type || 'unknown';
                agentCounts[type] = (agentCounts[type] || 0) + 1;
            }
        });
        
        // Count lairs
        let lairCount = 0;
        this.hexgrid.hexData.forEach((data, key) => {
            if (data.lair) {
                lairCount++;
            }
        });
        
        // Build table rows
        const rows = [];
        
        // Add agent type rows - show all types, even if 0
        const agentTypes = ['trader', 'gatherer', 'settler', 'explorer', 'merchant', 'monster', 'taxCollector', 'hero'];
        agentTypes.forEach(type => {
            const count = agentCounts[type] || 0;
            rows.push(`<tr><td class="text-light small">${type.charAt(0).toUpperCase() + type.slice(1)}</td><td class="text-light small text-end">${count}</td></tr>`);
        });
        
        // Add lair count
        rows.push(`<tr><td class="text-light small">Lairs</td><td class="text-light small text-end">${lairCount}</td></tr>`);
        
        tbody.innerHTML = rows.join('');
    }
    
    updateSettlementsTable() {
        const tbody = document.getElementById('settlementsBody');
        if (!tbody) return;
        
        const settlements = [];
        
        // Get all settlements (including ruins) and lairs
        this.hexgrid.hexData.forEach((data, key) => {
            const [col, row] = key.split(',').map(Number);
            const colStr = (col + 1).toString().padStart(2, '0');
            const rowStr = (row + 1).toString().padStart(2, '0');
            const hexCode = colStr + rowStr;
            
            // Check for settlements
            if (data.town) {
                const town = typeof data.town === 'object' ? data.town : { size: 'settlement' };
                const size = town.size || 'settlement';
                const isRuin = size === 'ruin';
                
                // For ruins, get preserved wealth from ruin data
                // For active settlements, get wealth from economy system
                let wealth = 0;
                if (isRuin) {
                    const ruinData = data.ruin;
                    wealth = ruinData?.wealth || 0;
                } else {
                    const economyData = this.hexgrid.economySystem?.towns.get(key);
                    wealth = economyData?.wealth || data.wealth || 0;
                }
                
                // Get population from population system (ruins always have 0)
                const popData = this.hexgrid.populationSystem?.towns.get(key);
                const population = isRuin ? 0 : (popData?.population || data.town?.population || 0);
                
                // Capitalize first letter of type
                const type = size.charAt(0).toUpperCase() + size.slice(1);
                
                settlements.push({
                    hexCode,
                    type,
                    wealth,
                    population,
                    isRuin
                });
            }
            
            // Check for lairs
            if (data.lair) {
                settlements.push({
                    hexCode,
                    type: 'Lair',
                    wealth: 0,
                    population: 0,
                    isRuin: false
                });
            }
        });
        
        // Sort by wealth (descending), then by type
        settlements.sort((a, b) => {
            if (b.wealth !== a.wealth) {
                return b.wealth - a.wealth;
            }
            return a.type.localeCompare(b.type);
        });
        
        // Build table rows
        if (settlements.length > 0) {
            const rows = settlements.map(s => {
                const ruinClass = s.isRuin ? ' text-muted' : '';
                return `<tr><td class="text-light small${ruinClass}">${s.hexCode}</td><td class="text-light small${ruinClass}">${s.type}</td><td class="text-light small text-end${ruinClass}">${this.hexgrid.formatNumber(s.wealth)}</td><td class="text-light small text-end${ruinClass}">${s.population}</td></tr>`;
            });
            tbody.innerHTML = rows.join('');
        } else {
            tbody.innerHTML = '<tr><td colspan="4" class="text-muted small text-center">No settlements or lairs</td></tr>';
        }
    }
    
    updateTraversabilityHistogram() {
        const histogramContainer = document.getElementById('traversabilityHistogram');
        if (!histogramContainer) return;
        
        // Collect all traversability values (agent-improved only)
        const traversabilityValues = [];
        this.hexgrid.traversableValues.forEach((value, key) => {
            const agentTraversability = this.hexgrid.getAgentTraversability(key);
            if (agentTraversability > 0) {
                traversabilityValues.push(agentTraversability);
            }
        });
        
        if (traversabilityValues.length === 0) {
            histogramContainer.innerHTML = '<p class="text-muted small text-center mb-0">No traversability data yet</p>';
            return;
        }
        
        // Find min and max for bucket calculation
        const min = Math.min(...traversabilityValues);
        const max = Math.max(...traversabilityValues);
        
        // Create buckets in 5-point increments
        const bucketSize = 5;
        const numBuckets = Math.ceil((max - min) / bucketSize) || 1;
        const buckets = new Array(numBuckets).fill(0);
        const bucketLabels = [];
        
        // Initialize bucket labels
        for (let i = 0; i < numBuckets; i++) {
            const bucketMin = min + (i * bucketSize);
            const bucketMax = bucketMin + bucketSize;
            bucketLabels.push(`${bucketMin.toFixed(0)}-${bucketMax.toFixed(0)}`);
        }
        
        // Count values in each bucket
        traversabilityValues.forEach(value => {
            const bucketIndex = Math.min(
                Math.floor((value - min) / bucketSize),
                numBuckets - 1
            );
            buckets[bucketIndex]++;
        });
        
        // Find max count for scaling
        const maxCount = Math.max(...buckets, 1);
        
        // Create histogram HTML
        let histogramHTML = '<div class="histogram-bars">';
        
        buckets.forEach((count, index) => {
            const percentage = (count / maxCount) * 100;
            const barHeight = Math.max(2, percentage); // Minimum 2px height for visibility
            
            histogramHTML += `
                <div class="histogram-bar-container">
                    <div class="histogram-bar" style="height: ${barHeight}%" title="${count} hexes in range ${bucketLabels[index]}">
                        <span class="histogram-count">${count}</span>
                    </div>
                    <div class="histogram-label">${bucketLabels[index]}</div>
                </div>
            `;
        });
        
        histogramHTML += '</div>';
        
        // Add summary stats
        const totalHexes = traversabilityValues.length;
        const avg = traversabilityValues.reduce((a, b) => a + b, 0) / totalHexes;
        histogramHTML += `
            <div class="histogram-stats mt-2">
                <small class="text-muted">
                    Total: ${totalHexes} hexes | 
                    Min: ${min.toFixed(1)} | 
                    Max: ${max.toFixed(1)} | 
                    Avg: ${avg.toFixed(1)}
                </small>
            </div>
        `;
        
        histogramContainer.innerHTML = histogramHTML;
    }
    
    updateAgentVisuals() {
        // Track existing markers by agent ID
        const existingMarkers = new Map();
        this.hexgrid.hexgrid.querySelectorAll('.agent-marker').forEach(marker => {
            const agentId = marker.dataset.agentId;
            if (agentId) {
                existingMarkers.set(agentId, marker);
            }
        });
        
        // Track which agents are still active
        const activeAgentIds = new Set();
        
        // Add agent markers - show all agents, not just when simulation is running
        // This allows settlers to be visible even before simulation starts
        this.agents.forEach(agent => {
            // Skip settled settlers (they've been removed from simulation)
            if (agent.settled) return;
            
            activeAgentIds.add(agent.id);
            const coordinate = this.hexgrid.getCoordinateFromKey(`${agent.current.col},${agent.current.row}`);
            const hex = this.hexgrid.hexgrid.querySelector(
                `[data-coordinate="${coordinate}"]`
            );
            
            if (hex) {
                let marker = existingMarkers.get(agent.id);
                
                if (marker) {
                    // Marker exists - check if it needs to move to a different hex
                    const currentHex = marker.parentElement;
                    if (currentHex !== hex) {
                        // Agent moved to a different hex - move the marker
                        // The CSS transition will handle the smooth movement
                        hex.appendChild(marker);
                    }
                    // Position will update via CSS transition if needed
                } else {
                    // Create new marker
                    marker = document.createElement('div');
                    marker.className = `agent-marker agent-${agent.type}`;
                    marker.dataset.agentId = agent.id;
                    marker.title = `${agent.type} (${agent.id})`;
                    
                    // Use emoji for settler instead of colored circle
                    if (agent.type === 'settler') {
                        marker.textContent = '👤';
                        marker.style.background = 'transparent';
                        marker.style.border = 'none';
                        marker.style.width = '20px';
                        marker.style.height = '20px';
                        marker.style.fontSize = '16px';
                        marker.style.display = 'flex';
                        marker.style.alignItems = 'center';
                        marker.style.justifyContent = 'center';
                    }
                    
                    // Start with opacity 0 and fade in
                    marker.style.opacity = '0';
                    hex.appendChild(marker);
                    // Trigger fade-in after a brief delay to allow DOM update
                    requestAnimationFrame(() => {
                        marker.style.opacity = '1';
                    });
                }
            }
        });
        
        // Remove markers for agents that no longer exist
        existingMarkers.forEach((marker, agentId) => {
            if (!activeAgentIds.has(agentId)) {
                // Fade out before removing
                marker.style.opacity = '0';
                setTimeout(() => {
                    if (marker.parentElement) {
                        marker.remove();
                    }
                }, 200); // Match transition duration
            }
        });
    }
    
    spawnAgents(types) {
        // Legacy method - now spawns agents per settlement
        const towns = [];
        this.hexgrid.hexData.forEach((data, key) => {
            if (data.town && data.town.size !== 'ruin') {
                const [col, row] = key.split(',').map(Number);
                const town = typeof data.town === 'object' ? data.town : { size: 'settlement' };
                const size = town.size || 'settlement';
                towns.push({ col, row, key, size, data });
            }
        });
        
        if (towns.length === 0) {
            console.warn('spawnAgents: No towns found');
            return;
        }
        
        // Spawn agents for each settlement based on size
        let totalSpawned = 0;
        towns.forEach(town => {
            const spawned = this.spawnAgentsForSettlement(town.key, town);
            totalSpawned += spawned;
        });
        
        console.log(`Spawned ${totalSpawned} agents from ${towns.length} settlements`);
    }
    
    spawnAgentsForSettlement(townKey, town) {
        // Don't spawn agents from ruins
        if (town.size === 'ruin') {
            return 0;
        }
        
        const [col, row] = townKey.split(',').map(Number);
        const townPos = { col, row, key: townKey };
        const size = town.size || 'settlement';
        let spawned = 0;
        
        // Generate random parameters
        const pathDeviation = this.hexgrid.agentParams.pathDeviation.min + 
            Math.random() * (this.hexgrid.agentParams.pathDeviation.max - this.hexgrid.agentParams.pathDeviation.min);
        const settlementLikelihood = this.hexgrid.agentParams.settlementLikelihood.min + 
            Math.random() * (this.hexgrid.agentParams.settlementLikelihood.max - this.hexgrid.agentParams.settlementLikelihood.min);
        
        // Get spawn rates from settings
        const traderSpawnRate = this.hexgrid.agentSpawnRates?.trader || 1;
        const gathererSpawnRate = this.hexgrid.agentSpawnRates?.gatherer || 1;
        const explorerSpawnRate = this.hexgrid.agentSpawnRates?.explorer || 1;
        const merchantSpawnRate = this.hexgrid.agentSpawnRates?.merchant || 1;
        // Spawn agents based on settlement size
        if (size === 'settlement') {
            // Settlements: gatherers and explorers (scaled by spawn rate)
            const gathererCount = Math.max(0, Math.floor(gathererSpawnRate * (1 + Math.random()))); // 1-2x spawn rate
            const explorerCount = Math.random() < 0.5 ? Math.floor(explorerSpawnRate) : 0; // 0-1x spawn rate
            
            for (let i = 0; i < gathererCount; i++) {
                const agentId = `gatherer_${this.tick}_${townKey}_${i}_${Math.random()}`;
                const agent = new GathererAgent(agentId, townPos, {
                    pathDeviation: 0.1 + Math.random() * 0.1, // 0.1-0.2
                    maxCarryCapacity: 2 + Math.floor(Math.random() * 2), // 2-3
                    hexgrid: this.hexgrid
                });
                this.addAgent(agent);
                spawned++;
            }
            
            for (let i = 0; i < explorerCount; i++) {
                const agentId = `explorer_${this.tick}_${townKey}_${i}_${Math.random()}`;
                const agent = new ExplorerAgent(agentId, townPos, {
                    explorationRadius: 5,
                    pathDeviation: 0.5 + Math.random() * 0.2, // 0.5-0.7
                    hexgrid: this.hexgrid
                });
                this.addAgent(agent);
                spawned++;
            }
        } else if (size === 'hamlet' || size === 'town') {
            // Towns: gatherers, traders, explorers (scaled by spawn rate)
            const gathererCount = Math.max(0, Math.floor(gathererSpawnRate * (1 + Math.random()))); // 1-2x spawn rate
            const traderCount = Math.floor(traderSpawnRate); // 1x spawn rate
            const explorerCount = Math.random() < 0.5 ? Math.floor(explorerSpawnRate) : 0; // 0-1x spawn rate
            
            for (let i = 0; i < gathererCount; i++) {
                const agentId = `gatherer_${this.tick}_${townKey}_${i}_${Math.random()}`;
                const agent = new GathererAgent(agentId, townPos, {
                    pathDeviation: 0.1 + Math.random() * 0.1,
                    maxCarryCapacity: 2 + Math.floor(Math.random() * 2),
                    hexgrid: this.hexgrid
                });
                this.addAgent(agent);
                spawned++;
            }
            
            // Spawn traders
            for (let i = 0; i < traderCount; i++) {
                const traderId = `trader_${this.tick}_${townKey}_${i}_${Math.random()}`;
                const trader = new TraderAgent(traderId, townPos, {
                    gold: 100 + Math.random() * 200,
                    cargo: {},
                    pathDeviation: pathDeviation,
                    hexgrid: this.hexgrid
                });
                // Give trader an initial destination so they start moving immediately
                trader.findNewDestination(this.hexgrid);
                this.addAgent(trader);
                spawned++;
            }
            
            for (let i = 0; i < explorerCount; i++) {
                const agentId = `explorer_${this.tick}_${townKey}_${i}_${Math.random()}`;
                const agent = new ExplorerAgent(agentId, townPos, {
                    explorationRadius: 5,
                    pathDeviation: 0.5 + Math.random() * 0.2,
                    hexgrid: this.hexgrid
                });
                this.addAgent(agent);
                spawned++;
            }
            
        } else if (size === 'city') {
            // Cities: gatherers, traders, merchants, explorers (scaled by spawn rate)
            const gathererCount = Math.max(0, Math.floor(gathererSpawnRate * (2 + Math.random()))); // 2-3x spawn rate
            const traderCount = Math.max(0, Math.floor(traderSpawnRate * (1 + Math.random()))); // 1-2x spawn rate
            const merchantCount = Math.floor(merchantSpawnRate); // 1x spawn rate
            const explorerCount = Math.random() < 0.5 ? Math.floor(explorerSpawnRate) : 0; // 0-1x spawn rate
            
            for (let i = 0; i < gathererCount; i++) {
                const agentId = `gatherer_${this.tick}_${townKey}_${i}_${Math.random()}`;
                const agent = new GathererAgent(agentId, townPos, {
                    pathDeviation: 0.1 + Math.random() * 0.1,
                    maxCarryCapacity: 3 + Math.floor(Math.random() * 2) // 3-4
                });
                this.addAgent(agent);
                spawned++;
            }
            
            for (let i = 0; i < traderCount; i++) {
                const traderId = `trader_${this.tick}_${townKey}_${i}_${Math.random()}`;
                const trader = new TraderAgent(traderId, townPos, {
                    gold: 100 + Math.random() * 200,
                    cargo: {},
                    pathDeviation: pathDeviation,
                    hexgrid: this.hexgrid
                });
                // Give trader an initial destination so they start moving immediately
                trader.findNewDestination(this.hexgrid);
                this.addAgent(trader);
                spawned++;
            }
            
            // Spawn merchants
            for (let i = 0; i < merchantCount; i++) {
                const merchantId = `merchant_${this.tick}_${townKey}_${i}_${Math.random()}`;
                const merchant = new MerchantAgent(merchantId, townPos, {
                    wealth: 500 + Math.random() * 500,
                    pathDeviation: pathDeviation,
                    hexgrid: this.hexgrid
                });
                this.addAgent(merchant);
                spawned++;
            }
            
            for (let i = 0; i < explorerCount; i++) {
                const agentId = `explorer_${this.tick}_${townKey}_${i}_${Math.random()}`;
                const agent = new ExplorerAgent(agentId, townPos, {
                    explorationRadius: 5,
                    pathDeviation: 0.5 + Math.random() * 0.2,
                    hexgrid: this.hexgrid
                });
                this.addAgent(agent);
                spawned++;
            }
            
            // Spawn heroes (only cities can spawn heroes)
            const heroSpawnRate = this.hexgrid.agentSpawnRates?.hero || this.hexgrid.agentSpawnRates?.warrior || 1;
            const heroCount = Math.floor(heroSpawnRate); // 1x spawn rate
            for (let i = 0; i < heroCount; i++) {
                // Get city wealth and population
                const economySystem = this.hexgrid.economySystem;
                const townEconData = economySystem?.towns.get(townKey);
                const populationSystem = this.hexgrid.populationSystem;
                const townPopData = populationSystem?.towns.get(townKey);
                const hexData = this.hexgrid.hexData.get(townKey);
                const currentWealth = townEconData?.wealth || hexData?.wealth || 0;
                const currentPopulation = townPopData?.population || hexData?.town?.population || 0;
                
                // Calculate hero cost (50% of wealth and 10% of population)
                const heroCost = Math.floor(currentWealth * 0.5);
                const heroPopulationCost = Math.floor(currentPopulation * 0.1);
                
                if (heroCost > 0 && heroPopulationCost > 0 && townEconData && townPopData) {
                    // Deduct wealth
                    townEconData.wealth = Math.max(0, townEconData.wealth - heroCost);
                    // Deduct population
                    townPopData.population = Math.max(0, townPopData.population - heroPopulationCost);
                    
                    // Sync to hexData
                    if (hexData) {
                        hexData.wealth = townEconData.wealth;
                        if (hexData.town) {
                            hexData.town.population = townPopData.population;
                        }
                    }
                    
                    // Create hero
                    const heroId = `hero_${this.tick}_${townKey}_${i}_${Math.random()}`;
                    const hero = new HeroAgent(heroId, townPos, {
                        heroCost: heroCost,
                        heroPopulationCost: heroPopulationCost,
                        homeSettlement: { key: townKey, col: townPos.col, row: townPos.row },
                        pathDeviation: pathDeviation,
                        hexgrid: this.hexgrid
                    });
                    
                    // Find lair target
                    hero.findLairTarget(this.hexgrid);
                    
                    this.addAgent(hero);
                    spawned++;
                    
                    this.hexgrid.logEvent('hero_spawned', {
                        fromCity: townKey,
                        heroId: heroId,
                        heroCost: heroCost,
                        heroPopulationCost: heroPopulationCost,
                        remainingWealth: townEconData.wealth,
                        remainingPopulation: townPopData.population,
                        tick: this.tick
                    });
                }
            }
        } else if (size === 'keep') {
            // Keeps: gatherers, traders, merchants, tax collector, explorers (scaled by spawn rate)
            const gathererCount = Math.max(0, Math.floor(gathererSpawnRate * (2 + Math.random()))); // 2-3x spawn rate
            const traderCount = Math.max(0, Math.floor(traderSpawnRate * 2)); // 2x spawn rate
            const merchantCount = Math.floor(merchantSpawnRate); // 1x spawn rate
            const explorerCount = Math.random() < 0.5 ? Math.floor(explorerSpawnRate) : 0; // 0-1x spawn rate
            
            for (let i = 0; i < gathererCount; i++) {
                const agentId = `gatherer_${this.tick}_${townKey}_${i}_${Math.random()}`;
                const agent = new GathererAgent(agentId, townPos, {
                    pathDeviation: 0.1 + Math.random() * 0.1,
                    maxCarryCapacity: 3 + Math.floor(Math.random() * 2), // 3-4
                    hexgrid: this.hexgrid
                });
                this.addAgent(agent);
                spawned++;
            }
            
            // Spawn traders
            for (let i = 0; i < traderCount; i++) {
                const traderId = `trader_${this.tick}_${townKey}_${i}_${Math.random()}`;
                const trader = new TraderAgent(traderId, townPos, {
                    gold: 100 + Math.random() * 200,
                    cargo: {},
                    pathDeviation: pathDeviation,
                    hexgrid: this.hexgrid
                });
                trader.findNewDestination(this.hexgrid);
                this.addAgent(trader);
                spawned++;
            }
            
            // Spawn merchants
            for (let i = 0; i < merchantCount; i++) {
                const merchantId = `merchant_${this.tick}_${townKey}_${i}_${Math.random()}`;
                const merchant = new MerchantAgent(merchantId, townPos, {
                    wealth: 500 + Math.random() * 500,
                    pathDeviation: pathDeviation,
                    hexgrid: this.hexgrid
                });
                this.addAgent(merchant);
                spawned++;
            }
            
            // Spawn tax collector if population system exists
            if (this.hexgrid.populationSystem) {
                this.hexgrid.populationSystem.spawnTaxCollector(townKey);
            }
            
            for (let i = 0; i < explorerCount; i++) {
                const agentId = `explorer_${this.tick}_${townKey}_${i}_${Math.random()}`;
                const agent = new ExplorerAgent(agentId, townPos, {
                    explorationRadius: 5,
                    pathDeviation: 0.5 + Math.random() * 0.2,
                    hexgrid: this.hexgrid
                });
                this.addAgent(agent);
                spawned++;
            }
            
        }
        
        return spawned;
    }
    
    selectWealthyDestination(towns, excludeKey) {
        // Select destination based on wealth and size
        const availableTowns = towns.filter(t => t.key !== excludeKey);
        if (availableTowns.length === 0) return towns[0];
        
        const sizeWeights = {
            'settlement': 1,
            'hamlet': 2,
            'town': 4,
            'city': 8,
            'keep': 16
        };
        
        // Calculate attractiveness (wealth * size weight)
        // Only settlements have wealth, so we get it from economy system or hexData.town
        const townsWithAttractiveness = availableTowns.map(town => {
            const hexData = this.hexgrid.hexData.get(town.key);
            // Get wealth from economy system (for settlements) or hexData (if it's a settlement)
            const economyData = this.hexgrid.economySystem?.towns.get(town.key);
            const wealth = (hexData?.town && (economyData?.wealth || hexData.wealth)) || 0;
            const size = hexData?.town?.size || 'settlement';
            const sizeWeight = sizeWeights[size] || 1;
            const attractiveness = (wealth + 50) * sizeWeight; // +50 base to avoid zero
            return { ...town, attractiveness };
        });
        
        // Weight selection by attractiveness
        const totalAttractiveness = townsWithAttractiveness.reduce((sum, t) => sum + t.attractiveness, 0);
        let random = Math.random() * totalAttractiveness;
        let destination = townsWithAttractiveness[0];
        
        for (const town of townsWithAttractiveness) {
            random -= town.attractiveness;
            if (random <= 0) {
                destination = town;
                break;
            }
        }
        
        return destination;
    }
    
    spawnMonsters() {
        // First, increase danger for all active lairs by 1 each iteration
        this.hexgrid.hexData.forEach((data, key) => {
            if (data.lair) {
                const lairData = typeof data.lair === 'object' ? data.lair : {};
                // Skip abandoned lairs
                if (lairData.status === 'abandoned') return;
                
                // Initialize lair data if needed
                if (data.lair === true) {
                    data.lair = { danger: 1, status: 'active' };
                } else if (typeof data.lair === 'object') {
                    if (data.lair.danger === undefined) {
                        data.lair.danger = 1;
                    }
                    if (data.lair.status === undefined) {
                        data.lair.status = 'active';
                    }
                }
                
                // Increase danger by 1 each iteration
                const oldDanger = data.lair.danger || 1;
                data.lair.danger = oldDanger + 1;
                
                // Log danger increase to hex events (only every 10 iterations to avoid spam)
                if (this.tick % 10 === 0) {
                    this.hexgrid.logHexEvent(key, 'lair_danger_increased', {
                        oldDanger: oldDanger,
                        newDanger: data.lair.danger,
                        increase: 1,
                        reason: 'time_passage'
                    });
                }
            }
        });
        
        // Check all active lairs for monster spawning
        // Base spawn rate: 5% per tick
        // Danger increases spawn rate: +0.1% per danger point (capped at 20% max)
        this.hexgrid.hexData.forEach((data, key) => {
            if (data.lair) {
                // Get danger value from lair data
                const lairData = typeof data.lair === 'object' ? data.lair : {};
                // Skip abandoned lairs
                if (lairData.status === 'abandoned') return;
                const danger = lairData.danger || 1;
                
                // Calculate spawn rate using settings
                // Danger bonus: +0.1% per danger point
                const lairSettings = this.hexgrid.settlementSettings?.lair || {};
                const baseRate = lairSettings.baseSpawnRate || 0.15; // 15% base spawn chance (increased from 5%)
                const dangerBonusPerPoint = lairSettings.dangerBonusPerPoint || 0.003; // 0.3% per danger point (increased from 0.1%)
                const maxSpawnRate = lairSettings.maxSpawnRate || 0.75; // Max 75% (increased from 50%)
                const dangerBonus = Math.min(danger * dangerBonusPerPoint, maxSpawnRate - baseRate);
                const spawnRate = Math.min(baseRate + dangerBonus, maxSpawnRate);
                
                if (Math.random() < spawnRate) {
                    const [col, row] = key.split(',').map(Number);
                    const lairPos = { col, row, key };
                    
                    // Find cities (not just any town) - monsters target cities specifically
                    const cities = [];
                    this.hexgrid.hexData.forEach((townData, townKey) => {
                        if (townData.town && townData.town.size !== 'ruin') {
                            const size = townData.town.size || 'settlement';
                            // Only target cities and keeps (larger settlements)
                            if (size === 'city' || size === 'keep') {
                                const [tCol, tRow] = townKey.split(',').map(Number);
                                const distance = Math.abs(tCol - col) + Math.abs(tRow - row);
                                cities.push({ col: tCol, row: tRow, key: townKey, distance });
                            }
                        }
                    });
                    
                    if (cities.length > 0) {
                        // Find nearest city
                        cities.sort((a, b) => a.distance - b.distance);
                        const target = cities[0];
                        
                        const monster = new MonsterAgent(
                            `monster_${this.tick}_${key}_${Math.random()}`,
                            lairPos,
                            { 
                                homeLair: lairPos,
                                hexgrid: this.hexgrid
                            }
                        );
                        
                        monster.setGoal(target, this.hexgrid);
                        this.addAgent(monster);
                        
                        this.hexgrid.logEvent('monster_spawned', {
                            lair: key,
                            danger: danger,
                            spawnRate: (spawnRate * 100).toFixed(2) + '%',
                            destination: target.key,
                            tick: this.tick
                        });
                        
                        // Log to hex events
                        this.hexgrid.logHexEvent(key, 'monster_spawned', {
                            danger: danger,
                            spawnRate: (spawnRate * 100).toFixed(2) + '%',
                            destination: target.key,
                            monsterId: monster.id
                        });
                    }
                }
            }
        });
        
        // Check ruins for monster lair spawning
        const ruinSettings = this.hexgrid.settlementSettings?.ruin || {};
        const spawnLairChance = ruinSettings.spawnLairChance || 0.005;
        this.hexgrid.hexData.forEach((data, key) => {
            if (data.town && data.town.size === 'ruin' && !data.lair && Math.random() < spawnLairChance) {
                // Spawn a monster lair at this ruin (starts with danger 1)
                if (!data.lair) {
                    data.lair = { danger: 1, status: 'active' };
                    this.hexgrid.updateHexVisuals(key);
                    this.hexgrid.logEvent('monster_lair_spawned_at_ruin', {
                        location: key,
                        tick: this.tick
                    });
                    
                    // Log to hex events
                    this.hexgrid.logHexEvent(key, 'lair_founded', {
                        reason: 'spawned_at_ruin',
                        danger: 1,
                        status: 'active'
                    });
                }
            }
        });
        
        // Check abandoned lairs for reversion to active (reduced from 10% to 2% chance per tick)
        this.hexgrid.hexData.forEach((data, key) => {
            if (data.lair) {
                const lairData = typeof data.lair === 'object' ? data.lair : {};
                if (lairData.status === 'abandoned' && Math.random() < 0.02) {
                    // Check if lair is within 2 hexes of any city or keep
                    const [lairCol, lairRow] = key.split(',').map(Number);
                    let tooCloseToCity = false;
                    
                    this.hexgrid.hexData.forEach((settlementData, settlementKey) => {
                        if (settlementData.town && settlementData.town.size !== 'ruin') {
                            const size = settlementData.town.size || 'settlement';
                            if (size === 'city' || size === 'keep') {
                                const [settlementCol, settlementRow] = settlementKey.split(',').map(Number);
                                const distance = Math.abs(lairCol - settlementCol) + Math.abs(lairRow - settlementRow);
                                if (distance <= 2) {
                                    tooCloseToCity = true;
                                }
                            }
                        }
                    });
                    
                    // Only reactivate if not too close to a city or keep
                    if (!tooCloseToCity) {
                        // Revert to active lair with danger 1
                        data.lair = { danger: 1, status: 'active' };
                        this.hexgrid.updateHexVisuals(key);
                        this.hexgrid.logEvent('lair_reactivated', {
                            lair: key,
                            tick: this.tick
                        });
                        
                        // Log to hex events
                        this.hexgrid.logHexEvent(key, 'lair_reactivated', {
                            oldStatus: 'abandoned',
                            newStatus: 'active',
                            danger: 1
                        });
                    }
                }
            }
        });
        
        // Check if there are any non-abandoned lairs on the map
        let hasNonAbandonedLair = false;
        this.hexgrid.hexData.forEach((data, key) => {
            if (data.lair) {
                const lairData = typeof data.lair === 'object' ? data.lair : {};
                // Check if lair is non-abandoned
                if (data.lair === true || lairData.status !== 'abandoned' || lairData.status === undefined) {
                    hasNonAbandonedLair = true;
                }
            }
        });
        
        // If no non-abandoned lairs exist, spawn one on a random land hex
        if (!hasNonAbandonedLair) {
            const landHexes = [];
            
            // Collect all land hexes that don't have a town or lair
            for (let col = 0; col < this.hexgrid.width; col++) {
                for (let row = 0; row < this.hexgrid.height; row++) {
                    const key = `${col},${row}`;
                    const terrain = this.hexgrid.terrainData.get(key);
                    const hexData = this.hexgrid.hexData.get(key);
                    
                    // Skip if no terrain data
                    if (!terrain) continue;
                    
                    // Skip water hexes
                    const waterTypes = ['Ocean', 'Deep Ocean', 'Coast'];
                    if (waterTypes.includes(terrain.type)) continue;
                    
                    // Skip if already has a town or lair
                    if (hexData && (hexData.town || hexData.lair)) continue;
                    
                    // This is a valid land hex for spawning a lair
                    landHexes.push({ col, row, key });
                }
            }
            
            // If we found valid land hexes, spawn a lair on a random one
            if (landHexes.length > 0) {
                const randomHex = landHexes[Math.floor(Math.random() * landHexes.length)];
                const hexData = this.hexgrid.hexData.get(randomHex.key) || {};
                
                // Create lair
                hexData.lair = { danger: 1, status: 'active' };
                this.hexgrid.hexData.set(randomHex.key, hexData);
                this.hexgrid.updateHexVisuals(randomHex.key);
                
                this.hexgrid.logEvent('lair_spawned_no_non_abandoned_lairs', {
                    location: randomHex.key,
                    tick: this.tick
                });
                
                // Log to hex events
                this.hexgrid.logHexEvent(randomHex.key, 'lair_founded', {
                    reason: 'spawned_no_non_abandoned_lairs',
                    danger: 1,
                    status: 'active'
                });
            }
        }
    }
    
    clear() {
        this.agents = [];
        this.tick = 0;
    }
    
    detectLandMasses() {
        // Use flood fill to find connected components of land hexes
        const visited = new Set();
        const landMasses = [];
        const waterTypes = ['Ocean', 'Deep Ocean', 'Coast'];
        
        for (let col = 0; col < this.hexgrid.width; col++) {
            for (let row = 0; row < this.hexgrid.height; row++) {
                const key = `${col},${row}`;
                if (visited.has(key)) continue;
                
                const terrain = this.hexgrid.terrainData.get(key);
                if (!terrain || waterTypes.includes(terrain.type)) continue;
                
                // Found a land hex - flood fill to find all connected land hexes
                const landMass = this.floodFillLandMass(col, row, visited, waterTypes);
                if (landMass.length > 0) {
                    landMasses.push(landMass);
                }
            }
        }
        
        return landMasses;
    }
    
    floodFillLandMass(startCol, startRow, visited, waterTypes) {
        const landMass = [];
        const queue = [{ col: startCol, row: startRow }];
        const massVisited = new Set();
        
        while (queue.length > 0) {
            const current = queue.shift();
            const key = `${current.col},${current.row}`;
            
            if (visited.has(key) || massVisited.has(key)) continue;
            if (current.col < 0 || current.col >= this.hexgrid.width ||
                current.row < 0 || current.row >= this.hexgrid.height) continue;
            
            const terrain = this.hexgrid.terrainData.get(key);
            if (!terrain || waterTypes.includes(terrain.type)) continue;
            
            visited.add(key);
            massVisited.add(key);
            landMass.push({ col: current.col, row: current.row, key });
            
            // Add neighbors to queue
            const neighbors = this.hexgrid.getNeighbors(current.col, current.row);
            neighbors.forEach(neighbor => {
                if (neighbor.col >= 0 && neighbor.col < this.hexgrid.width &&
                    neighbor.row >= 0 && neighbor.row < this.hexgrid.height) {
                    queue.push(neighbor);
                }
            });
        }
        
        return landMass;
    }
    
    findCoastHexes(landMass) {
        // Find hexes that are adjacent to water (coast hexes)
        const coastHexes = [];
        const waterTypes = ['Ocean', 'Deep Ocean'];
        
        for (const landHex of landMass) {
            const neighbors = this.hexgrid.getNeighbors(landHex.col, landHex.row);
            for (const neighbor of neighbors) {
                if (neighbor.col < 0 || neighbor.col >= this.hexgrid.width ||
                    neighbor.row < 0 || neighbor.row >= this.hexgrid.height) continue;
                
                const neighborKey = `${neighbor.col},${neighbor.row}`;
                const terrain = this.hexgrid.terrainData.get(neighborKey);
                
                // Check if this land hex is adjacent to water (making it a coast hex)
                if (terrain && (terrain.type === 'Coast' || waterTypes.includes(terrain.type))) {
                    // Check if we already have this coast hex
                    const existing = coastHexes.find(c => c.key === landHex.key);
                    if (!existing) {
                        coastHexes.push(landHex);
                    }
                    break; // Found water adjacent, this is a coast hex
                }
            }
        }
        
        return coastHexes;
    }
    
    createSeaRoutesBetweenLandMasses() {
        // Detect separate land masses (islands/continents)
        const landMasses = this.detectLandMasses();
        
        // If we have 2+ land masses, create sea routes between them
        if (landMasses.length >= 2) {
            // Find closest coast hexes between each pair of land masses
            for (let i = 0; i < landMasses.length; i++) {
                for (let j = i + 1; j < landMasses.length; j++) {
                    const mass1 = landMasses[i];
                    const mass2 = landMasses[j];
                    
                    // Find closest coast hexes between these two land masses
                    const route = this.findClosestCoastRoute(mass1, mass2);
                    
                    if (route) {
                        // Create sea route between these coast hexes
                        this.createSeaRoute(route.from, route.to);
                    }
                }
            }
        }
    }
    
    findClosestCoastRoute(mass1, mass2) {
        // Find all coast hexes for each land mass
        const coast1 = this.findCoastHexes(mass1);
        const coast2 = this.findCoastHexes(mass2);
        
        if (coast1.length === 0 || coast2.length === 0) return null;
        
        // Find closest pair of coast hexes
        let minDistance = Infinity;
        let closestPair = null;
        
        for (const c1 of coast1) {
            for (const c2 of coast2) {
                const distance = Math.abs(c1.col - c2.col) + Math.abs(c1.row - c2.row);
                if (distance < minDistance) {
                    minDistance = distance;
                    closestPair = { from: c1, to: c2, distance };
                }
            }
        }
        
        return closestPair;
    }
    
    createSeaRoute(fromCoast, toCoast) {
        // Check if route already exists
        const routeKey = `${fromCoast.key}-${toCoast.key}`;
        const reverseRouteKey = `${toCoast.key}-${fromCoast.key}`;
        
        // Store sea routes in hexgrid (we can use a Set or Map)
        if (!this.hexgrid.seaRoutes) {
            this.hexgrid.seaRoutes = new Set();
        }
        
        if (this.hexgrid.seaRoutes.has(routeKey) || this.hexgrid.seaRoutes.has(reverseRouteKey)) {
            return; // Route already exists
        }
        
        // Use pathfinding to create a sea route through water
        const path = this.findSeaPath(fromCoast, toCoast);
        
        if (path && path.length > 0) {
            // Mark the route as existing
            this.hexgrid.seaRoutes.add(routeKey);
            
            // Create roads/trails along the sea route (water hexes)
            const currentTick = this.hexgrid.eventLogger.currentTick || 0;
            for (const hex of path) {
                const hexKey = `${hex.col},${hex.row}`;
                // Initialize road for sea route (will show as a trail/road even in water)
                this.hexgrid.initializeRoad(hexKey, currentTick);
                
                // Increase traversability significantly for sea routes
                const baseValue = this.hexgrid.baseTraversabilityValues.get(hexKey) || 3;
                const currentValue = this.hexgrid.traversableValues.get(hexKey) || baseValue;
                // Set high traversability for established sea routes
                this.hexgrid.traversableValues.set(hexKey, Math.max(currentValue, 20));
            }
            
            this.hexgrid.logEvent('sea_route_created', {
                from: fromCoast.key,
                to: toCoast.key,
                pathLength: path.length,
                tick: this.tick
            });
            
            // Log to hex events for both endpoints
            this.hexgrid.logHexEvent(fromCoast.key, 'sea_route_created', {
                to: toCoast.key,
                pathLength: path.length
            });
            
            this.hexgrid.logHexEvent(toCoast.key, 'sea_route_created', {
                from: fromCoast.key,
                pathLength: path.length
            });
        }
    }
    
    findSeaPath(from, to) {
        // Use A* pathfinding through water to find the best sea route
        const start = { col: from.col, row: from.row };
        const goal = { col: to.col, row: to.row };
        
        const openSet = [start];
        const cameFrom = new Map();
        const gScore = new Map();
        const fScore = new Map();
        const closedSet = new Set();
        
        const startKey = `${start.col},${start.row}`;
        const goalKey = `${goal.col},${goal.row}`;
        
        gScore.set(startKey, 0);
        fScore.set(startKey, this.hexgrid.heuristic(start, goal));
        
        while (openSet.length > 0) {
            // Find node with lowest fScore
            let current = openSet[0];
            let currentKey = `${current.col},${current.row}`;
            let lowestF = fScore.get(currentKey) || Infinity;
            
            for (const node of openSet) {
                const key = `${node.col},${node.row}`;
                const f = fScore.get(key) || Infinity;
                if (f < lowestF) {
                    current = node;
                    currentKey = key;
                    lowestF = f;
                }
            }
            
            if (currentKey === goalKey) {
                // Reconstruct path
                const path = [];
                let node = goal;
                while (node) {
                    path.unshift(node);
                    const nodeKey = `${node.col},${node.row}`;
                    node = cameFrom.get(nodeKey);
                }
                return path;
            }
            
            // Remove current from openSet and add to closedSet
            const currentIndex = openSet.findIndex(n => `${n.col},${n.row}` === currentKey);
            openSet.splice(currentIndex, 1);
            closedSet.add(currentKey);
            
            // Check neighbors
            const neighbors = this.hexgrid.getNeighbors(current.col, current.row);
            for (const neighbor of neighbors) {
                const neighborKey = `${neighbor.col},${neighbor.row}`;
                
                // Skip if out of bounds or already in closed set
                if (neighbor.col < 0 || neighbor.col >= this.hexgrid.width ||
                    neighbor.row < 0 || neighbor.row >= this.hexgrid.height ||
                    closedSet.has(neighborKey)) {
                    continue;
                }
                
                // Prefer water hexes for sea routes (but allow coast as well)
                const terrain = this.hexgrid.terrainData.get(neighborKey);
                const terrainType = terrain?.type || '';
                const waterTypes = ['Ocean', 'Deep Ocean', 'Coast'];
                
                // Calculate cost - prefer water, but allow any terrain
                let terrainCost = 1.0;
                if (waterTypes.includes(terrainType)) {
                    // Water is preferred for sea routes
                    if (terrainType === 'Coast') {
                        terrainCost = 1.0; // Coast is easy
                    } else if (terrainType === 'Ocean') {
                        terrainCost = 2.0; // Ocean is moderate
                    } else if (terrainType === 'Deep Ocean') {
                        terrainCost = 3.0; // Deep Ocean is harder
                    }
                } else {
                    // Land hexes are more expensive but allowed (for connecting through small islands)
                    terrainCost = 5.0;
                }
                
                // Calculate tentative gScore
                const tentativeG = (gScore.get(currentKey) || 0) + terrainCost;
                
                if (!gScore.has(neighborKey) || tentativeG < gScore.get(neighborKey)) {
                    cameFrom.set(neighborKey, current);
                    gScore.set(neighborKey, tentativeG);
                    fScore.set(neighborKey, tentativeG + this.hexgrid.heuristic(neighbor, goal));
                    
                    if (!openSet.find(n => `${n.col},${n.row}` === neighborKey)) {
                        openSet.push(neighbor);
                    }
                }
            }
        }
        
        return null; // No path found
    }
    
    checkAndSpawnLoneSettlementSettler() {
        // Count active settlements (not ruins)
        const activeSettlements = [];
        this.hexgrid.hexData.forEach((data, key) => {
            if (data.town && data.town.size !== 'ruin') {
                const [col, row] = key.split(',').map(Number);
                activeSettlements.push({ key, col, row });
            }
        });
        
        // Check if there are any active settlers
        const hasActiveSettlers = this.agents.some(agent => agent.type === 'settler' && !agent.settled);
        
        // If there are less than 3 settlements AND no active settlers, spawn a settler on a coast at least 5 hexes away
        if (activeSettlements.length < 3 && !hasActiveSettlers) {
            const coastHexes = [];
            
            // Find all coast hexes
            for (let col = 0; col < this.hexgrid.width; col++) {
                for (let row = 0; row < this.hexgrid.height; row++) {
                    const key = `${col},${row}`;
                    const terrain = this.hexgrid.terrainData.get(key);
                    const hexData = this.hexgrid.hexData.get(key);
                    
                    // Must be a coast hex
                    if (!terrain || terrain.type !== 'Coast') continue;
                    
                    // Must not have a settlement or lair
                    if (hexData && (hexData.town || hexData.lair)) continue;
                    
                    // If there are existing settlements, must be at least 5 hexes away from all of them
                    if (activeSettlements.length > 0) {
                        let tooClose = false;
                        for (const settlement of activeSettlements) {
                            const distance = Math.abs(col - settlement.col) + Math.abs(row - settlement.row);
                            if (distance < 5) {
                                tooClose = true;
                                break;
                            }
                        }
                        if (tooClose) continue;
                    }
                    
                    // Valid coast hex
                    coastHexes.push({ col, row, key });
                }
            }
            
            // If we found coast hexes, spawn a settler at a random one
            if (coastHexes.length > 0) {
                const targetHex = coastHexes[Math.floor(Math.random() * coastHexes.length)];
                const settlerPos = { col: targetHex.col, row: targetHex.row, key: targetHex.key };
                
                const settlerId = `settler_lone_${this.tick}_${Math.random()}`;
                const settler = new SettlerAgent(settlerId, settlerPos, {
                    population: 10,
                    hexgrid: this.hexgrid
                });
                
                this.addAgent(settler);
                
                // Give settler a goal to start exploring
                settler.findBestLocation(this.hexgrid);
                
                const fromSettlement = activeSettlements.length > 0 ? activeSettlements[0].key : 'none';
                this.hexgrid.logEvent('settler_spawned_lone_settlement', {
                    fromSettlement: fromSettlement,
                    spawnLocation: targetHex.key,
                    settlementCount: activeSettlements.length,
                    tick: this.tick
                });
            }
        }
    }
    
    depleteResources() {
        // Natural resource depletion over time (even without gathering)
        // Some resources deplete faster than others
        const depletionRates = {
            'fish': 0.5,    // Fish replenish slowly (0.5% per 50 ticks)
            'timber': 2.0,  // Trees grow back slowly (2% per 50 ticks)
            'coal': 0.1,    // Coal doesn't regenerate (0.1% per 50 ticks - very slow)
            'gold': 0.1     // Gold doesn't regenerate (0.1% per 50 ticks - very slow)
        };
        
        this.hexgrid.hexData.forEach((data, key) => {
            if (data.resource && data.resourceQuantity !== undefined) {
                const resourceType = data.resource;
                const depletionRate = depletionRates[resourceType] || 1.0;
                
                // Deplete a small percentage of remaining quantity
                const currentQuantity = data.resourceQuantity || 0;
                if (currentQuantity > 0) {
                    const depletion = Math.max(1, Math.floor(currentQuantity * (depletionRate / 100)));
                    data.resourceQuantity = Math.max(0, currentQuantity - depletion);
                    
                    // If fully depleted, remove resource
                    if (data.resourceQuantity <= 0) {
                        delete data.resource;
                        delete data.resourceValue;
                        delete data.resourceQuantity;
                        
                        // Update visual
                        const [col, row] = key.split(',').map(Number);
                        const coordinate = (col + 1).toString().padStart(2, '0') + (row + 1).toString().padStart(2, '0');
                        const hex = this.hexgrid.hexgrid.querySelector(`[data-coordinate="${coordinate}"]`);
                        if (hex) {
                            hex.classList.remove('has-resource-fish', 'has-resource-gold', 'has-resource-timber', 'has-resource-coal');
                        }
                    }
                }
            }
        });
    }
}

// ============================================================================
// MAIN HEXGRID CONFIGURATOR CLASS
// ============================================================================

export class HexgridConfigurator {
    constructor() {
        this.width = 15;
        this.height = 10;
        this.hexSize = 50;
        this.gap = 2;
        
        // Spacing multipliers (adjustable via UI)
        this.aspectRatio = 1.1547; // width/height ratio (optimized for seamless tiling)
        this.horizontalSpacing = 0.75; // multiplier for horizontal spacing
        this.verticalSpacing = 0.971; // multiplier for vertical spacing
        this.oddColumnOffset = 0.48; // multiplier for odd column vertical offset
        this.offsetRelativeToSpacing = false; // if true, offset is relative to vertical spacing, not height
        this.showLabels = true; // whether to show coordinate labels
        this.showResourceIcons = true; // whether to show resource icons
        this.showSettlementIcons = true; // whether to show settlement icons
        this.showValueOverlay = false; // whether to show value-based coloring overlay
        this.showTraversabilityOverlay = false; // whether to show traversability-based coloring overlay
        
        // Terrain system
        // Color-blind friendly terrain palette
        // Maximized contrast for readability between all terrain types and features
        // Default stops: -1.00, -0.83, -0.24, -0.12, 0.40, 0.67, 1.00
        this.terrainRules = [
            { name: 'Deep Ocean', min: -1, max: -0.83, color: '#0a1a2a' }, // Very dark blue (almost black)
            { name: 'Ocean', min: -0.83, max: -0.24, color: '#1a3a5a' }, // Dark blue
            { name: 'Coast', min: -0.24, max: -0.12, color: '#d4b896' }, // Light sand/tan
            { name: 'Plains', min: -0.12, max: 0.40, color: '#f5e6d3' }, // Pale yellow/cream
            { name: 'Hills', min: 0.40, max: 0.67, color: '#8b7355' }, // Brown/tan (distinct from green forests)
            { name: 'Mountains', min: 0.67, max: 1, color: '#7a7a7a' } // Medium grey (lighter than swamps)
        ];
        this.noise = null;
        this.noiseScale = 0.1;
        this.noiseIntensity = 1.0;
        this.noiseSeed = Math.floor(Math.random() * 1000000);
        this.noiseOffsetX = 0;
        this.noiseOffsetY = 0;
        this.terrainData = new Map(); // Store terrain data for each hex
        this.hexData = new Map(); // Store custom data for each hex (towns, etc.)
        this.placementMode = null; // 'town', 'forest', 'swamp', etc.
        this.selectedHex = null; // Currently selected hex for editing
        this.forestMaxElevation = 0.3; // Forest stops above this elevation
        this.swampMinElevation = -0.2; // Swamp stops below this elevation
        this.swampMaxElevation = 0.1; // Swamp stops above this elevation
        this.undoStack = []; // Stack to track placement operations for undo
        
        // Growth parameters
        this.forestDecayRate = 0.1; // How much growth strength decreases per step
        this.forestMountainPenalty = 0.5; // Extra decay when crossing mountains
        this.forestInitialStrength = 1.0; // Starting growth strength
        this.forestMinStrength = 0.1; // Minimum strength to continue growing
        
        this.swampDecayRate = 0.15; // How much growth strength decreases per step
        this.swampMountainPenalty = 0.6; // Extra decay when crossing mountains
        this.swampInitialStrength = 1.0; // Starting growth strength
        this.swampMinStrength = 0.1; // Minimum strength to continue growing
        this.roads = new Map(); // Store road paths: "town1key-town2key" -> [path array]
        
        // Simulation properties
        this.traversableValues = new Map(); // Store traversable values for each hex (key: "col,row", value: number)
        this.baseTraversabilityValues = new Map(); // Store base traversability values (terrain-based, never changes)
        this.maxTraversabilityValue = 100; // Maximum traversability value (cap for agent improvements)
        this.resourceRoutes = new Map(); // Store resource routes: resourceKey -> [path hex keys]
        this.simulationRunning = false;
        
        // Helper function to log events to hex data
        this.logHexEvent = (key, eventType, data) => {
            const hexData = this.hexData.get(key);
            if (!hexData) {
                this.hexData.set(key, { events: [] });
            }
            const targetHexData = this.hexData.get(key);
            if (!targetHexData.events) {
                targetHexData.events = [];
            }
            
            const event = {
                type: eventType,
                iteration: this.eventLogger?.currentTick || 0,
                ...data
            };
            
            targetHexData.events.push(event);
            
            // Keep only last 50 events per hex to prevent memory bloat
            if (targetHexData.events.length > 50) {
                targetHexData.events = targetHexData.events.slice(-50);
            }
        };
        this.simulationPaused = false;
        this.simulationIteration = 0;
        this.simulationMaxIterations = 350;
        this.simulationAgentsPerIteration = 5;
        this.simulationAnimationSpeed = 50;
        this.simulationRoadThreshold = 10;
        this.simulationDecayRate = 0.05; // 5x faster decay (5% per tick)
        this.roadCleanupFloor = 5; // Minimum traversability for roads to exist (cleanup threshold)
        this.trailThreshold = 8; // Agent traversability needed to create a trail
        this.roadThreshold = 20; // Traversability needed to upgrade trail to road
        this.highwayThreshold = 50; // Traversability needed to upgrade road to highway
        this.simulationAgents = []; // Active agents (legacy)
        this.simulationAnimationFrame = null;
        this.seaRoutes = new Set(); // Track created sea routes to avoid duplicates
        
        // New simulation system (bare bones)
        this.eventLogger = new EventLogger();
        this.simulationManager = new SimulationManager(this);
        
        // Initialize economy and population systems
        this.economySystem = new EconomySystem(this);
        this.populationSystem = new PopulationSystem(this);
        
        // Register systems with simulation manager
        this.simulationManager.registerSystem(this.economySystem);
        this.simulationManager.registerSystem(this.populationSystem);
        
        // Agent type configuration
        this.enabledAgentTypes = ['trader', 'settler', 'explorer', 'merchant'];
        this.agentsPerType = {
            trader: 2,
            settler: 1,
            explorer: 1,
            merchant: 1
        };
        
        // Agent behavior parameters (min/max ranges for randomization)
        this.agentParams = {
            pathDeviation: { min: 0.1, max: 0.5 }, // Willingness to go off optimal path (0-1)
            settlementLikelihood: { min: 0.05, max: 0.3 } // Likelihood to establish settlement (0-1)
        };
        
        // Agent-specific settings (configurable from Settings tab)
        this.agentSettings = {
            trader: {
                pathDeviation: 0.1,
                returnHomeChance: 0.15,
                traversabilityIncrement: 3
            },
            settler: {
                pathDeviation: 0.15,
                maxMoves: 20,
                minDistanceFromSettlements: 2,
                searchRadius: 8
            },
            gatherer: {
                pathDeviation: 0.15,
                maxCarryCapacity: 3,
                traversabilityIncrement: 0.1
            },
            explorer: {
                pathDeviation: 0.5,
                explorationRadius: 5,
                resourceDiscoveryChance: 0.05
            },
            merchant: {
                pathDeviation: 0.1,
                initialWealth: 500
            },
            monster: {
                pathDeviation: 0.1,
                maxMovesBeforeSettle: 20
            },
            taxcollector: {
                pathDeviation: 0.2,
                taxRate: 0.1
            }
        };
        
        // Agent spawn rates (how many agents spawn when settlements evolve)
        this.agentSpawnRates = {
            trader: 1,
            gatherer: 1,
            explorer: 1,
            merchant: 1,
            hero: 1
        };
        
        // Settlement/Lair settings
        this.settlementSettings = {
            city: {
                settlerSpawnChance: 0.15,
                settlerSpawnInterval: 50
            },
            keep: {
                settlerSpawnChance: 0.3,
                settlerSpawnInterval: 50
            },
            ruin: {
                convertToLairChance: 0.03,
                spawnLairChance: 0.005
            },
            lair: {
                baseSpawnRate: 0.05, // 5% base spawn chance
                dangerBonusPerPoint: 0.001,
                maxSpawnRate: 0.20
            }
        };
        
        // Resource configuration
        this.resourceConfig = {
            fish: { likelihood: 0.3, value: 10 },
            gold: { likelihood: 0.25, value: 100 },
            timber: { likelihood: 0.35, value: 15 },
            coal: { likelihood: 0.2, value: 25 }
        };
        
        this.scale = 1;
        this.panX = 0;
        this.panY = 0;
        
        this.isPanning = false;
        this.startPanX = 0;
        this.startPanY = 0;
        this.startMouseX = 0;
        this.startMouseY = 0;
        
        this.hexgrid = document.getElementById('hexgrid');
        this.container = document.getElementById('hexgridContainer');
        this.viewport = document.querySelector('.viewport-container');
        
        // Create ticker layer for wealth and population tickers (separate from hexes to avoid clipping)
        this.tickerLayer = document.createElement('div');
        this.tickerLayer.className = 'ticker-layer';
        if (this.container) {
            this.container.appendChild(this.tickerLayer);
        }
        
        if (!this.hexgrid) {
            console.error('Hexgrid element not found in DOM!');
        }
        if (!this.container) {
            console.error('Hexgrid container not found in DOM!');
        }
        if (!this.viewport) {
            console.error('Viewport not found in DOM!');
        }
        
        console.log('HexgridConfigurator initialized');
        console.log('Terrain rules:', this.terrainRules?.length || 0);
        
        this.init();
    }
    
    init() {
        this.setupControls();
        this.setupToolbar();
        this.setupTabs();
        this.setupTerrainSystem();
        this.setupPlacementSystem();
        this.setupJsonEditor();
        this.setupResources();
        this.setupSimulation();
        this.setupPanZoom();
        this.generateGrid();
        this.handleResize();
        
        // Automatically generate terrain and resources on page load
        setTimeout(() => {
            console.log('Auto-generating terrain on page load...');
            this.generateTerrain();
            // Generate resources after terrain is created
            // Note: generateTerrain() already calls generateResources(), but we call it again
            // to ensure it runs even if terrain generation had issues
            setTimeout(() => {
                console.log('Auto-generating resources on page load...');
                this.generateResources();
            }, 150);
        }, 200);
        
        window.addEventListener('resize', () => this.handleResize());
    }
    
    setupTabs() {
        // Bootstrap handles tab switching, but we need to sync our custom tab buttons
        const tabButtons = document.querySelectorAll('[data-bs-toggle="tab"]');
        
        tabButtons.forEach(button => {
            button.addEventListener('shown.bs.tab', (e) => {
                // Tab switching is handled by Bootstrap
                // This event fires after the tab is shown
            });
        });
    }
    
    setupControls() {
        const widthInput = document.getElementById('width');
        const heightInput = document.getElementById('height');
        const hexSizeInput = document.getElementById('hexSize');
        const hexSizeValue = document.getElementById('hexSizeValue');
        const aspectRatioInput = document.getElementById('aspectRatio');
        const horizontalSpacingInput = document.getElementById('horizontalSpacing');
        const verticalSpacingInput = document.getElementById('verticalSpacing');
        const oddColumnOffsetInput = document.getElementById('oddColumnOffset');
        const offsetRelativeCheckbox = document.getElementById('offsetRelativeToSpacing');
        const resetViewBtn = document.getElementById('resetView');
        const copyValuesBtn = document.getElementById('copyValues');
        
        widthInput.addEventListener('input', (e) => {
            this.width = parseInt(e.target.value) || 1;
            this.generateGrid();
        });
        
        heightInput.addEventListener('input', (e) => {
            this.height = parseInt(e.target.value) || 1;
            this.generateGrid();
        });
        
        hexSizeInput.addEventListener('input', (e) => {
            this.hexSize = parseInt(e.target.value);
            hexSizeValue.textContent = `${this.hexSize}px`;
            this.generateGrid();
        });
        
        aspectRatioInput.addEventListener('input', (e) => {
            this.aspectRatio = parseFloat(e.target.value) || 1.155;
            this.generateGrid();
        });
        
        horizontalSpacingInput.addEventListener('input', (e) => {
            this.horizontalSpacing = parseFloat(e.target.value) || 0.75;
            this.generateGrid();
        });
        
        verticalSpacingInput.addEventListener('input', (e) => {
            this.verticalSpacing = parseFloat(e.target.value) || 1.0;
            this.generateGrid();
        });
        
        oddColumnOffsetInput.addEventListener('input', (e) => {
            this.oddColumnOffset = parseFloat(e.target.value) || 0.5;
            this.generateGrid();
        });
        
        offsetRelativeCheckbox.addEventListener('change', (e) => {
            this.offsetRelativeToSpacing = e.target.checked;
            this.generateGrid();
        });
        
        resetViewBtn.addEventListener('click', () => {
            this.resetView();
        });
        
        copyValuesBtn.addEventListener('click', () => {
            const values = {
                aspectRatio: this.aspectRatio,
                horizontalSpacing: this.horizontalSpacing,
                verticalSpacing: this.verticalSpacing,
                oddColumnOffset: this.oddColumnOffset
            };
            const text = JSON.stringify(values, null, 2);
            navigator.clipboard.writeText(text).then(() => {
                copyValuesBtn.textContent = 'Copied!';
                setTimeout(() => {
                    copyValuesBtn.textContent = 'Copy Values';
                }, 2000);
            }).catch(() => {
                // Fallback: show in alert
                alert('Values:\n' + text);
            });
        });
    }
    
    setupToolbar() {
        const showLabelsCheckbox = document.getElementById('showLabels');
        
        showLabelsCheckbox.addEventListener('change', (e) => {
            this.showLabels = e.target.checked;
            this.updateLabelVisibility();
        });
        
        const showResourceIconsCheckbox = document.getElementById('showResourceIcons');
        if (showResourceIconsCheckbox) {
            showResourceIconsCheckbox.checked = this.showResourceIcons;
            showResourceIconsCheckbox.addEventListener('change', (e) => {
                this.showResourceIcons = e.target.checked;
                this.updateResourceIconVisibility();
            });
        }
        
        const showSettlementIconsCheckbox = document.getElementById('showSettlementIcons');
        if (showSettlementIconsCheckbox) {
            showSettlementIconsCheckbox.checked = this.showSettlementIcons;
            showSettlementIconsCheckbox.addEventListener('change', (e) => {
                this.showSettlementIcons = e.target.checked;
                this.updateSettlementIconVisibility();
            });
        }
        
        const showValueOverlayCheckbox = document.getElementById('showValueOverlay');
        if (showValueOverlayCheckbox) {
            showValueOverlayCheckbox.addEventListener('change', (e) => {
                this.showValueOverlay = e.target.checked;
                this.updateValueVisualization();
            });
        }
        
        const showTraversabilityOverlayCheckbox = document.getElementById('showTraversabilityOverlay');
        if (showTraversabilityOverlayCheckbox) {
            showTraversabilityOverlayCheckbox.addEventListener('change', (e) => {
                this.showTraversabilityOverlay = e.target.checked;
                this.updateTraversabilityVisualization();
            });
        }
        
        // Initialize icon visibility on page load
        this.updateResourceIconVisibility();
        this.updateSettlementIconVisibility();
        
        // Ensure settlement icons are visible by default (remove hide class if needed)
        if (this.showSettlementIcons) {
            const hexes = this.hexgrid.querySelectorAll('.hex.has-town');
            hexes.forEach(hex => {
                hex.classList.remove('hide-settlement-icons');
            });
        }
        
        // Setup Settings tab
        this.setupSettings();
    }
    
    setupSettings() {
        // Setup all agent settings inputs
        const agentInputs = {
            trader: ['pathDeviation', 'returnHomeChance', 'traversabilityIncrement'],
            settler: ['pathDeviation', 'maxMoves', 'minDistanceFromSettlements', 'searchRadius'],
            gatherer: ['pathDeviation', 'maxCarryCapacity', 'traversabilityIncrement'],
            explorer: ['pathDeviation', 'explorationRadius', 'resourceDiscoveryChance'],
            merchant: ['pathDeviation', 'initialWealth'],
            monster: ['pathDeviation', 'maxMoves'],
            taxcollector: ['pathDeviation', 'taxRate']
        };
        
        Object.keys(agentInputs).forEach(agentType => {
            agentInputs[agentType].forEach(param => {
                const inputId = `${agentType}${param.charAt(0).toUpperCase() + param.slice(1)}`;
                const input = document.getElementById(inputId);
                if (input && this.agentSettings[agentType]) {
                    // Set initial value
                    input.value = this.agentSettings[agentType][param] || 0;
                    
                    // Add event listener
                    input.addEventListener('input', (e) => {
                        const value = parseFloat(e.target.value) || 0;
                        this.agentSettings[agentType][param] = value;
                    });
                }
            });
        });
        
        // Setup agent spawn rate inputs
        const spawnRateInputs = ['traderSpawnRate', 'gathererSpawnRate', 'explorerSpawnRate', 'merchantSpawnRate', 'heroSpawnRate'];
        spawnRateInputs.forEach(inputId => {
            const input = document.getElementById(inputId);
            if (input) {
                // Extract agent type from input ID (e.g., 'traderSpawnRate' -> 'trader')
                const agentType = inputId.replace('SpawnRate', '').toLowerCase();
                // Set initial value
                input.value = this.agentSpawnRates[agentType] || 1;
                
                // Add event listener
                input.addEventListener('input', (e) => {
                    const value = parseInt(e.target.value) || 0;
                    this.agentSpawnRates[agentType] = value;
                });
            }
        });
        
        // Setup settlement settings inputs
        const settlementInputs = {
            city: ['settlerSpawnChance', 'settlerSpawnInterval'],
            keep: ['settlerSpawnChance', 'settlerSpawnInterval'],
            ruin: ['convertToLairChance', 'spawnLairChance'],
            lair: ['baseSpawnRate', 'dangerBonus', 'maxSpawnRate']
        };
        
        Object.keys(settlementInputs).forEach(settlementType => {
            settlementInputs[settlementType].forEach(param => {
                const inputId = settlementType === 'lair' && param === 'dangerBonus' 
                    ? 'lairDangerBonus' 
                    : `${settlementType}${param.charAt(0).toUpperCase() + param.slice(1)}`;
                const input = document.getElementById(inputId);
                if (input && this.settlementSettings[settlementType]) {
                    const settingKey = settlementType === 'lair' && param === 'dangerBonus' 
                        ? 'dangerBonusPerPoint' 
                        : param;
                    // Set initial value
                    input.value = this.settlementSettings[settlementType][settingKey] || 0;
                    
                    // Add event listener
                    input.addEventListener('input', (e) => {
                        const value = parseFloat(e.target.value) || 0;
                        this.settlementSettings[settlementType][settingKey] = value;
                    });
                }
            });
        });
        
        // Setup export/import buttons
        const exportBtn = document.getElementById('exportSettings');
        if (exportBtn) {
            exportBtn.addEventListener('click', () => {
                this.exportSettings();
            });
        }
        
        const importBtn = document.getElementById('importSettings');
        const importFile = document.getElementById('importSettingsFile');
        if (importBtn && importFile) {
            importBtn.addEventListener('click', () => {
                importFile.click();
            });
            
            importFile.addEventListener('change', (e) => {
                const file = e.target.files[0];
                if (file) {
                    const reader = new FileReader();
                    reader.onload = (event) => {
                        try {
                            const settings = JSON.parse(event.target.result);
                            this.importSettings(settings);
                        } catch (error) {
                            alert('Error importing settings: ' + error.message);
                        }
                    };
                    reader.readAsText(file);
                }
            });
        }
    }
    
    exportSettings() {
        const settings = {
            agentSettings: this.agentSettings,
            agentSpawnRates: this.agentSpawnRates,
            settlementSettings: this.settlementSettings,
            exported: new Date().toISOString()
        };
        
        const jsonString = JSON.stringify(settings, null, 2);
        const blob = new Blob([jsonString], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `hexgrid-settings-${new Date().toISOString().split('T')[0]}.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }
    
    importSettings(settings) {
        if (settings.agentSettings) {
            Object.keys(settings.agentSettings).forEach(agentType => {
                if (this.agentSettings[agentType]) {
                    Object.assign(this.agentSettings[agentType], settings.agentSettings[agentType]);
                }
            });
        }
        
        if (settings.agentSpawnRates) {
            Object.assign(this.agentSpawnRates, settings.agentSpawnRates);
        }
        
        if (settings.settlementSettings) {
            Object.keys(settings.settlementSettings).forEach(settlementType => {
                if (this.settlementSettings[settlementType]) {
                    Object.assign(this.settlementSettings[settlementType], settings.settlementSettings[settlementType]);
                }
            });
        }
        
        // Update all input fields
        this.setupSettings();
    }
    
    setupTerrainSystem() {
        // Initialize noise generator (with error handling)
        this.initializeNoise();
        
        // Setup noise scale slider
        const noiseScaleSlider = document.getElementById('noiseScale');
        const noiseScaleValue = document.getElementById('noiseScaleValue');
        if (noiseScaleSlider && noiseScaleValue) {
            noiseScaleSlider.value = this.noiseScale;
            noiseScaleValue.textContent = this.noiseScale;
            noiseScaleSlider.addEventListener('input', (e) => {
                this.noiseScale = parseFloat(e.target.value);
                noiseScaleValue.textContent = this.noiseScale.toFixed(2);
                // Always regenerate terrain when scale changes (or generate if not yet generated)
                this.generateTerrain();
            });
        }
        
        // Setup noise intensity slider
        const noiseIntensitySlider = document.getElementById('noiseIntensity');
        const noiseIntensityValue = document.getElementById('noiseIntensityValue');
        if (noiseIntensitySlider && noiseIntensityValue) {
            noiseIntensitySlider.value = this.noiseIntensity;
            noiseIntensityValue.textContent = this.noiseIntensity.toFixed(1);
            noiseIntensitySlider.addEventListener('input', (e) => {
                this.noiseIntensity = parseFloat(e.target.value);
                noiseIntensityValue.textContent = this.noiseIntensity.toFixed(1);
                // Regenerate terrain if it exists
                if (this.terrainData.size > 0) {
                    this.generateTerrain();
                }
            });
        }
        
        // Setup noise seed input
        const noiseSeedInput = document.getElementById('noiseSeed');
        if (noiseSeedInput) {
            noiseSeedInput.value = this.noiseSeed;
            noiseSeedInput.addEventListener('input', (e) => {
                this.noiseSeed = parseInt(e.target.value) || 0;
                this.initializeNoise();
                // Regenerate terrain if it exists
                if (this.terrainData.size > 0) {
                    this.generateTerrain();
                }
            });
        }
        
        // Setup random seed button
        const randomSeedBtn = document.getElementById('randomSeed');
        if (randomSeedBtn) {
            randomSeedBtn.addEventListener('click', () => {
                this.noiseSeed = Math.floor(Math.random() * 1000000);
                if (noiseSeedInput) {
                    noiseSeedInput.value = this.noiseSeed;
                }
                this.initializeNoise();
                // Regenerate terrain if it exists
                if (this.terrainData.size > 0) {
                    this.generateTerrain();
                }
            });
        }
        
        // Setup noise offset X slider
        const noiseOffsetXSlider = document.getElementById('noiseOffsetX');
        const noiseOffsetXValue = document.getElementById('noiseOffsetXValue');
        if (noiseOffsetXSlider && noiseOffsetXValue) {
            noiseOffsetXSlider.value = this.noiseOffsetX;
            noiseOffsetXValue.textContent = this.noiseOffsetX.toFixed(2);
            noiseOffsetXSlider.addEventListener('input', (e) => {
                this.noiseOffsetX = parseFloat(e.target.value);
                noiseOffsetXValue.textContent = this.noiseOffsetX.toFixed(2);
                // Always regenerate terrain when offset changes
                if (this.terrainData.size > 0) {
                    this.generateTerrain();
                }
            });
        }
        
        // Setup noise offset Y slider
        const noiseOffsetYSlider = document.getElementById('noiseOffsetY');
        const noiseOffsetYValue = document.getElementById('noiseOffsetYValue');
        if (noiseOffsetYSlider && noiseOffsetYValue) {
            noiseOffsetYSlider.value = this.noiseOffsetY;
            noiseOffsetYValue.textContent = this.noiseOffsetY.toFixed(2);
            noiseOffsetYSlider.addEventListener('input', (e) => {
                this.noiseOffsetY = parseFloat(e.target.value);
                noiseOffsetYValue.textContent = this.noiseOffsetY.toFixed(2);
                // Always regenerate terrain when offset changes
                if (this.terrainData.size > 0) {
                    this.generateTerrain();
                }
            });
        }
        
        // Setup reset offset button
        const resetOffsetBtn = document.getElementById('resetNoiseOffset');
        if (resetOffsetBtn) {
            resetOffsetBtn.addEventListener('click', () => {
                this.noiseOffsetX = 0;
                this.noiseOffsetY = 0;
                if (noiseOffsetXSlider) {
                    noiseOffsetXSlider.value = 0;
                    noiseOffsetXValue.textContent = '0.00';
                }
                if (noiseOffsetYSlider) {
                    noiseOffsetYSlider.value = 0;
                    noiseOffsetYValue.textContent = '0.00';
                }
                if (this.terrainData.size > 0) {
                    this.generateTerrain();
                }
            });
        }
        
        // Setup terrain generation button
        const generateBtn = document.getElementById('generateTerrain');
        if (generateBtn) {
            generateBtn.addEventListener('click', () => {
                this.generateTerrain();
            });
        }
        
        // Setup clear terrain button
        const clearBtn = document.getElementById('clearTerrain');
        if (clearBtn) {
            clearBtn.addEventListener('click', () => {
                this.clearTerrain();
            });
        }
        
        // Setup add rule button
        const addRuleBtn = document.getElementById('addTerrainRule');
        if (addRuleBtn) {
            addRuleBtn.addEventListener('click', () => {
                this.addTerrainRule();
            });
        }
        
        // Setup copy ramp values button
        const copyRampBtn = document.getElementById('copyRampValues');
        if (copyRampBtn) {
            copyRampBtn.addEventListener('click', () => {
                this.copyRampValues();
            });
        }
        
        // Setup copy color palette button
        const copyColorPaletteBtn = document.getElementById('copyColorPalette');
        if (copyColorPaletteBtn) {
            copyColorPaletteBtn.addEventListener('click', () => {
                this.copyColorPalette();
            });
        }
        
        // Setup export/import
        this.setupSaveLoad();
        
        // Render initial terrain rules (with a small delay to ensure DOM is ready)
        setTimeout(() => {
            console.log('About to render terrain rules, terrainRules length:', this.terrainRules?.length);
            this.renderTerrainRules();
            console.log('Finished rendering terrain rules');
        }, 100);
    }
    
    setupSaveLoad() {
        // Export button
        const exportBtn = document.getElementById('exportData');
        if (exportBtn) {
            exportBtn.addEventListener('click', () => {
                this.exportData();
            });
        }
        
        // Import button
        const importBtn = document.getElementById('importData');
        const importFile = document.getElementById('importFile');
        if (importBtn && importFile) {
            importBtn.addEventListener('click', () => {
                importFile.click();
            });
            importFile.addEventListener('change', (e) => {
                const file = e.target.files[0];
                if (file) {
                    const reader = new FileReader();
                    reader.onload = (event) => {
                        try {
                            const data = JSON.parse(event.target.result);
                            this.importData(data);
                        } catch (error) {
                            alert('Error loading file: ' + error.message);
                        }
                    };
                    reader.readAsText(file);
                    // Reset file input
                    e.target.value = '';
                }
            });
        }
        
        // Copy data button
        const copyBtn = document.getElementById('copyData');
        if (copyBtn) {
            copyBtn.addEventListener('click', () => {
                const textarea = document.getElementById('dataTextarea');
                if (textarea) {
                    textarea.select();
                    document.execCommand('copy');
                    copyBtn.textContent = 'Copied!';
                    setTimeout(() => {
                        copyBtn.textContent = 'Copy to Clipboard';
                    }, 2000);
                }
            });
        }
    }
    
    exportData() {
        // Collect all data
        const data = {
            version: '1.0',
            grid: {
                width: this.width,
                height: this.height,
                hexSize: this.hexSize
            },
            spacing: {
                aspectRatio: this.aspectRatio,
                horizontalSpacing: this.horizontalSpacing,
                verticalSpacing: this.verticalSpacing,
                oddColumnOffset: this.oddColumnOffset,
                offsetRelativeToSpacing: this.offsetRelativeToSpacing
            },
            terrain: {
                rules: this.terrainRules,
                noiseScale: this.noiseScale,
                noiseIntensity: this.noiseIntensity,
                noiseSeed: this.noiseSeed,
                noiseOffsetX: this.noiseOffsetX,
                noiseOffsetY: this.noiseOffsetY,
                data: Array.from(this.terrainData.entries()).map(([key, value]) => ({
                    key: key,
                    value: value.value,
                    type: value.type,
                    color: value.color
                }))
            },
            hexData: Array.from(this.hexData.entries()).map(([key, value]) => ({
                key: key,
                data: value
            })),
            simulation: {
                traversableValues: Array.from(this.traversableValues.entries()),
                maxIterations: this.simulationMaxIterations,
                agentsPerIteration: this.simulationAgentsPerIteration,
                animationSpeed: this.simulationAnimationSpeed,
                roadThreshold: this.simulationRoadThreshold,
                roadCleanupFloor: this.roadCleanupFloor,
                trailThreshold: this.trailThreshold,
                roadThresholdTier: this.roadThreshold,
                highwayThreshold: this.highwayThreshold,
                decayRate: this.simulationDecayRate,
                enabledAgentTypes: this.enabledAgentTypes,
                agentsPerType: this.agentsPerType,
                currentTick: this.simulationManager.tick
            },
            history: {
                events: this.eventLogger.history,
                currentTick: this.eventLogger.currentTick
            },
            economy: {
                resources: Array.from(this.economySystem.resources.entries()).map(([name, data]) => ({
                    name: name,
                    price: data.price,
                    supply: data.supply,
                    demand: data.demand
                })),
                towns: Array.from(this.economySystem.towns.entries()).map(([key, data]) => ({
                    key: key,
                    resources: data.resources,
                    wealth: data.wealth,
                    population: data.population
                }))
            },
            population: {
                towns: Array.from(this.populationSystem.towns.entries()).map(([key, data]) => ({
                    key: key,
                    population: data.population,
                    growthRate: data.growthRate,
                    maxPopulation: data.maxPopulation
                }))
            },
            placement: {
                forestMaxElevation: this.forestMaxElevation,
                swampMinElevation: this.swampMinElevation,
                swampMaxElevation: this.swampMaxElevation
            },
            resources: {
                fish: { likelihood: this.resourceConfig.fish.likelihood, value: this.resourceConfig.fish.value },
                gold: { likelihood: this.resourceConfig.gold.likelihood, value: this.resourceConfig.gold.value },
                timber: { likelihood: this.resourceConfig.timber.likelihood, value: this.resourceConfig.timber.value },
                coal: { likelihood: this.resourceConfig.coal.likelihood, value: this.resourceConfig.coal.value }
            },
            view: {
                scale: this.scale,
                panX: this.panX,
                panY: this.panY
            },
            settings: {
                showLabels: this.showLabels
            }
        };
        
        // Create JSON string
        const jsonString = JSON.stringify(data, null, 2);
        
        // Show in preview
        const preview = document.getElementById('dataPreview');
        const textarea = document.getElementById('dataTextarea');
        if (preview && textarea) {
            textarea.value = jsonString;
            preview.style.display = 'block';
        }
        
        // Download as file
        const blob = new Blob([jsonString], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `hexgrid-${new Date().toISOString().split('T')[0]}.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }
    
    importData(data) {
        try {
            // Validate data structure
            if (!data || typeof data !== 'object') {
                throw new Error('Invalid data format');
            }
            
            // Import grid settings
            if (data.grid) {
                if (data.grid.width !== undefined) {
                    this.width = parseInt(data.grid.width) || this.width;
                    document.getElementById('width').value = this.width;
                }
                if (data.grid.height !== undefined) {
                    this.height = parseInt(data.grid.height) || this.height;
                    document.getElementById('height').value = this.height;
                }
                if (data.grid.hexSize !== undefined) {
                    this.hexSize = parseInt(data.grid.hexSize) || this.hexSize;
                    document.getElementById('hexSize').value = this.hexSize;
                    document.getElementById('hexSizeValue').textContent = `${this.hexSize}px`;
                }
            }
            
            // Import spacing settings
            if (data.spacing) {
                if (data.spacing.aspectRatio !== undefined) {
                    this.aspectRatio = parseFloat(data.spacing.aspectRatio) || this.aspectRatio;
                    document.getElementById('aspectRatio').value = this.aspectRatio;
                }
                if (data.spacing.horizontalSpacing !== undefined) {
                    this.horizontalSpacing = parseFloat(data.spacing.horizontalSpacing) || this.horizontalSpacing;
                    document.getElementById('horizontalSpacing').value = this.horizontalSpacing;
                }
                if (data.spacing.verticalSpacing !== undefined) {
                    this.verticalSpacing = parseFloat(data.spacing.verticalSpacing) || this.verticalSpacing;
                    document.getElementById('verticalSpacing').value = this.verticalSpacing;
                }
                if (data.spacing.oddColumnOffset !== undefined) {
                    this.oddColumnOffset = parseFloat(data.spacing.oddColumnOffset) || this.oddColumnOffset;
                    document.getElementById('oddColumnOffset').value = this.oddColumnOffset;
                }
                if (data.spacing.offsetRelativeToSpacing !== undefined) {
                    this.offsetRelativeToSpacing = data.spacing.offsetRelativeToSpacing;
                    document.getElementById('offsetRelativeToSpacing').checked = this.offsetRelativeToSpacing;
                }
            }
            
            // Import terrain rules
            if (data.terrain && data.terrain.rules) {
                this.terrainRules = data.terrain.rules;
                this.renderTerrainRules();
            }
            
            // Import noise settings
            if (data.terrain) {
                if (data.terrain.noiseScale !== undefined) {
                    this.noiseScale = parseFloat(data.terrain.noiseScale) || this.noiseScale;
                    document.getElementById('noiseScale').value = this.noiseScale;
                    document.getElementById('noiseScaleValue').textContent = this.noiseScale.toFixed(2);
                }
                if (data.terrain.noiseSeed !== undefined) {
                    this.noiseSeed = parseInt(data.terrain.noiseSeed) || this.noiseSeed;
                    document.getElementById('noiseSeed').value = this.noiseSeed;
                    this.initializeNoise();
                }
                if (data.terrain.noiseOffsetX !== undefined) {
                    this.noiseOffsetX = parseFloat(data.terrain.noiseOffsetX) || 0;
                    const offsetXSlider = document.getElementById('noiseOffsetX');
                    const offsetXValue = document.getElementById('noiseOffsetXValue');
                    if (offsetXSlider) offsetXSlider.value = this.noiseOffsetX;
                    if (offsetXValue) offsetXValue.textContent = this.noiseOffsetX.toFixed(2);
                }
                if (data.terrain.noiseOffsetY !== undefined) {
                    this.noiseOffsetY = parseFloat(data.terrain.noiseOffsetY) || 0;
                    const offsetYSlider = document.getElementById('noiseOffsetY');
                    const offsetYValue = document.getElementById('noiseOffsetYValue');
                    if (offsetYSlider) offsetYSlider.value = this.noiseOffsetY;
                    if (offsetYValue) offsetYValue.textContent = this.noiseOffsetY.toFixed(2);
                }
            }
            
            // Import terrain data
            if (data.terrain && data.terrain.data) {
                this.terrainData.clear();
                data.terrain.data.forEach(item => {
                    this.terrainData.set(item.key, {
                        value: item.value,
                        type: item.type,
                        color: item.color
                    });
                });
            }
            
            // Import hex data
            if (data.hexData) {
                this.hexData.clear();
                data.hexData.forEach(item => {
                    this.hexData.set(item.key, item.data);
                });
                // Regenerate grid to apply visual indicators
                this.generateGrid();
            }
            
            // Import simulation settings
            if (data.simulation) {
                if (data.simulation.traversableValues) {
                    this.traversableValues.clear();
                    data.simulation.traversableValues.forEach(([key, value]) => {
                        this.traversableValues.set(key, value);
                    });
                }
                if (data.simulation.maxIterations !== undefined) {
                    this.simulationMaxIterations = parseInt(data.simulation.maxIterations) || 100;
                    const input = document.getElementById('simIterations');
                    if (input) input.value = this.simulationMaxIterations;
                }
                if (data.simulation.agentsPerIteration !== undefined) {
                    this.simulationAgentsPerIteration = parseInt(data.simulation.agentsPerIteration) || 5;
                    const input = document.getElementById('simAgentsPerIteration');
                    if (input) input.value = this.simulationAgentsPerIteration;
                }
                if (data.simulation.animationSpeed !== undefined) {
                    this.simulationAnimationSpeed = parseInt(data.simulation.animationSpeed) || 50;
                    const input = document.getElementById('simAnimationSpeed');
                    if (input) input.value = this.simulationAnimationSpeed;
                }
                if (data.simulation.roadThreshold !== undefined) {
                    this.simulationRoadThreshold = parseInt(data.simulation.roadThreshold) || 10;
                    const input = document.getElementById('simRoadThreshold');
                    if (input) input.value = this.simulationRoadThreshold;
                }
                if (data.simulation.decayRate !== undefined) {
                    this.simulationDecayRate = parseFloat(data.simulation.decayRate) || 0.01;
                    const input = document.getElementById('simDecayRate');
                    if (input) input.value = this.simulationDecayRate;
                }
                if (data.simulation.roadCleanupFloor !== undefined) {
                    this.roadCleanupFloor = parseInt(data.simulation.roadCleanupFloor) || 5;
                    const input = document.getElementById('roadCleanupFloor');
                    if (input) input.value = this.roadCleanupFloor;
                }
                
                if (data.simulation.trailThreshold !== undefined) {
                    this.trailThreshold = parseInt(data.simulation.trailThreshold) || 8;
                    const input = document.getElementById('trailThreshold');
                    if (input) input.value = this.trailThreshold;
                }
                
                if (data.simulation.roadThreshold !== undefined) {
                    this.roadThreshold = parseInt(data.simulation.roadThreshold) || 20;
                    const input = document.getElementById('roadThreshold');
                    if (input) input.value = this.roadThreshold;
                }
                
                if (data.simulation.highwayThreshold !== undefined) {
                    this.highwayThreshold = parseInt(data.simulation.highwayThreshold) || 50;
                    const input = document.getElementById('highwayThreshold');
                    if (input) input.value = this.highwayThreshold;
                }
                this.updateTraversableVisuals();
            }
            
            // Import placement settings
            if (data.placement) {
                if (data.placement.forestMaxElevation !== undefined) {
                    this.forestMaxElevation = parseFloat(data.placement.forestMaxElevation);
                    const input = document.getElementById('forestMaxElevation');
                    if (input) input.value = this.forestMaxElevation;
                }
                if (data.placement.swampMinElevation !== undefined) {
                    this.swampMinElevation = parseFloat(data.placement.swampMinElevation);
                    const input = document.getElementById('swampMinElevation');
                    if (input) input.value = this.swampMinElevation;
                }
                if (data.placement.swampMaxElevation !== undefined) {
                    this.swampMaxElevation = parseFloat(data.placement.swampMaxElevation);
                    const input = document.getElementById('swampMaxElevation');
                    if (input) input.value = this.swampMaxElevation;
                }
            }
            
            // Import resource settings
            if (data.resources) {
                if (data.resources.fish) {
                    this.resourceConfig.fish.likelihood = parseFloat(data.resources.fish.likelihood) || 0.3;
                    this.resourceConfig.fish.value = parseInt(data.resources.fish.value) || 10;
                    const fishLikelihoodSlider = document.getElementById('resourceFishLikelihood');
                    const fishLikelihoodValue = document.getElementById('resourceFishLikelihoodValue');
                    const fishValueInput = document.getElementById('resourceFishValue');
                    if (fishLikelihoodSlider) fishLikelihoodSlider.value = this.resourceConfig.fish.likelihood;
                    if (fishLikelihoodValue) fishLikelihoodValue.textContent = this.resourceConfig.fish.likelihood.toFixed(2);
                    if (fishValueInput) fishValueInput.value = this.resourceConfig.fish.value;
                }
                if (data.resources.gold) {
                    this.resourceConfig.gold.likelihood = parseFloat(data.resources.gold.likelihood) || 0.25;
                    this.resourceConfig.gold.value = parseInt(data.resources.gold.value) || 100;
                    const goldLikelihoodSlider = document.getElementById('resourceGoldLikelihood');
                    const goldLikelihoodValue = document.getElementById('resourceGoldLikelihoodValue');
                    const goldValueInput = document.getElementById('resourceGoldValue');
                    if (goldLikelihoodSlider) goldLikelihoodSlider.value = this.resourceConfig.gold.likelihood;
                    if (goldLikelihoodValue) goldLikelihoodValue.textContent = this.resourceConfig.gold.likelihood.toFixed(2);
                    if (goldValueInput) goldValueInput.value = this.resourceConfig.gold.value;
                }
                if (data.resources.timber) {
                    this.resourceConfig.timber.likelihood = parseFloat(data.resources.timber.likelihood) || 0.35;
                    this.resourceConfig.timber.value = parseInt(data.resources.timber.value) || 15;
                    const timberLikelihoodSlider = document.getElementById('resourceTimberLikelihood');
                    const timberLikelihoodValue = document.getElementById('resourceTimberLikelihoodValue');
                    const timberValueInput = document.getElementById('resourceTimberValue');
                    if (timberLikelihoodSlider) timberLikelihoodSlider.value = this.resourceConfig.timber.likelihood;
                    if (timberLikelihoodValue) timberLikelihoodValue.textContent = this.resourceConfig.timber.likelihood.toFixed(2);
                    if (timberValueInput) timberValueInput.value = this.resourceConfig.timber.value;
                }
                if (data.resources.coal) {
                    this.resourceConfig.coal.likelihood = parseFloat(data.resources.coal.likelihood) || 0.2;
                    this.resourceConfig.coal.value = parseInt(data.resources.coal.value) || 25;
                    const coalLikelihoodSlider = document.getElementById('resourceCoalLikelihood');
                    const coalLikelihoodValue = document.getElementById('resourceCoalLikelihoodValue');
                    const coalValueInput = document.getElementById('resourceCoalValue');
                    if (coalLikelihoodSlider) coalLikelihoodSlider.value = this.resourceConfig.coal.likelihood;
                    if (coalLikelihoodValue) coalLikelihoodValue.textContent = this.resourceConfig.coal.likelihood.toFixed(2);
                    if (coalValueInput) coalValueInput.value = this.resourceConfig.coal.value;
                }
            }
            
            // Import view settings
            if (data.view) {
                if (data.view.scale !== undefined) {
                    this.scale = parseFloat(data.view.scale) || this.scale;
                }
                if (data.view.panX !== undefined) {
                    this.panX = parseFloat(data.view.panX) || this.panX;
                }
                if (data.view.panY !== undefined) {
                    this.panY = parseFloat(data.view.panY) || this.panY;
                }
            }
            
            // Import settings
            if (data.settings) {
                if (data.settings.showLabels !== undefined) {
                    this.showLabels = data.settings.showLabels;
                    document.getElementById('showLabels').checked = this.showLabels;
                }
            }
            
            // Import history
            if (data.history) {
                if (data.history.events) {
                    this.eventLogger.history = data.history.events;
                }
                if (data.history.currentTick !== undefined) {
                    this.eventLogger.currentTick = data.history.currentTick;
                }
            }
            
            // Import economy
            if (data.economy) {
                if (data.economy.resources) {
                    this.economySystem.resources.clear();
                    data.economy.resources.forEach(resource => {
                        this.economySystem.resources.set(resource.name, {
                            basePrice: resource.price,
                            price: resource.price,
                            supply: resource.supply,
                            demand: resource.demand
                        });
                    });
                }
                if (data.economy.towns) {
                    this.economySystem.towns.clear();
                    data.economy.towns.forEach(town => {
                        this.economySystem.towns.set(town.key, {
                            resources: town.resources || {},
                            wealth: town.wealth || 100,
                            population: town.population || 10
                        });
                    });
                }
            }
            
            // Import population
            if (data.population) {
                if (data.population.towns) {
                    this.populationSystem.towns.clear();
                    data.population.towns.forEach(town => {
                        this.populationSystem.towns.set(town.key, {
                            population: town.population || 10,
                            growthRate: town.growthRate || 0.01,
                            maxPopulation: town.maxPopulation || 1000
                        });
                    });
                }
            }
            
            // Import simulation agent settings
            if (data.simulation) {
                if (data.simulation.enabledAgentTypes) {
                    this.enabledAgentTypes = data.simulation.enabledAgentTypes;
                }
                if (data.simulation.agentsPerType) {
                    this.agentsPerType = data.simulation.agentsPerType;
                }
                if (data.simulation.agentParams) {
                    this.agentParams = data.simulation.agentParams;
                    // Update UI inputs
                    const pathDeviationMinInput = document.getElementById('agentPathDeviationMin');
                    const pathDeviationMaxInput = document.getElementById('agentPathDeviationMax');
                    const settlementLikelihoodMinInput = document.getElementById('agentSettlementLikelihoodMin');
                    const settlementLikelihoodMaxInput = document.getElementById('agentSettlementLikelihoodMax');
                    if (pathDeviationMinInput) pathDeviationMinInput.value = this.agentParams.pathDeviation.min;
                    if (pathDeviationMaxInput) pathDeviationMaxInput.value = this.agentParams.pathDeviation.max;
                    if (settlementLikelihoodMinInput) settlementLikelihoodMinInput.value = this.agentParams.settlementLikelihood.min;
                    if (settlementLikelihoodMaxInput) settlementLikelihoodMaxInput.value = this.agentParams.settlementLikelihood.max;
                }
                if (data.simulation.currentTick !== undefined) {
                    this.simulationManager.tick = data.simulation.currentTick;
                }
            }
            
            // Regenerate grid with imported settings
            this.generateGrid();
            
            // Apply terrain if it exists
            if (this.terrainData.size > 0) {
                this.applyTerrainToGrid();
            }
            
            // Update view
            this.updateTransform();
            
            alert('Data imported successfully!');
        } catch (error) {
            alert('Error importing data: ' + error.message);
            console.error('Import error:', error);
        }
    }
    
    initializeNoise() {
        try {
            if (typeof SimplexNoise !== 'undefined') {
                this.noise = new SimplexNoise(this.noiseSeed);
            } else {
                console.warn('SimplexNoise not loaded, terrain generation disabled');
                this.noise = null;
            }
        } catch (e) {
            console.error('Error initializing noise:', e);
            this.noise = null;
        }
    }
    
    // Get deterministic noise value for traversability variation
    // Returns value in range [-0.15, +0.15] for ±15% multiplicative variation
    getTraversabilityNoise(col, row) {
        // Use a different noise scale/offset than terrain to ensure variation
        // Use a larger scale to get more variation within terrain types
        const noiseScale = 0.3; // Different from terrain noise scale
        const x = (col + this.noiseOffsetX) * noiseScale;
        const y = (row + this.noiseOffsetY) * noiseScale;
        
        if (this.noise) {
            // Use SimplexNoise if available (returns -1 to 1, scale to -0.15 to 0.15)
            const noiseValue = this.noise.noise2D(x, y);
            return noiseValue * 0.15; // ±15% variation
        } else {
            // Fallback: simple hash-based deterministic noise
            // Create deterministic pseudo-random value from coordinates
            const hash = ((col * 73856093) ^ (row * 19349663)) % 1000000;
            const normalized = (hash / 1000000) * 2 - 1; // -1 to 1
            return normalized * 0.15; // ±15% variation
        }
    }
    
    renderTerrainRules() {
        // Render the color ramp first
        this.renderTerrainRamp();
        
        const container = document.getElementById('terrainRules');
        if (!container) {
            console.warn('Terrain rules container not found');
            return;
        }
        
        // Ensure terrainRules is initialized
        if (!this.terrainRules || this.terrainRules.length === 0) {
            console.warn('Terrain rules not initialized, using defaults');
            this.terrainRules = [
                { name: 'Deep Ocean', min: -1, max: -0.83, color: '#0a1a2a' },
                { name: 'Ocean', min: -0.83, max: -0.24, color: '#1a3a5a' },
                { name: 'Coast', min: -0.24, max: -0.12, color: '#d4b896' },
                { name: 'Plains', min: -0.12, max: 0.40, color: '#f5e6d3' },
                { name: 'Hills', min: 0.40, max: 0.67, color: '#8b7355' },
                { name: 'Mountains', min: 0.67, max: 1, color: '#7a7a7a' }
            ];
        }
        
        container.innerHTML = '';
        
        console.log('Rendering terrain rules:', this.terrainRules.length);
        console.log('Container element:', container);
        console.log('Container parent:', container?.parentElement);
        
        if (this.terrainRules.length === 0) {
            console.error('No terrain rules to render!');
            return;
        }
        
        this.terrainRules.forEach((rule, index) => {
            console.log(`Creating rule ${index}:`, rule.name);
            const ruleDiv = document.createElement('div');
            ruleDiv.className = 'terrain-rule';
            ruleDiv.innerHTML = `
                <div class="terrain-rule-header">
                    <span class="terrain-rule-name">${rule.name}</span>
                    <button class="btn btn-sm btn-danger terrain-rule-delete" data-index="${index}">Delete</button>
                </div>
                <div class="terrain-rule-field">
                    <label class="form-label text-light small mb-1">Name</label>
                    <input type="text" class="form-control form-control-sm rule-name" value="${rule.name}" data-index="${index}">
                </div>
                <div class="terrain-rule-field">
                    <label class="form-label text-light small mb-1">Min Value</label>
                    <input type="number" class="form-control form-control-sm rule-min" value="${rule.min}" step="0.01" min="-1" max="1" data-index="${index}">
                </div>
                <div class="terrain-rule-field">
                    <label class="form-label text-light small mb-1">Max Value</label>
                    <input type="number" class="form-control form-control-sm rule-max" value="${rule.max}" step="0.01" min="-1" max="1" data-index="${index}">
                </div>
                <div class="terrain-rule-field">
                    <label class="form-label text-light small mb-1">Color</label>
                    <input type="color" class="form-control form-control-color rule-color" value="${rule.color}" data-index="${index}">
                </div>
            `;
            container.appendChild(ruleDiv);
            console.log(`Appended rule ${index} to container`);
        });
        
        console.log('Total rules rendered:', container.children.length);
        
        // Add event listeners for both 'input' and 'change' events
        const handleRuleInput = (e) => {
            const index = parseInt(e.target.dataset.index);
            const field = e.target.className.split(' ').find(cls => cls.startsWith('rule-'))?.replace('rule-', '');
            if (!field) return;
            
            if (field === 'name') {
                this.terrainRules[index].name = e.target.value;
                e.target.closest('.terrain-rule').querySelector('.terrain-rule-name').textContent = e.target.value;
            } else if (field === 'min') {
                const oldMin = this.terrainRules[index].min;
                let newMin = parseFloat(e.target.value);
                // Clamp to valid range and ensure it's less than max
                newMin = Math.max(-1, Math.min(newMin, this.terrainRules[index].max - 0.01));
                this.terrainRules[index].min = newMin;
                e.target.value = newMin; // Update input with clamped value
                this.updateAdjacentTerrainRules(index, 'min', oldMin);
                this.renderTerrainRamp();
            } else if (field === 'max') {
                const oldMax = this.terrainRules[index].max;
                let newMax = parseFloat(e.target.value);
                // Clamp to valid range and ensure it's greater than min
                newMax = Math.min(1, Math.max(newMax, this.terrainRules[index].min + 0.01));
                this.terrainRules[index].max = newMax;
                e.target.value = newMax; // Update input with clamped value
                this.updateAdjacentTerrainRules(index, 'max', oldMax);
                this.renderTerrainRamp();
            } else if (field === 'color') {
                this.terrainRules[index].color = e.target.value;
                this.renderTerrainRamp();
                // Color change doesn't affect terrain types, so don't clear resources
                if (this.terrainData.size > 0) {
                    this.applyTerrainToGrid();
                }
                return; // Don't clear resources for color-only changes
            }
            // Regenerate terrain if it exists (and clear resources since terrain types may have changed)
            if (this.terrainData.size > 0) {
                this.clearResources();
                this.applyTerrainToGrid();
            }
        };
        
        container.querySelectorAll('.rule-name, .rule-min, .rule-max, .rule-color').forEach(input => {
            input.addEventListener('input', handleRuleInput);
            input.addEventListener('change', handleRuleInput);
        });
        
        container.querySelectorAll('.terrain-rule-delete').forEach(btn => {
            btn.addEventListener('click', (e) => {
                const index = parseInt(e.target.dataset.index);
                this.terrainRules.splice(index, 1);
                this.renderTerrainRules();
                if (this.terrainData.size > 0) {
                    this.applyTerrainToGrid();
                }
            });
        });
    }
    
    renderTerrainRamp() {
        const rampGradient = document.getElementById('rampGradient');
        const rampHandles = document.getElementById('rampHandles');
        if (!rampGradient || !rampHandles) return;
        
        // Sort rules by min value
        const sortedRules = [...this.terrainRules].sort((a, b) => a.min - b.min);
        
        // Build gradient stops
        const gradientStops = [];
        sortedRules.forEach(rule => {
            const minPercent = ((rule.min + 1) / 2) * 100;
            const maxPercent = ((rule.max + 1) / 2) * 100;
            gradientStops.push(`${rule.color} ${minPercent}%`);
            gradientStops.push(`${rule.color} ${maxPercent}%`);
        });
        
        rampGradient.style.background = `linear-gradient(to right, ${gradientStops.join(', ')})`;
        
        // Create handles for min/max of each rule
        rampHandles.innerHTML = '';
        sortedRules.forEach((rule, index) => {
            // Min handle
            const minHandle = document.createElement('div');
            minHandle.className = 'ramp-handle min';
            minHandle.dataset.ruleIndex = this.terrainRules.indexOf(rule);
            minHandle.dataset.type = 'min';
            const minPercent = ((rule.min + 1) / 2) * 100;
            minHandle.style.left = `${minPercent}%`;
            
            const minLabel = document.createElement('div');
            minLabel.className = 'ramp-handle-label';
            minLabel.textContent = rule.min.toFixed(2);
            minHandle.appendChild(minLabel);
            
            // Max handle
            const maxHandle = document.createElement('div');
            maxHandle.className = 'ramp-handle max';
            maxHandle.dataset.ruleIndex = this.terrainRules.indexOf(rule);
            maxHandle.dataset.type = 'max';
            const maxPercent = ((rule.max + 1) / 2) * 100;
            maxHandle.style.left = `${maxPercent}%`;
            
            const maxLabel = document.createElement('div');
            maxLabel.className = 'ramp-handle-label';
            maxLabel.textContent = rule.max.toFixed(2);
            maxHandle.appendChild(maxLabel);
            
            rampHandles.appendChild(minHandle);
            rampHandles.appendChild(maxHandle);
            
            // Make handles draggable
            this.makeHandleDraggable(minHandle);
            this.makeHandleDraggable(maxHandle);
        });
    }
    
    makeHandleDraggable(handle) {
        let isDragging = false;
        let startX = 0;
        let startLeft = 0;
        
        handle.addEventListener('mousedown', (e) => {
            isDragging = true;
            startX = e.clientX;
            const ramp = handle.closest('.terrain-ramp');
            const rampRect = ramp.getBoundingClientRect();
            startLeft = parseFloat(handle.style.left);
            e.preventDefault();
        });
        
        document.addEventListener('mousemove', (e) => {
            if (!isDragging) return;
            
            const ramp = handle.closest('.terrain-ramp');
            const rampRect = ramp.getBoundingClientRect();
            const deltaX = e.clientX - startX;
            const deltaPercent = (deltaX / rampRect.width) * 100;
            let newPercent = startLeft + deltaPercent;
            
            // Clamp to 0-100%
            newPercent = Math.max(0, Math.min(100, newPercent));
            
            // Convert back to -1 to 1 range
            const value = (newPercent / 100) * 2 - 1;
            
            const ruleIndex = parseInt(handle.dataset.ruleIndex);
            const type = handle.dataset.type;
            
            if (type === 'min') {
                // Ensure min doesn't exceed max
                const maxValue = this.terrainRules[ruleIndex].max;
                const oldMin = this.terrainRules[ruleIndex].min;
                const clampedValue = Math.min(value, maxValue - 0.01);
                this.terrainRules[ruleIndex].min = clampedValue;
                handle.querySelector('.ramp-handle-label').textContent = clampedValue.toFixed(2);
                this.updateAdjacentTerrainRules(ruleIndex, 'min', oldMin);
            } else if (type === 'max') {
                // Ensure max doesn't go below min
                const minValue = this.terrainRules[ruleIndex].min;
                const oldMax = this.terrainRules[ruleIndex].max;
                const clampedValue = Math.max(value, minValue + 0.01);
                this.terrainRules[ruleIndex].max = clampedValue;
                handle.querySelector('.ramp-handle-label').textContent = clampedValue.toFixed(2);
                this.updateAdjacentTerrainRules(ruleIndex, 'max', oldMax);
            }
            
            handle.style.left = `${newPercent}%`;
            
            // Update gradient and number inputs
            this.renderTerrainRamp();
            this.updateRuleInputs(ruleIndex);
            
            // Regenerate terrain if it exists (and clear resources since terrain types may have changed)
            if (this.terrainData.size > 0) {
                this.clearResources();
                this.applyTerrainToGrid();
            }
        });
        
        document.addEventListener('mouseup', () => {
            isDragging = false;
        });
    }
    
    updateRuleInputs(ruleIndex) {
        const rule = this.terrainRules[ruleIndex];
        const ruleDivs = document.querySelectorAll('.terrain-rule');
        if (ruleDivs[ruleIndex]) {
            const minInput = ruleDivs[ruleIndex].querySelector('.rule-min');
            const maxInput = ruleDivs[ruleIndex].querySelector('.rule-max');
            if (minInput) minInput.value = rule.min;
            if (maxInput) maxInput.value = rule.max;
        }
    }
    
    updateAdjacentTerrainRules(ruleIndex, changedBoundary, oldValue) {
        const currentRule = this.terrainRules[ruleIndex];
        
        if (changedBoundary === 'min') {
            // When min changes, find the rule whose max was at the old min value
            // and update it to match the new min
            const adjacentRule = this.terrainRules.find((rule, idx) => 
                idx !== ruleIndex && Math.abs(rule.max - oldValue) < 0.001
            );
            
            if (adjacentRule) {
                adjacentRule.max = currentRule.min;
                // Update the input field
                const ruleDivs = document.querySelectorAll('.terrain-rule');
                const adjacentIndex = this.terrainRules.indexOf(adjacentRule);
                if (ruleDivs[adjacentIndex]) {
                    const maxInput = ruleDivs[adjacentIndex].querySelector('.rule-max');
                    if (maxInput) maxInput.value = adjacentRule.max;
                }
            }
        } else if (changedBoundary === 'max') {
            // When max changes, find the rule whose min was at the old max value
            // and update it to match the new max
            const adjacentRule = this.terrainRules.find((rule, idx) => 
                idx !== ruleIndex && Math.abs(rule.min - oldValue) < 0.001
            );
            
            if (adjacentRule) {
                adjacentRule.min = currentRule.max;
                // Update the input field
                const ruleDivs = document.querySelectorAll('.terrain-rule');
                const adjacentIndex = this.terrainRules.indexOf(adjacentRule);
                if (ruleDivs[adjacentIndex]) {
                    const minInput = ruleDivs[adjacentIndex].querySelector('.rule-min');
                    if (minInput) minInput.value = adjacentRule.min;
                }
            }
        }
    }
    
    addTerrainRule() {
        this.terrainRules.push({
            name: 'New Terrain',
            min: 0,
            max: 0.5,
            color: '#808080'
        });
        this.renderTerrainRules();
        // Regenerate terrain if it exists
        if (this.terrainData.size > 0) {
            this.applyTerrainToGrid();
        }
    }
    
    copyRampValues() {
        // Sort rules by min value to get the stops
        const sortedRules = [...this.terrainRules].sort((a, b) => a.min - b.min);
        
        // Extract all boundary values (min and max)
        const stops = [-1]; // Start with -1
        sortedRules.forEach(rule => {
            stops.push(rule.min);
            stops.push(rule.max);
        });
        stops.push(1); // End with 1
        
        // Remove duplicates and sort
        const uniqueStops = [...new Set(stops)].sort((a, b) => a - b);
        
        // Format as comma-separated values
        const valuesString = uniqueStops.map(v => v.toFixed(2)).join(',');
        
        // Copy to clipboard
        navigator.clipboard.writeText(valuesString).then(() => {
            // Show feedback
            const btn = document.getElementById('copyRampValues');
            if (btn) {
                const originalText = btn.textContent;
                btn.textContent = 'Copied!';
                btn.classList.add('btn-success');
                btn.classList.remove('btn-outline-info');
                setTimeout(() => {
                    btn.textContent = originalText;
                    btn.classList.remove('btn-success');
                    btn.classList.add('btn-outline-info');
                }, 2000);
            }
        }).catch(err => {
            console.error('Failed to copy:', err);
            alert('Failed to copy to clipboard. Values: ' + valuesString);
        });
    }
    
    copyColorPalette() {
        // Sort rules by min value
        const sortedRules = [...this.terrainRules].sort((a, b) => a.min - b.min);
        
        // Format as JSON array of color values
        const colors = sortedRules.map(rule => rule.color);
        const colorsString = colors.join(',');
        
        // Copy to clipboard
        navigator.clipboard.writeText(colorsString).then(() => {
            // Show feedback
            const btn = document.getElementById('copyColorPalette');
            if (btn) {
                const originalText = btn.textContent;
                btn.textContent = 'Copied!';
                btn.classList.add('btn-success');
                btn.classList.remove('btn-outline-info');
                setTimeout(() => {
                    btn.textContent = originalText;
                    btn.classList.remove('btn-success');
                    btn.classList.add('btn-outline-info');
                }, 2000);
            }
        }).catch(err => {
            console.error('Failed to copy:', err);
            alert('Failed to copy to clipboard. Colors: ' + colorsString);
        });
    }
    
    generateTerrain() {
        if (!this.noise) {
            // Try to initialize noise if it's not available
            this.initializeNoise();
            if (!this.noise) {
                console.warn('Noise generator not available');
                return;
            }
        }
        
        // Clear resources when terrain changes
        this.clearResources();
        
        this.terrainData.clear();
        const hexes = this.hexgrid.querySelectorAll('.hex');
        
        if (hexes.length === 0) {
            console.warn('No hexes found to generate terrain for');
            return;
        }
        
        let minNoise = Infinity;
        let maxNoise = -Infinity;
        const rawValues = [];
        
        // First pass: collect all noise values to find actual range
        hexes.forEach(hex => {
            const col = parseInt(hex.dataset.col);
            const row = parseInt(hex.dataset.row);
            
            // Generate noise value for this hex position with offset
            const rawNoiseValue = this.noise.noise2D(
                col * this.noiseScale + this.noiseOffsetX,
                row * this.noiseScale + this.noiseOffsetY
            );
            // Apply intensity multiplier to increase noisiness
            const noiseValue = rawNoiseValue * this.noiseIntensity;
            
            rawValues.push(noiseValue);
            // Track actual min/max without clamping first
            minNoise = Math.min(minNoise, noiseValue);
            maxNoise = Math.max(maxNoise, noiseValue);
        });
        
        // Normalize to -1 to 1 range based on actual min/max
        const noiseRange = maxNoise - minNoise;
        const normalizedValues = rawValues.map(v => {
            if (noiseRange === 0) return 0;
            // Normalize to 0-1, then to -1 to 1
            const normalized = ((v - minNoise) / noiseRange) * 2 - 1;
            // Clamp final normalized value to -1 to 1 range
            return Math.max(-1, Math.min(1, normalized));
        });
        
        // Second pass: apply terrain
        let index = 0;
        hexes.forEach(hex => {
            const col = parseInt(hex.dataset.col);
            const row = parseInt(hex.dataset.row);
            const normalizedValue = normalizedValues[index++];
            
            // Find matching terrain rule
            const terrain = this.getTerrainForValue(normalizedValue);
            
            // Store terrain data
            this.terrainData.set(`${col},${row}`, {
                value: normalizedValue,
                type: terrain.name,
                color: terrain.color
            });
            
            // Don't assign wealth to terrain hexes - only settlements have wealth
            // Wealth is only assigned when a settlement is created
        });
        
        // Automatically place forests and swamps based on terrain
        this.placeForestsAndSwamps();
        
        // Set default traversability values for all hexes based on terrain type
        this.setDefaultTraversability();
        
        this.applyTerrainToGrid();
        
        // Automatically regenerate resources after terrain is generated
        this.generateResources();
        
        // Recalculate all hex values after terrain generation and resource placement
        this.updateAllHexValues();
        
        // Always call updateValueVisualization to ensure terrain colors are properly applied
        // This ensures terrain colors are visible regardless of overlay state
        this.updateValueVisualization();
    }
    
    setDefaultTraversability() {
        // Set default traversability values for all hexes based on terrain type
        // Higher values = easier to traverse (more attractive to pathfinding)
        // Lower values = more difficult to traverse
        // These are base values that can be increased by agent movement
        
        for (let col = 0; col < this.width; col++) {
            for (let row = 0; row < this.height; row++) {
                const key = `${col},${row}`;
                const terrain = this.terrainData.get(key);
                const hexData = this.hexData.get(key);
                
                // Base traversability by terrain type
                // Higher values = easier terrain (more naturally traversable)
                let baseTraversability = 3; // Default medium
                
                if (!terrain) {
                    // Default for hexes without terrain
                    baseTraversability = 3; // Medium traversability
                } else {
                    switch (terrain.type) {
                        case 'Deep Ocean':
                            baseTraversability = 0.5; // Very difficult - extremely low traversability
                            break;
                        case 'Ocean':
                            baseTraversability = 0.5; // Very difficult - extremely low traversability
                            break;
                        case 'Coast':
                            // Coast is easy (shallow water, accessible)
                            baseTraversability = 5; // Easy - high traversability
                            break;
                        case 'Plains':
                            baseTraversability = 5; // Easy - high traversability
                            break;
                        case 'Hills':
                            // A little more complicated than plains
                            baseTraversability = 4; // Medium-easy traversability
                            break;
                        case 'Mountains':
                            baseTraversability = 3; // Moderate difficulty - improved from 1 to make them traversable
                            break;
                        default:
                            baseTraversability = 3; // Medium
                    }
                }
                
                // Adjust for forests (more challenging - reduces traversability)
                if (hexData && hexData.forest) {
                    baseTraversability = Math.max(1, baseTraversability - 2); // Forests reduce traversability
                }
                
                // Adjust for swamps (more challenging - reduces traversability)
                if (hexData && hexData.swamp) {
                    baseTraversability = Math.max(1, baseTraversability - 2); // Swamps reduce traversability
                }
                
                // Apply deterministic multiplicative noise to create variation within terrain types
                // This encourages path convergence while preserving terrain hierarchy
                const noiseValue = this.getTraversabilityNoise(col, row);
                baseTraversability *= (1 + noiseValue);
                
                // Ensure minimum value to prevent negative or zero traversability
                baseTraversability = Math.max(0.1, baseTraversability);
                
                // Always store the base value (terrain-based with noise, never changes)
                this.baseTraversabilityValues.set(key, baseTraversability);
                
                // Initialize traversableValues with base value if not already set
                // Agent improvements will be added on top of this base
                if (!this.traversableValues.has(key)) {
                    this.traversableValues.set(key, baseTraversability);
                } else {
                    // If value exists but is less than base, ensure it's at least base
                    // Ensure it's at least the base value
                    const currentValue = this.traversableValues.get(key);
                    if (currentValue < baseTraversability) {
                        this.traversableValues.set(key, baseTraversability);
                    }
                }
            }
        }
    }
    
    placeForestsAndSwamps() {
        // Clear existing forests and swamps
        this.hexData.forEach((data, key) => {
            if (data.forest) delete data.forest;
            if (data.swamp) delete data.swamp;
        });
        
        // Place forests: prefer Plains and Hills, avoid Mountains and Ocean
        for (let col = 0; col < this.width; col++) {
            for (let row = 0; row < this.height; row++) {
                const key = `${col},${row}`;
                const terrain = this.terrainData.get(key);
                if (!terrain) continue;
                
                // Skip if already has a town or lair
                const hexData = this.hexData.get(key);
                if (hexData && (hexData.town || hexData.lair)) continue;
                
                // Forests prefer Plains and Hills, avoid Mountains and Ocean
                if (terrain.type === 'Plains' || terrain.type === 'Hills' || terrain.type === 'Coast') {
                    const elevation = terrain.value;
                    // Forests prefer moderate elevations (not too high, not too low)
                    if (elevation >= -0.3 && elevation <= this.forestMaxElevation) {
                        // 30% chance for Plains, 40% for Hills, 20% for Coast
                        const forestChance = terrain.type === 'Plains' ? 0.3 : 
                                            terrain.type === 'Hills' ? 0.4 : 0.2;
                        if (Math.random() < forestChance) {
                            if (!hexData) {
                                this.hexData.set(key, { forest: true });
                            } else {
                                hexData.forest = true;
                            }
                        }
                    }
                }
                
                // Swamps prefer low elevations (Coast, Plains near water)
                if (terrain.type === 'Coast' || terrain.type === 'Plains') {
                    const elevation = terrain.value;
                    if (elevation >= this.swampMinElevation && elevation <= this.swampMaxElevation) {
                        // 25% chance for Coast, 15% for Plains
                        const swampChance = terrain.type === 'Coast' ? 0.25 : 0.15;
                        if (Math.random() < swampChance) {
                            if (!hexData) {
                                this.hexData.set(key, { swamp: true });
                            } else {
                                hexData.swamp = true;
                            }
                        }
                    }
                }
            }
        }
        
        // Update visuals for all hexes
        const hexes = this.hexgrid.querySelectorAll('.hex');
        hexes.forEach(hex => {
            const col = parseInt(hex.dataset.col);
            const row = parseInt(hex.dataset.row);
            const key = `${col},${row}`;
            this.updateHexVisuals(key);
        });
    }
    
    calculateInitialWealth(terrainType, elevation) {
        // Base wealth values for different terrain types
        const terrainWealth = {
            'Deep Ocean': 0,
            'Ocean': 0,
            'Coast': 30 + Math.random() * 20, // Good for fishing and trade
            'Plains': 40 + Math.random() * 30, // Good for farming
            'Hills': 25 + Math.random() * 25, // Moderate resources
            'Mountains': 15 + Math.random() * 20 // Some mining potential
        };
        
        let wealth = terrainWealth[terrainType] || 20;
        
        // Add some elevation-based variation
        wealth += (elevation + 1) * 10; // Higher elevation = slightly more wealth
        
        // Add random variation
        wealth += (Math.random() - 0.5) * 20;
        
        return Math.max(0, Math.round(wealth));
    }
    
    getTerrainForValue(value) {
        // Clamp value to -1 to 1 range to ensure it matches terrain rules
        const clampedValue = Math.max(-1, Math.min(1, value));
        
        // Sort rules by min value to ensure consistent matching
        const sortedRules = [...this.terrainRules].sort((a, b) => a.min - b.min);
        
        // Find the first rule that matches this value
        // Use exclusive upper bound for all but the last rule to avoid overlaps
        for (let i = 0; i < sortedRules.length; i++) {
            const rule = sortedRules[i];
            const isLastRule = i === sortedRules.length - 1;
            
            // For all rules except the last: >= min and < max (exclusive upper bound)
            // For the last rule: >= min and <= max (inclusive upper bound to catch edge case)
            if (isLastRule) {
                if (clampedValue >= rule.min && clampedValue <= rule.max) {
                    return rule;
                }
            } else {
                if (clampedValue >= rule.min && clampedValue < rule.max) {
                    return rule;
                }
            }
        }
        
        // If no rule matches (shouldn't happen with proper rules), find the closest rule
        let closestRule = sortedRules[0];
        let closestDistance = Math.abs(clampedValue - ((closestRule.min + closestRule.max) / 2));
        
        for (const rule of sortedRules) {
            const ruleCenter = (rule.min + rule.max) / 2;
            const distance = Math.abs(clampedValue - ruleCenter);
            if (distance < closestDistance) {
                closestDistance = distance;
                closestRule = rule;
            }
        }
        
        return closestRule;
    }
    
    applyTerrainToGrid() {
        // Regenerate terrain types and colors from stored values using current rules
        this.regenerateTerrainFromStoredValues();
        
        const hexes = this.hexgrid.querySelectorAll('.hex');
        
        hexes.forEach(hex => {
            const col = parseInt(hex.dataset.col);
            const row = parseInt(hex.dataset.row);
            const key = `${col},${row}`;
            
            if (this.terrainData.has(key)) {
                const terrain = this.terrainData.get(key);
                // Use setProperty with important to ensure terrain color shows
                hex.style.setProperty('background', terrain.color, 'important');
                hex.dataset.terrain = terrain.type;
            } else {
                hex.style.setProperty('background', '#2a2a2a', 'important');
                hex.dataset.terrain = '';
            }
        });
        
        // Always call updateValueVisualization to ensure terrain colors are properly applied
        // This ensures terrain colors use !important and are visible
        this.updateValueVisualization();
    }
    
    updateValueVisualization() {
        const hexes = this.hexgrid.querySelectorAll('.hex');
        
        if (!this.showValueOverlay) {
            // Restore terrain colors (and forest/swamp colors via CSS)
            hexes.forEach(hex => {
                const col = parseInt(hex.dataset.col);
                const row = parseInt(hex.dataset.row);
                const key = `${col},${row}`;
                
                // Explicitly restore terrain color if it exists
                // Don't remove the background first - just set it directly to avoid flicker
                if (this.terrainData.has(key)) {
                    const terrain = this.terrainData.get(key);
                    // Set terrain color with important, but CSS !important for forest/swamp will override
                    hex.style.setProperty('background', terrain.color, 'important');
                } else {
                    hex.style.setProperty('background', '#2a2a2a', 'important');
                }
                
                // The CSS rules for forest and swamp will override terrain color if applicable
            });
            return;
        }
        
        // Find min/max values across all hexes
        let minValue = Infinity;
        let maxValue = -Infinity;
        
        hexes.forEach(hex => {
            const col = parseInt(hex.dataset.col);
            const row = parseInt(hex.dataset.row);
            const key = `${col},${row}`;
            
            // Ensure value is calculated for this hex (even if it's empty)
            let hexData = this.hexData.get(key);
            let value = 0;
            
            if (hexData && hexData.value !== undefined) {
                value = hexData.value;
            } else {
                // Calculate value on the fly if not stored
                value = this.calculateHexValue(col, row);
                // Store it for future use
                if (!hexData) {
                    hexData = {};
                    this.hexData.set(key, hexData);
                }
                hexData.value = value;
            }
            
            if (value < minValue) minValue = value;
            if (value > maxValue) maxValue = value;
        });
        
        // If all values are the same, use a default range
        if (minValue === maxValue) {
            minValue = 0;
            maxValue = Math.max(1, minValue + 1);
        }
        
        const valueRange = maxValue - minValue;
        
        // Apply monochromatic black-to-white gradient to each hex
        hexes.forEach(hex => {
            const col = parseInt(hex.dataset.col);
            const row = parseInt(hex.dataset.row);
            const key = `${col},${row}`;
            
            // Ensure value is calculated for this hex (even if it's empty)
            let hexData = this.hexData.get(key);
            let value = 0;
            
            if (hexData && hexData.value !== undefined) {
                value = hexData.value;
            } else {
                // Calculate value on the fly if not stored
                value = this.calculateHexValue(col, row);
                // Store it for future use
                if (!hexData) {
                    hexData = {};
                    this.hexData.set(key, hexData);
                }
                hexData.value = value;
            }
            
            // Normalize value to 0-1 range
            const normalized = valueRange > 0 ? (value - minValue) / valueRange : 0;
            
            // Monochromatic gradient: black (0) → white (1)
            // Map normalized value (0-1) to grayscale (0-255)
            const gray = Math.floor(normalized * 255);
            
            // Use setProperty with important flag to override forest/swamp colors
            hex.style.setProperty('background', `rgb(${gray}, ${gray}, ${gray})`, 'important');
        });
    }
    
    regenerateTerrainFromStoredValues() {
        // Regenerate terrain types and colors from stored noise values using current rules
        // This is called when terrain rules change but we want to keep the same noise values
        this.terrainData.forEach((terrain, key) => {
            if (terrain.value !== undefined) {
                // Re-evaluate the stored value against current rules
                const matchedTerrain = this.getTerrainForValue(terrain.value);
                terrain.type = matchedTerrain.name;
                terrain.color = matchedTerrain.color;
            }
        });
    }
    
    clearTerrain() {
        this.terrainData.clear();
        const hexes = this.hexgrid.querySelectorAll('.hex');
        hexes.forEach(hex => {
            hex.style.background = '#2a2a2a';
            hex.dataset.terrain = '';
        });
    }
    
    updateLabelVisibility() {
        // Only toggle coordinate labels, not icons or wealth tickers
        const coordinateLabels = this.hexgrid.querySelectorAll('.coordinate-label');
        coordinateLabels.forEach(label => {
            label.style.display = this.showLabels ? 'inline-block' : 'none';
            label.style.visibility = this.showLabels ? 'visible' : 'hidden';
        });
    }
    
    updateResourceIconVisibility() {
        // Toggle resource icon visibility via CSS class
        const hexes = this.hexgrid.querySelectorAll('.hex');
        hexes.forEach(hex => {
            if (this.showResourceIcons) {
                hex.classList.remove('hide-resource-icons');
            } else {
                hex.classList.add('hide-resource-icons');
            }
        });
    }
    
    updateSettlementIconVisibility() {
        // Toggle settlement icon visibility via CSS class
        const hexes = this.hexgrid.querySelectorAll('.hex');
        hexes.forEach(hex => {
            if (this.showSettlementIcons) {
                hex.classList.remove('hide-settlement-icons');
            } else {
                hex.classList.add('hide-settlement-icons');
            }
        });
    }
    
    updateResourceIconVisibility() {
        // Toggle resource icon visibility via CSS class
        const hexes = this.hexgrid.querySelectorAll('.hex');
        hexes.forEach(hex => {
            if (this.showResourceIcons) {
                hex.classList.remove('hide-resource-icons');
            } else {
                hex.classList.add('hide-resource-icons');
            }
        });
    }
    
    setupPanZoom() {
        // Pan with mouse drag
        this.viewport.addEventListener('mousedown', (e) => {
            if (e.button === 0) { // Left mouse button
                this.isPanning = true;
                this.startMouseX = e.clientX;
                this.startMouseY = e.clientY;
                this.startPanX = this.panX;
                this.startPanY = this.panY;
                this.viewport.style.cursor = 'grabbing';
            }
        });
        
        this.viewport.addEventListener('mousemove', (e) => {
            if (this.isPanning) {
                const deltaX = e.clientX - this.startMouseX;
                const deltaY = e.clientY - this.startMouseY;
                this.panX = this.startPanX + deltaX;
                this.panY = this.startPanY + deltaY;
                this.updateTransform();
            }
        });
        
        this.viewport.addEventListener('mouseup', () => {
            this.isPanning = false;
            this.viewport.style.cursor = 'grab';
        });
        
        this.viewport.addEventListener('mouseleave', () => {
            this.isPanning = false;
            this.viewport.style.cursor = 'grab';
        });
        
        // Zoom with mouse wheel
        this.viewport.addEventListener('wheel', (e) => {
            e.preventDefault();
            const delta = e.deltaY > 0 ? 0.9 : 1.1;
            const rect = this.viewport.getBoundingClientRect();
            const mouseX = e.clientX - rect.left;
            const mouseY = e.clientY - rect.top;
            
            // Get the point in the grid's coordinate space before zoom
            const gridX = (mouseX - this.panX) / this.scale;
            const gridY = (mouseY - this.panY) / this.scale;
            
            // Apply zoom
            this.scale *= delta;
            this.scale = Math.max(0.1, Math.min(5, this.scale)); // Limit zoom
            
            // Adjust pan to zoom towards mouse position
            this.panX = mouseX - gridX * this.scale;
            this.panY = mouseY - gridY * this.scale;
            
            this.updateTransform();
        });
    }
    
    generateGrid() {
        if (!this.hexgrid) {
            console.error('Hexgrid element not found!');
            console.error('Tried to find element with id="hexgrid"');
            console.error('Available elements:', document.getElementById('hexgrid'));
            return;
        }
        
        console.log('Generating grid:', this.width, 'x', this.height);
        console.log('Hexgrid element:', this.hexgrid);
        console.log('Hexgrid container:', this.container);
        console.log('Hexgrid container dimensions:', this.container ? {
            width: this.container.offsetWidth,
            height: this.container.offsetHeight,
            clientWidth: this.container.clientWidth,
            clientHeight: this.container.clientHeight
        } : 'N/A');
        
        // Ensure hexgrid is visible
        if (this.hexgrid) {
            this.hexgrid.style.display = 'block';
            this.hexgrid.style.visibility = 'visible';
            this.hexgrid.style.opacity = '1';
        }
        
        this.hexgrid.innerHTML = '';
        
        // Calculate hexagon dimensions for flat-top hexagons
        // Using adjustable aspect ratio
        const hexWidth = this.hexSize;
        const hexHeight = this.hexSize / this.aspectRatio;
        
        // Spacing calculations using adjustable multipliers
        const hexHorizontalSpacing = hexWidth * this.horizontalSpacing;
        const hexVerticalSpacing = hexHeight * this.verticalSpacing;
        // Offset can be relative to height or vertical spacing for consistency
        const oddColumnOffset = this.offsetRelativeToSpacing 
            ? hexVerticalSpacing * this.oddColumnOffset 
            : hexHeight * this.oddColumnOffset;
        
        // Update calculated values display
        document.getElementById('calcWidth').textContent = hexWidth.toFixed(2);
        document.getElementById('calcHeight').textContent = hexHeight.toFixed(2);
        document.getElementById('calcHSpacing').textContent = hexHorizontalSpacing.toFixed(2);
        document.getElementById('calcVSpacing').textContent = hexVerticalSpacing.toFixed(2);
        document.getElementById('calcOffset').textContent = oddColumnOffset.toFixed(2);
        
        // Set hex size via CSS variable
        this.hexgrid.style.setProperty('--hex-size', `${this.hexSize}px`);
        this.hexgrid.style.setProperty('--hex-height', `${hexHeight}px`);
        this.hexgrid.style.setProperty('--gap', `${this.gap}px`);
        
        const totalWidth = this.width;
        const totalHeight = this.height;
        
        
        for (let row = 0; row < totalHeight; row++) {
            for (let col = 0; col < totalWidth; col++) {
                const hex = document.createElement('div');
                hex.className = 'hex';
                
                // Set default background color (will be overridden by terrain if generated)
                hex.style.background = '#2a2a2a';
                hex.style.display = 'block';
                hex.style.visibility = 'visible';
                hex.style.opacity = '1';
                
                // Calculate position for flat-top hexagons
                // Each column has consistent vertical spacing
                // Odd columns are offset by a fixed amount (doesn't affect spacing within column)
                const isEvenCol = col % 2 === 0;
                const x = col * hexHorizontalSpacing;
                // Vertical spacing is consistent within each column
                // Odd columns start at offset, but spacing between rows is the same
                const baseY = row * hexVerticalSpacing;
                const y = baseY + (isEvenCol ? 0 : oddColumnOffset);
                
                hex.style.width = `${hexWidth}px`;
                hex.style.height = `${hexHeight}px`;
                hex.style.position = 'absolute';
                hex.style.left = `${x}px`;
                hex.style.top = `${y}px`;
                
                // Generate coordinate label (format: 0101 = column 01, row 01)
                // Columns and rows are 1-indexed for display
                const colNum = col + 1;
                const rowNum = row + 1;
                const coordinate = colNum.toString().padStart(2, '0') + rowNum.toString().padStart(2, '0');
                
                // Create separate element for coordinate label (so it doesn't affect icons)
                const coordinateLabel = document.createElement('span');
                coordinateLabel.className = 'coordinate-label';
                coordinateLabel.textContent = coordinate;
                coordinateLabel.style.color = '#ffffff';
                coordinateLabel.style.textShadow = '0 0 2px rgba(0, 0, 0, 0.8)';
                coordinateLabel.style.pointerEvents = 'none';
                coordinateLabel.style.zIndex = '1';
                hex.appendChild(coordinateLabel);
                
                // Add coordinates as data attributes
                hex.dataset.row = row;
                hex.dataset.col = col;
                hex.dataset.coordinate = coordinate;
                
                // Apply terrain if it exists
                const terrainKey = `${col},${row}`;
                if (this.terrainData.has(terrainKey)) {
                    const terrain = this.terrainData.get(terrainKey);
                    hex.style.setProperty('background', terrain.color, 'important');
                    hex.dataset.terrain = terrain.type;
                }
                
                // Apply hex data (towns, forests, swamps, roads, lairs, resources, etc.)
                if (this.hexData.has(terrainKey)) {
                    const data = this.hexData.get(terrainKey);
                    
                    // Apply forest/swamp visuals
                    if (data.forest) {
                        hex.classList.add('has-forest');
                    }
                    if (data.swamp) {
                        hex.classList.add('has-swamp');
                    }
                    
                    if (data.town) {
                        hex.classList.add('has-town');
                        const town = typeof data.town === 'object' ? data.town : { size: 'settlement' };
                        const size = town.size || 'settlement';
                        this.updateTownSizeVisual(hex, size);
                        
                        // Ensure settlement icons are visible if enabled
                        if (this.showSettlementIcons) {
                            hex.classList.remove('hide-settlement-icons');
                        }
                        
                        // Set title for ruins
                        if (size === 'ruin') {
                            const ruinData = data.ruin;
                            const preservedWealth = ruinData?.wealth || 0;
                            hex.title = `Ruins\nFormerly: ${town.name || 'Town'}\nPreserved Wealth: ${this.formatNumber(preservedWealth)}`;
                        }
                    }
                    if (data.forest) {
                        hex.classList.add('has-forest');
                    }
                    if (data.swamp) {
                        hex.classList.add('has-swamp');
                    }
                    if (data.road && typeof data.road === 'object') {
                        hex.classList.add('has-road');
                    }
                    if (data.lair) {
                        hex.classList.add('has-lair');
                    }
                    if (data.resource) {
                        hex.classList.add(`has-resource-${data.resource}`);
                    }
                }
                
                // Add click handler for placement and selection
                hex.addEventListener('click', (e) => {
                    this.handleHexClick(hex, col, row, e);
                });
                
                // Add right-click handler for deleting towns
                hex.addEventListener('contextmenu', (e) => {
                    e.preventDefault();
                    this.handleHexClick(hex, col, row, e);
                });
                
                this.hexgrid.appendChild(hex);
            }
        }
        
        console.log('Hexes created:', this.hexgrid.children.length);
        console.log('First hex:', this.hexgrid.firstElementChild);
        if (this.hexgrid.firstElementChild) {
            const firstHex = this.hexgrid.firstElementChild;
            console.log('First hex styles:', {
                display: window.getComputedStyle(firstHex).display,
                visibility: window.getComputedStyle(firstHex).visibility,
                opacity: window.getComputedStyle(firstHex).opacity,
                width: firstHex.offsetWidth,
                height: firstHex.offsetHeight,
                left: firstHex.style.left,
                top: firstHex.style.top
            });
        }
        
        // Update container size to fit all hexes
        // Account for offset columns - the last column might extend further vertically
        const maxColOffset = (totalWidth - 1) % 2 === 0 ? 0 : hexHeight / 2;
        const gridWidth = (totalWidth - 1) * hexHorizontalSpacing + hexWidth;
        const gridHeight = (totalHeight - 1) * hexVerticalSpacing + hexHeight + maxColOffset;
        
        this.hexgrid.style.width = `${gridWidth}px`;
        this.hexgrid.style.height = `${gridHeight}px`;
        
        console.log('Grid dimensions set:', {
            gridWidth,
            gridHeight,
            hexWidth,
            hexHeight
        });
        
        // Center the grid initially (but don't fail if it doesn't work)
        try {
            this.centerGrid();
        } catch (e) {
            console.error('Error centering grid:', e);
            // Set default position if centering fails
            this.panX = 0;
            this.panY = 0;
            this.updateTransform();
        }
        
        // Update road visuals if roads exist
        setTimeout(() => {
            let hasRoads = false;
            this.hexData.forEach(data => {
                if (data.road) {
                    hasRoads = true;
                }
            });
            if (hasRoads) {
                this.updateRoadVisuals();
            }
        }, 0);
        
        // Update label visibility based on current setting
        this.updateLabelVisibility();
        
        // Update value visualization if overlay is active
        if (this.showValueOverlay) {
            this.updateValueVisualization();
        }
    }
    
    centerGrid() {
        const containerRect = this.container.getBoundingClientRect();
        const gridWidth = parseFloat(this.hexgrid.style.width) || 0;
        const gridHeight = parseFloat(this.hexgrid.style.height) || 0;
        
        // Center the grid in the viewport
        // Transform origin is at top-left (0,0), so we center manually
        // Ensure scale is valid
        if (!this.scale || this.scale <= 0) {
            this.scale = 1;
        }
        
        // Only center if container has dimensions
        if (containerRect.width > 0 && containerRect.height > 0) {
            this.panX = (containerRect.width - gridWidth * this.scale) / 2;
            this.panY = (containerRect.height - gridHeight * this.scale) / 2;
        } else {
            // If container has no dimensions, start at origin
            this.panX = 0;
            this.panY = 0;
            console.warn('Container has no dimensions, starting at origin');
        }
        
        console.log('Centering grid:', {
            containerWidth: containerRect.width,
            containerHeight: containerRect.height,
            gridWidth,
            gridHeight,
            scale: this.scale,
            panX: this.panX,
            panY: this.panY
        });
        
        this.updateTransform();
    }
    
    updateTransform() {
        this.hexgrid.style.transform = `translate(${this.panX}px, ${this.panY}px) scale(${this.scale})`;
        this.hexgrid.style.transformOrigin = '0 0';
        
        // Sync ticker layer transform with hexgrid
        if (this.tickerLayer) {
            this.tickerLayer.style.transform = `translate(${this.panX}px, ${this.panY}px) scale(${this.scale})`;
            this.tickerLayer.style.transformOrigin = '0 0';
        }
        
        // Roads SVG is a child of hexgrid, so it inherits the transform automatically
        // We just need to ensure it doesn't have its own transform
        const roadsLayer = this.hexgrid.querySelector('.roads-layer');
        if (roadsLayer) {
            roadsLayer.style.transform = 'none';
            roadsLayer.style.transformOrigin = '0 0';
        }
    }
    
    resetView() {
        this.scale = 1;
        this.centerGrid();
    }
    
    handleResize() {
        // On resize, maintain current view but ensure grid stays within bounds
        // The viewport container will crop the content automatically due to overflow: hidden
        this.updateTransform();
    }
    
    setupPlacementSystem() {
        const placeSettlerBtn = document.getElementById('placeSettler');
        const placeTownBtn = document.getElementById('placeTown');
        const placeForestBtn = document.getElementById('placeForest');
        const placeSwampBtn = document.getElementById('placeSwamp');
        const placeLairBtn = document.getElementById('placeLair');
        const cancelPlacementBtn = document.getElementById('cancelPlacement');
        
        // Terrain limit inputs
        const forestMaxElevationInput = document.getElementById('forestMaxElevation');
        const swampMinElevationInput = document.getElementById('swampMinElevation');
        const swampMaxElevationInput = document.getElementById('swampMaxElevation');
        
        if (forestMaxElevationInput) {
            forestMaxElevationInput.value = this.forestMaxElevation;
            forestMaxElevationInput.addEventListener('input', (e) => {
                this.forestMaxElevation = parseFloat(e.target.value);
            });
        }
        
        if (swampMinElevationInput) {
            swampMinElevationInput.value = this.swampMinElevation;
            swampMinElevationInput.addEventListener('input', (e) => {
                this.swampMinElevation = parseFloat(e.target.value);
            });
        }
        
        if (swampMaxElevationInput) {
            swampMaxElevationInput.value = this.swampMaxElevation;
            swampMaxElevationInput.addEventListener('input', (e) => {
                this.swampMaxElevation = parseFloat(e.target.value);
            });
        }
        
        // Growth parameter inputs
        const forestDecayRateInput = document.getElementById('forestDecayRate');
        const forestMountainPenaltyInput = document.getElementById('forestMountainPenalty');
        const forestMinStrengthInput = document.getElementById('forestMinStrength');
        const swampDecayRateInput = document.getElementById('swampDecayRate');
        const swampMountainPenaltyInput = document.getElementById('swampMountainPenalty');
        const swampMinStrengthInput = document.getElementById('swampMinStrength');
        
        if (forestDecayRateInput) {
            forestDecayRateInput.value = this.forestDecayRate;
            forestDecayRateInput.addEventListener('input', (e) => {
                this.forestDecayRate = parseFloat(e.target.value);
            });
        }
        
        if (forestMountainPenaltyInput) {
            forestMountainPenaltyInput.value = this.forestMountainPenalty;
            forestMountainPenaltyInput.addEventListener('input', (e) => {
                this.forestMountainPenalty = parseFloat(e.target.value);
            });
        }
        
        if (forestMinStrengthInput) {
            forestMinStrengthInput.value = this.forestMinStrength;
            forestMinStrengthInput.addEventListener('input', (e) => {
                this.forestMinStrength = parseFloat(e.target.value);
            });
        }
        
        if (swampDecayRateInput) {
            swampDecayRateInput.value = this.swampDecayRate;
            swampDecayRateInput.addEventListener('input', (e) => {
                this.swampDecayRate = parseFloat(e.target.value);
            });
        }
        
        if (swampMountainPenaltyInput) {
            swampMountainPenaltyInput.value = this.swampMountainPenalty;
            swampMountainPenaltyInput.addEventListener('input', (e) => {
                this.swampMountainPenalty = parseFloat(e.target.value);
            });
        }
        
        if (swampMinStrengthInput) {
            swampMinStrengthInput.value = this.swampMinStrength;
            swampMinStrengthInput.addEventListener('input', (e) => {
                this.swampMinStrength = parseFloat(e.target.value);
            });
        }
        
        const activatePlacementMode = (mode, button) => {
            // Deactivate all placement buttons
            [placeSettlerBtn, placeTownBtn, placeForestBtn, placeSwampBtn, placeLairBtn].forEach(btn => {
                if (btn) btn.classList.remove('active');
            });
            
            if (this.placementMode === mode) {
                this.placementMode = null;
                if (cancelPlacementBtn) cancelPlacementBtn.style.display = 'none';
            } else {
                this.placementMode = mode;
                if (button) button.classList.add('active');
                if (cancelPlacementBtn) cancelPlacementBtn.style.display = 'block';
            }
        };
        
        if (placeSettlerBtn) {
            placeSettlerBtn.addEventListener('click', () => {
                activatePlacementMode('settler', placeSettlerBtn);
            });
        }
        
        if (placeTownBtn) {
            placeTownBtn.addEventListener('click', () => {
                activatePlacementMode('town', placeTownBtn);
            });
        }
        
        if (placeForestBtn) {
            placeForestBtn.addEventListener('click', () => {
                activatePlacementMode('forest', placeForestBtn);
            });
        }
        
        if (placeSwampBtn) {
            placeSwampBtn.addEventListener('click', () => {
                activatePlacementMode('swamp', placeSwampBtn);
            });
        }
        
        if (placeLairBtn) {
            placeLairBtn.addEventListener('click', () => {
                activatePlacementMode('lair', placeLairBtn);
            });
        }
        
        if (cancelPlacementBtn) {
            cancelPlacementBtn.addEventListener('click', () => {
                this.placementMode = null;
                [placeSettlerBtn, placeTownBtn, placeForestBtn, placeSwampBtn, placeLairBtn].forEach(btn => {
                    if (btn) btn.classList.remove('active');
                });
                cancelPlacementBtn.style.display = 'none';
            });
        }
        
        // Setup undo button
        const undoBtn = document.getElementById('undoPlacement');
        if (undoBtn) {
            undoBtn.addEventListener('click', () => {
                this.undoLastPlacement();
            });
        }
        
        // Setup road buttons
        const generateRoadsBtn = document.getElementById('generateRoads');
        const clearRoadsBtn = document.getElementById('clearRoads');
        
        if (generateRoadsBtn) {
            generateRoadsBtn.addEventListener('click', () => {
                this.generateRoads();
            });
        }
        
        if (clearRoadsBtn) {
            clearRoadsBtn.addEventListener('click', () => {
                this.clearRoads();
            });
        }
        
    }
    
    undoLastPlacement() {
        if (this.undoStack.length === 0) {
            alert('Nothing to undo');
            return;
        }
        
        const lastOperation = this.undoStack.pop();
        
        if (lastOperation.type === 'place') {
            // Remove the feature from all affected hexes
            lastOperation.affectedHexes.forEach(key => {
                if (this.hexData.has(key)) {
                    const data = this.hexData.get(key);
                    if (data[lastOperation.featureType]) {
                        delete data[lastOperation.featureType];
                        // Remove hex data entry if it's now empty
                        if (Object.keys(data).length === 0) {
                            this.hexData.delete(key);
                        }
                    }
                    
                    // Update visual indicator
                    const hex = this.hexgrid.querySelector(`[data-coordinate="${this.getCoordinateFromKey(key)}"]`);
                    if (hex) {
                        if (lastOperation.featureType === 'forest') {
                            hex.classList.remove('has-forest');
                        } else if (lastOperation.featureType === 'swamp') {
                            hex.classList.remove('has-swamp');
                        }
                    }
                }
            });
        }
        
        // Hide undo button if stack is empty
        if (this.undoStack.length === 0) {
            const undoBtn = document.getElementById('undoPlacement');
            if (undoBtn) {
                undoBtn.style.display = 'none';
            }
        }
        
        // Update JSON editor if a selected hex was affected
        if (this.selectedHex && lastOperation.affectedHexes.includes(this.selectedHex)) {
            this.updateJsonEditor(this.selectedHex);
        }
    }
    
    handleHexClick(hex, col, row, event) {
        const key = `${col},${row}`;
        
        // Prevent panning when clicking on hexes
        event.stopPropagation();
        
        // Right-click to delete town (if not in placement mode)
        if (event.button === 2 || (event.ctrlKey && event.button === 0)) {
            if (this.hexData.has(key) && this.hexData.get(key).town) {
                this.deleteTown(key);
                event.preventDefault();
                return;
            }
        }
        
        if (this.placementMode === 'settler') {
            // Place a settler agent at this location
            // Can be placed before simulation starts - will be active when simulation begins
            
            // Check if there's already a town here
            if (this.hexData.has(key) && this.hexData.get(key).town) {
                alert('Cannot place settler on an existing town');
                return;
            }
            
            // Create a settler agent
            const settlerId = `settler_${Date.now()}_${Math.random()}`;
            const settler = new SettlerAgent(settlerId, { col, row, key }, {
                population: 10,
                maxMoves: 10,
                pathDeviation: 0.3
            });
            
            // Add to simulation manager (create if needed)
            if (!this.simulationManager) {
                console.error('Simulation manager not initialized');
                return;
            }
            
            this.simulationManager.addAgent(settler);
            
            // Give the settler an initial goal so it starts moving when simulation begins
            settler.findBestLocation(this);
            
            // Log event
            this.logEvent('settler_placed', {
                location: key,
                settlerId: settlerId,
                tick: this.eventLogger.currentTick
            });
            
            // Exit placement mode
            this.placementMode = null;
            const placeSettlerBtn = document.getElementById('placeSettler');
            if (placeSettlerBtn) placeSettlerBtn.classList.remove('active');
            const cancelPlacementBtn = document.getElementById('cancelPlacement');
            if (cancelPlacementBtn) cancelPlacementBtn.style.display = 'none';
            
            console.log(`Placed settler at ${key}, goal:`, settler.goal);
            console.log(`Settler agents in manager:`, this.simulationManager.agents.filter(a => a.type === 'settler').length);
            
            // Update visuals to show the settler immediately (even if simulation not running)
            this.simulationManager.updateAgentVisuals();
        } else if (this.placementMode === 'town') {
            // Place or remove town
            if (this.hexData.has(key) && this.hexData.get(key).town) {
                // Remove town
                this.deleteTown(key);
            } else {
                // Add town
                if (!this.hexData.has(key)) {
                    this.hexData.set(key, {});
                }
                // Initialize town with default values
                if (!this.hexData.get(key).town) {
                    this.hexData.get(key).town = {
                        size: 'settlement',
                        population: 10,
                        name: `Settlement ${key}`,
                        tradeRoutes: []
                    };
                } else if (typeof this.hexData.get(key).town === 'boolean') {
                    // Convert old boolean format to object
                    this.hexData.get(key).town = {
                        size: 'settlement',
                        population: 10,
                        name: `Settlement ${key}`,
                        tradeRoutes: []
                    };
                }
                hex.classList.add('has-town');
                this.updateTownSizeVisual(hex, this.hexData.get(key).town.size);
            }
            this.updateJsonEditor(key);
        } else if (this.placementMode === 'forest') {
            // Remove forest if it exists, otherwise place it
            if (this.hexData.has(key) && this.hexData.get(key).forest) {
                // Remove forest from this hex and all connected hexes
                this.removeTerrainFeature(key, 'forest', col, row);
            } else {
                // Seed forest and grow it
                this.growTerrainFeature(key, 'forest', col, row);
            }
        } else if (this.placementMode === 'swamp') {
            // Remove swamp if it exists, otherwise place it
            if (this.hexData.has(key) && this.hexData.get(key).swamp) {
                // Remove swamp from this hex and all connected hexes
                this.removeTerrainFeature(key, 'swamp', col, row);
            } else {
                // Seed swamp and grow it
                this.growTerrainFeature(key, 'swamp', col, row);
            }
        } else if (this.placementMode === 'lair') {
            // Place or remove lair
            if (this.hexData.has(key) && this.hexData.get(key).lair) {
                // Remove lair
                const data = this.hexData.get(key);
                delete data.lair;
                if (Object.keys(data).length === 0) {
                    this.hexData.delete(key);
                }
                hex.classList.remove('has-lair');
                // Update adjacent hexes traversability
                this.updateAdjacentHexesForLair(key, false);
            } else {
                // Add lair
                if (!this.hexData.has(key)) {
                    this.hexData.set(key, {});
                }
                this.hexData.get(key).lair = true;
                hex.classList.add('has-lair');
                // Update adjacent hexes traversability
                this.updateAdjacentHexesForLair(key, true);
            }
            this.updateJsonEditor(key);
        } else {
            // Select hex for editing - switch to Data tab
            this.selectedHex = key;
            this.updateJsonEditor(key);
            // Switch to Data tab
            const dataTabButton = document.getElementById('tab-data-btn');
            if (dataTabButton) {
                const tab = new bootstrap.Tab(dataTabButton);
                tab.show();
            }
        }
    }
    
    growTerrainFeature(seedKey, featureType, seedCol, seedRow) {
        // Get terrain value for seed hex
        const seedTerrainKey = `${seedCol},${seedRow}`;
        if (!this.terrainData.has(seedTerrainKey)) {
            alert('Please generate terrain first before placing ' + featureType);
            return;
        }
        
        const seedTerrain = this.terrainData.get(seedTerrainKey);
        const seedTerrainValue = seedTerrain.value;
        const seedTerrainType = seedTerrain.type;
        
        // Check if terrain type is water (cannot place forests/swamps on water)
        const waterTypes = ['Deep Ocean', 'Ocean', 'Coast'];
        
        if (waterTypes.includes(seedTerrainType)) {
            alert(`${featureType.charAt(0).toUpperCase() + featureType.slice(1)} cannot be placed on ${seedTerrainType}`);
            return;
        }
        
        // Check if seed hex is valid for this feature type
        if (featureType === 'forest' && seedTerrainValue > this.forestMaxElevation) {
            alert('Forest cannot grow above elevation ' + this.forestMaxElevation.toFixed(2));
            return;
        }
        
        if (featureType === 'swamp' && (seedTerrainValue < this.swampMinElevation || seedTerrainValue > this.swampMaxElevation)) {
            alert(`Swamp can only grow between ${this.swampMinElevation.toFixed(2)} and ${this.swampMaxElevation.toFixed(2)} elevation`);
            return;
        }
        
        // Store state before placement for undo
        const affectedHexes = new Set();
        
        // Use gradient descent to grow the feature with decay
        const visited = new Set();
        const initialStrength = featureType === 'forest' ? this.forestInitialStrength : this.swampInitialStrength;
        const queue = [{ col: seedCol, row: seedRow, value: seedTerrainValue, strength: initialStrength }];
        visited.add(seedKey);
        
        // Get all adjacent hex positions (flat-top hexagon neighbors)
        const getNeighbors = (col, row) => {
            const isEvenCol = col % 2 === 0;
            return [
                { col: col - 1, row: row }, // Left
                { col: col + 1, row: row }, // Right
                { col: col, row: row - 1 }, // Up
                { col: col, row: row + 1 }, // Down
                { col: col - 1, row: isEvenCol ? row - 1 : row + 1 }, // Top-left or bottom-left
                { col: col + 1, row: isEvenCol ? row - 1 : row + 1 }  // Top-right or bottom-right
            ];
        };
        
        while (queue.length > 0) {
            const current = queue.shift();
            const currentKey = `${current.col},${current.row}`;
            
            // Track affected hex for undo
            affectedHexes.add(currentKey);
            
            // Mark this hex with the feature
            if (!this.hexData.has(currentKey)) {
                this.hexData.set(currentKey, {});
            }
            this.hexData.get(currentKey)[featureType] = true;
            
            // Update visual indicator
            const hex = this.hexgrid.querySelector(`[data-coordinate="${this.getCoordinateFromKey(currentKey)}"]`);
            if (hex) {
                if (featureType === 'forest') {
                    hex.classList.add('has-forest');
                } else if (featureType === 'swamp') {
                    hex.classList.add('has-swamp');
                }
            }
            
            // Check if strength is too low to continue
            const minStrength = featureType === 'forest' ? this.forestMinStrength : this.swampMinStrength;
            if (current.strength < minStrength) {
                continue; // Stop growing from this hex
            }
            
            // Check neighbors
            const neighbors = getNeighbors(current.col, current.row);
            for (const neighbor of neighbors) {
                const neighborKey = `${neighbor.col},${neighbor.row}`;
                
                // Skip if already visited or out of bounds
                if (visited.has(neighborKey)) continue;
                if (neighbor.col < 0 || neighbor.col >= this.width || neighbor.row < 0 || neighbor.row >= this.height) continue;
                
                // Get terrain value for neighbor
                if (!this.terrainData.has(neighborKey)) continue;
                const neighborTerrain = this.terrainData.get(neighborKey);
                const neighborValue = neighborTerrain.value;
                const neighborType = neighborTerrain.type;
                
                // Check if terrain type is water (cannot grow into water)
                const waterTypes = ['Deep Ocean', 'Ocean', 'Coast'];
                if (waterTypes.includes(neighborType)) {
                    continue; // Skip water
                }
                
                // Calculate new strength with decay
                const decayRate = featureType === 'forest' ? this.forestDecayRate : this.swampDecayRate;
                const mountainPenalty = featureType === 'forest' ? this.forestMountainPenalty : this.swampMountainPenalty;
                
                let newStrength = current.strength - decayRate;
                
                // Apply mountain penalty if crossing into mountains
                const mountainTypes = ['Mountains'];
                if (mountainTypes.includes(neighborType)) {
                    newStrength -= mountainPenalty;
                }
                
                // Check if strength is sufficient to grow
                if (newStrength < minStrength) {
                    continue; // Not enough strength to grow here
                }
                
                // Check terrain limits (relaxed for mountains with decay)
                let canGrow = false;
                if (featureType === 'forest') {
                    // Forest can grow to lower elevations, or over mountains with decay
                    if (mountainTypes.includes(neighborType)) {
                        // Allow crossing mountains if strength is high enough
                        canGrow = newStrength >= minStrength;
                    } else {
                        // Normal growth: prefer lower elevations
                        canGrow = neighborValue <= this.forestMaxElevation && neighborValue <= current.value + 0.1;
                    }
                } else if (featureType === 'swamp') {
                    // Swamp can grow within elevation range, or over mountains with decay
                    if (mountainTypes.includes(neighborType)) {
                        // Allow crossing mountains if strength is high enough
                        canGrow = newStrength >= minStrength;
                    } else {
                        // Normal growth: within elevation range
                        canGrow = neighborValue >= this.swampMinElevation && 
                                  neighborValue <= this.swampMaxElevation &&
                                  Math.abs(neighborValue - current.value) < 0.15;
                    }
                }
                
                if (canGrow) {
                    visited.add(neighborKey);
                    queue.push({ col: neighbor.col, row: neighbor.row, value: neighborValue, strength: newStrength });
                }
            }
        }
        
        // Store undo state
        this.undoStack.push({
            type: 'place',
            featureType: featureType,
            affectedHexes: Array.from(affectedHexes)
        });
        
        // Show undo button
        const undoBtn = document.getElementById('undoPlacement');
        if (undoBtn) {
            undoBtn.style.display = 'block';
        }
        
        // Update JSON editor if this hex is selected
        if (this.selectedHex === seedKey) {
            this.updateJsonEditor(seedKey);
        }
    }
    
    removeTerrainFeature(seedKey, featureType, seedCol, seedRow) {
        // Use BFS to find and remove all connected hexes with this feature
        const visited = new Set();
        const queue = [{ col: seedCol, row: seedRow }];
        visited.add(seedKey);
        
        // Get all adjacent hex positions (flat-top hexagon neighbors)
        const getNeighbors = (col, row) => {
            const isEvenCol = col % 2 === 0;
            return [
                { col: col - 1, row: row }, // Left
                { col: col + 1, row: row }, // Right
                { col: col, row: row - 1 }, // Up
                { col: col, row: row + 1 }, // Down
                { col: col - 1, row: isEvenCol ? row - 1 : row + 1 }, // Top-left or bottom-left
                { col: col + 1, row: isEvenCol ? row - 1 : row + 1 }  // Top-right or bottom-right
            ];
        };
        
        while (queue.length > 0) {
            const current = queue.shift();
            const currentKey = `${current.col},${current.row}`;
            
            // Remove feature from this hex
            if (this.hexData.has(currentKey)) {
                const data = this.hexData.get(currentKey);
                if (data[featureType]) {
                    delete data[featureType];
                    // Remove hex data entry if it's now empty
                    if (Object.keys(data).length === 0) {
                        this.hexData.delete(currentKey);
                    }
                }
            }
            
            // Update visual indicator
            const hex = this.hexgrid.querySelector(`[data-coordinate="${this.getCoordinateFromKey(currentKey)}"]`);
            if (hex) {
                if (featureType === 'forest') {
                    hex.classList.remove('has-forest');
                } else if (featureType === 'swamp') {
                    hex.classList.remove('has-swamp');
                }
            }
            
            // Check neighbors for connected features
            const neighbors = getNeighbors(current.col, current.row);
            for (const neighbor of neighbors) {
                const neighborKey = `${neighbor.col},${neighbor.row}`;
                
                // Skip if already visited or out of bounds
                if (visited.has(neighborKey)) continue;
                if (neighbor.col < 0 || neighbor.col >= this.width || neighbor.row < 0 || neighbor.row >= this.height) continue;
                
                // Check if neighbor has the same feature
                if (this.hexData.has(neighborKey) && this.hexData.get(neighborKey)[featureType]) {
                    visited.add(neighborKey);
                    queue.push({ col: neighbor.col, row: neighbor.row });
                }
            }
        }
        
        // Update JSON editor if this hex is selected
        if (this.selectedHex === seedKey) {
            this.updateJsonEditor(seedKey);
        }
    }
    
    setupJsonEditor() {
        const closeBtn = document.getElementById('closeJsonEditor');
        const saveBtn = document.getElementById('saveJsonData');
        const deleteBtn = document.getElementById('deleteHexData');
        const editor = document.getElementById('jsonEditor');
        
        // No close button needed - tabs handle navigation
        
        if (saveBtn) {
            saveBtn.addEventListener('click', () => {
                this.saveHexData();
            });
        }
        
        if (deleteBtn) {
            deleteBtn.addEventListener('click', () => {
                if (this.selectedHex && confirm('Delete all data for this hex?')) {
                    this.hexData.delete(this.selectedHex);
                    const hex = this.hexgrid.querySelector(`[data-coordinate="${this.getCoordinateFromKey(this.selectedHex)}"]`);
                    if (hex) {
                        hex.classList.remove('has-town', 'has-forest', 'has-swamp', 'has-road', 'has-lair');
                    }
                    this.updateJsonEditor(this.selectedHex);
                }
            });
        }
        
        if (editor) {
            editor.addEventListener('keydown', (e) => {
                if (e.ctrlKey && e.key === 's') {
                    e.preventDefault();
                    this.saveHexData();
                }
            });
        }
    }
    
    updateJsonEditor(key) {
        const editor = document.getElementById('jsonEditor');
        const coordinateSpan = document.getElementById('selectedHexCoordinate');
        
        if (!editor || !coordinateSpan) return;
        
        if (!key) {
            coordinateSpan.textContent = 'No hex selected';
            editor.value = '';
            return;
        }
        
        const [col, row] = key.split(',').map(Number);
        const colStr = (col + 1).toString().padStart(2, '0');
        const rowStr = (row + 1).toString().padStart(2, '0');
        const coordinate = colStr + rowStr;
        coordinateSpan.textContent = `Hex ${coordinate} (Col ${colStr}, Row ${rowStr})`;
        
        // Get data from hexData
        let data = this.hexData.get(key) || {};
        
        // Check if this is a ruin - if so, restructure the data
        const isRuin = data.town && data.town.size === 'ruin';
        if (isRuin && data.ruin) {
            // For ruins, move town details to ruin section and minimize town object
            const ruinData = { ...data };
            // Keep ruin data separate
            // Town should only have size: 'ruin'
            if (ruinData.town) {
                ruinData.town = { size: 'ruin' };
            }
            data = ruinData;
        }
        
        // Add traversability and terrain data
        const baseTraversability = this.baseTraversabilityValues.get(key) || 3;
        const traversability = this.traversableValues.get(key) || baseTraversability;
        const effectiveTraversability = this.getTraversabilityValue(key, col, row);
        const terrain = this.terrainData.get(key);
        
        // Build display data
        const displayData = { ...data };
        displayData.traversability = traversability;
        displayData.baseTraversability = baseTraversability;
        displayData.effectiveTraversability = effectiveTraversability;
        if (terrain) {
            displayData.terrainValue = terrain.value;
            displayData.terrainType = terrain.type;
        }
        
        // Add road data if exists
        if (data.road && typeof data.road === 'object') {
            displayData.road = {
                tier: data.road.tier || 'trail',
                lastUsed: data.road.lastUsed || 0,
                traversability: data.road.traversability || effectiveTraversability
            };
        }
        
        // Check if there's a visual resource indicator that's not in the data
        // This can happen if the visual was added but data wasn't stored properly
        const hex = this.hexgrid.querySelector(`[data-coordinate="${coordinate}"]`);
        if (hex) {
            const resourceTypes = ['fish', 'gold', 'timber', 'coal'];
            for (const resourceType of resourceTypes) {
                if (hex.classList.contains(`has-resource-${resourceType}`)) {
                    // Visual indicator exists but data doesn't have it
                    if (!data.resource || data.resource !== resourceType) {
                        // Sync the data with the visual
                        if (!data || Object.keys(data).length === 0) {
                            data = {};
                        }
                        data.resource = resourceType;
                        // Look up the resource value from config
                        if (this.resourceConfig && this.resourceConfig[resourceType]) {
                            data.resourceValue = this.resourceConfig[resourceType].value;
                        }
                        // Store the synced data
                        this.hexData.set(key, data);
                        console.log(`[Data Sync] Synced resource ${resourceType} from visual to data for hex ${key}`);
                    }
                }
            }
        }
        
        // Get population data if this is a town (but not for ruins)
        let population = null;
        if (data.town && !isRuin && this.populationSystem) {
            const popData = this.populationSystem.towns.get(key);
            if (popData) {
                population = popData.population;
            }
        }
        // For ruins, population is always 0 and shown in ruin section
        if (population !== null && !isRuin) {
            displayData.population = population;
        }
        
        // Build comprehensive hex data object
        const hexData = {
            hex: coordinate,
            col: colStr,
            row: rowStr,
            ...displayData
        };
        
        // For ruins, ensure town is minimal
        if (isRuin && hexData.town) {
            hexData.town = { size: 'ruin' };
        }
        
        // Add any other properties from hexData (town, forest, swamp, lair, etc.)
        Object.keys(data).forEach(prop => {
            if (!['resource', 'resourceValue', 'value', 'wealth', 'road'].includes(prop)) {
                hexData[prop] = data[prop];
            }
        });
        
        // For ruins, ensure town stays minimal after adding other properties
        if (isRuin && hexData.town) {
            hexData.town = { size: 'ruin' };
        }
        
        try {
            editor.value = JSON.stringify(hexData, null, 2);
        } catch (e) {
            editor.value = '{}';
        }
    }
    
    saveHexData() {
        const editor = document.getElementById('jsonEditor');
        const key = this.selectedHex;
        
        if (!editor || !key) return;
        
        try {
            const fullData = JSON.parse(editor.value);
            
            // Extract terrain type if present and update terrainData
            if (fullData.terrainType) {
                const terrain = this.terrainData.get(key);
                if (terrain) {
                    terrain.type = fullData.terrainType;
                    // Update the visual terrain color based on the type
                    const terrainRule = this.terrainRules.find(r => r.name === fullData.terrainType);
                    if (terrainRule) {
                        terrain.color = terrainRule.color;
                        const [col, row] = key.split(',').map(Number);
                        const coordinate = (col + 1).toString().padStart(2, '0') + (row + 1).toString().padStart(2, '0');
                        const hex = this.hexgrid.querySelector(`[data-coordinate="${coordinate}"]`);
                        if (hex) {
                            hex.style.background = terrainRule.color;
                            hex.dataset.terrain = fullData.terrainType;
                        }
                    }
                }
            }
            
            // Extract hexData properties (exclude display-only fields like hex, col, row, terrainType)
            const data = {};
            Object.keys(fullData).forEach(k => {
                if (!['hex', 'col', 'row', 'terrainType'].includes(k)) {
                    data[k] = fullData[k];
                }
            });
            
            // Remove null values
            Object.keys(data).forEach(k => {
                if (data[k] === null) {
                    delete data[k];
                }
            });
            
            if (Object.keys(data).length === 0) {
                this.hexData.delete(key);
            } else {
                this.hexData.set(key, data);
            }
            
            // Recalculate value if resource or resourceValue changed
            if (fullData.resource !== undefined || fullData.resourceValue !== undefined) {
                this.updateAllHexValues();
            }
            
            // Update visual indicators
            const [col, row] = key.split(',').map(Number);
            const coordinate = (col + 1).toString().padStart(2, '0') + (row + 1).toString().padStart(2, '0');
            const hex = this.hexgrid.querySelector(`[data-coordinate="${coordinate}"]`);
            
            if (hex) {
                // Update all visual indicators
                hex.classList.toggle('has-town', !!data.town);
                hex.classList.toggle('has-forest', !!data.forest);
                hex.classList.toggle('has-swamp', !!data.swamp);
                hex.classList.toggle('has-lair', !!data.lair);
                // Update resource indicators (remove all first, then add the current one)
                hex.classList.remove('has-resource-fish', 'has-resource-gold', 'has-resource-timber', 'has-resource-coal');
                if (data.resource) {
                    hex.classList.add(`has-resource-${data.resource}`);
                }
            }
            
            // Update value visualization if overlay is active
            if (this.showValueOverlay) {
                this.updateValueVisualization();
            }
        } catch (e) {
            alert('Invalid JSON: ' + e.message);
        }
    }
    
    // Helper methods for simulation system
    logEvent(type, data = {}) {
        this.eventLogger.logEvent(type, data);
    }
    
    updateHexVisuals(key) {
        const hex = this.hexgrid.querySelector(`[data-coordinate="${this.getCoordinateFromKey(key)}"]`);
        if (!hex) return;
        
        const hexData = this.hexData.get(key);
        if (hexData) {
            // Update town display
            if (hexData.town) {
                const town = typeof hexData.town === 'object' ? hexData.town : { size: 'settlement', population: 10 };
                const size = town.size || 'settlement';
                const isRuin = size === 'ruin';
                
                // Check if it's a ruin FIRST - handle ruins separately
                if (isRuin) {
                    // For ruins, show the ruin emoji but remove other settlement elements
                    const ruinData = hexData.ruin || {};
                    const preservedWealth = ruinData.wealth || 0;
                    const formerName = ruinData.formerName || town.name || 'Town';
                    const fromWar = ruinData.fromWar || false;
                    hex.title = `Ruins\nFormerly: ${formerName}\nPreserved Wealth: ${this.formatNumber(preservedWealth)}`;
                    
                    // ALWAYS remove tickers for ruins - ensure they're gone
                    this.removeTownPopulationTicker(hex);
                    this.removeTownWealthTicker(hex);
                    
                    // Remove other town size classes but keep town-ruin for the emoji
                    hex.classList.remove('has-town');
                    hex.classList.remove('town-settlement', 'town-hamlet', 'town-town', 'town-city', 'town-keep');
                    // Add town-ruin class to show the emoji
                    hex.classList.add('town-ruin');
                    // Add war-ruin class if it's from war
                    if (fromWar) {
                        hex.classList.add('town-ruin-war');
                    } else {
                        hex.classList.remove('town-ruin-war');
                    }
                    // Don't hide settlement icons for ruins - we want to see the emoji
                    hex.classList.remove('hide-settlement-icons');
                    return; // Early return - don't process further for ruins
                }
                
                // Active settlements only - get population and wealth
                const popData = this.populationSystem?.towns.get(key);
                const pop = popData?.population ?? town.population ?? 10;
                
                // Get wealth for settlement (economy system is source of truth)
                const economyData = this.economySystem?.towns.get(key);
                const wealth = economyData?.wealth ?? hexData.wealth ?? 0;
                
                // Ensure hexData wealth stays synchronized
                if (economyData && hexData.wealth !== economyData.wealth) {
                    hexData.wealth = economyData.wealth;
                }
                
                // Active settlements - add has-town class and show icons
                hex.classList.add('has-town');
                hex.title = `${town.name || 'Town'} (${size})\nPopulation: ${pop}\nWealth: ${wealth}`;
                this.updateTownWealthTicker(hex, wealth);
                this.updateTownPopulationTicker(hex, pop);
                // Update town size visual (this adds the size-specific class like town-city)
                this.updateTownSizeVisual(hex, size);
                // Ensure settlement icons are visible if enabled
                if (this.showSettlementIcons) {
                    hex.classList.remove('hide-settlement-icons');
                } else {
                    hex.classList.add('hide-settlement-icons');
                }
            } else {
                hex.classList.remove('has-town');
                hex.classList.remove('town-settlement', 'town-hamlet', 'town-town', 'town-city', 'town-keep', 'town-ruin');
                // Remove tickers if no town
                this.removeTownWealthTicker(hex);
                this.removeTownPopulationTicker(hex);
            }
            
            // Update lair display
            if (hexData.lair) {
                hex.classList.add('has-lair');
                const lairData = typeof hexData.lair === 'object' ? hexData.lair : {};
                const isAbandoned = lairData.status === 'abandoned';
                
                if (isAbandoned) {
                    // Abandoned lairs show danger 0 and have different styling
                    hex.classList.add('lair-abandoned');
                    this.updateLairDangerTicker(hex, 0);
                } else {
                    // Active lairs show their danger value
                    hex.classList.remove('lair-abandoned');
                    const danger = lairData.danger || 1;
                    this.updateLairDangerTicker(hex, danger);
                }
            } else {
                hex.classList.remove('has-lair', 'lair-abandoned');
                this.removeLairDangerTicker(hex);
            }
            
            // Update lair display
            if (hexData.lair) {
                hex.classList.add('has-lair');
                const lairData = typeof hexData.lair === 'object' ? hexData.lair : {};
                const isAbandoned = lairData.status === 'abandoned';
                
                if (isAbandoned) {
                    // Abandoned lairs show danger 0 and have different styling
                    hex.classList.add('lair-abandoned');
                    this.updateLairDangerTicker(hex, 0);
                } else {
                    // Active lairs show their danger value
                    hex.classList.remove('lair-abandoned');
                    const danger = lairData.danger || 1;
                    this.updateLairDangerTicker(hex, danger);
                }
            } else {
                hex.classList.remove('has-lair', 'lair-abandoned');
                this.removeLairDangerTicker(hex);
            }
            
            // Update other features
            if (hexData.road && typeof hexData.road === 'object') {
                hex.classList.add('has-road');
            } else {
                hex.classList.remove('has-road');
            }
            
            // Update forest/swamp visuals
            if (hexData.forest) {
                hex.classList.add('has-forest');
            } else {
                hex.classList.remove('has-forest');
            }
            
            if (hexData.swamp) {
                hex.classList.add('has-swamp');
            } else {
                hex.classList.remove('has-swamp');
            }
            
            // Update resource indicators
            hex.classList.remove('has-resource-fish', 'has-resource-gold', 'has-resource-timber', 'has-resource-coal');
            if (hexData.resource) {
                hex.classList.add(`has-resource-${hexData.resource}`);
            }
            
            // Apply resource icon visibility
            if (this.showResourceIcons) {
                hex.classList.remove('hide-resource-icons');
            } else {
                hex.classList.add('hide-resource-icons');
            }
            
            // Apply settlement icon visibility
            if (hexData.town) {
                if (this.showSettlementIcons) {
                    hex.classList.remove('hide-settlement-icons');
                } else {
                    hex.classList.add('hide-settlement-icons');
                }
            }
        } else {
            // Remove all visual indicators if no data
            hex.classList.remove('has-town', 'has-lair', 'has-road', 'has-forest', 'has-swamp', 'has-resource-fish', 'has-resource-gold', 'has-resource-timber', 'has-resource-coal');
        }
    }
    
    getCoordinateFromKey(key) {
        const [col, row] = key.split(',').map(Number);
        return (col + 1).toString().padStart(2, '0') + (row + 1).toString().padStart(2, '0');
    }
    
    formatNumber(num) {
        if (num >= 1000000) {
            return (num / 1000000).toFixed(1) + 'M';
        } else if (num >= 1000) {
            return (num / 1000).toFixed(1) + 'k';
        }
        return Math.floor(num).toString();
    }
    
    updateTownWealthTicker(hex, wealth) {
        if (!this.tickerLayer) return;
        
        const key = `${hex.dataset.col},${hex.dataset.row}`;
        // Replace comma with dash for valid CSS selector
        const tickerId = `wealth-ticker-${key.replace(',', '-')}`;
        
        // Remove existing wealth ticker if it exists
        let wealthTicker = document.getElementById(tickerId) || 
            this.tickerLayer.querySelector(`#${CSS.escape(tickerId)}`);
        
        if (!wealthTicker) {
            // Create wealth ticker element in ticker layer
            wealthTicker = document.createElement('div');
            wealthTicker.id = tickerId;
            wealthTicker.className = 'wealth-ticker';
            this.tickerLayer.appendChild(wealthTicker);
        }
        
        // Position ticker based on hex position (relative to hexgrid)
        const hexLeft = parseFloat(hex.style.left) || 0;
        const hexTop = parseFloat(hex.style.top) || 0;
        const hexWidth = parseFloat(hex.style.width) || 0;
        
        wealthTicker.style.left = `${hexLeft + hexWidth / 2}px`;
        wealthTicker.style.top = `${hexTop - 8.4}px`;
        wealthTicker.style.transform = 'translateX(-50%)';
        
        // Update wealth value with formatted number
        wealthTicker.textContent = `💰 ${this.formatNumber(wealth)}`;
        wealthTicker.style.display = 'block';
    }
    
    updateTownPopulationTicker(hex, population) {
        if (!this.tickerLayer) return;
        
        const key = `${hex.dataset.col},${hex.dataset.row}`;
        // Replace comma with dash for valid CSS selector
        const tickerId = `population-ticker-${key.replace(',', '-')}`;
        
        // Remove existing population ticker if it exists
        let populationTicker = document.getElementById(tickerId) || 
            this.tickerLayer.querySelector(`#${CSS.escape(tickerId)}`);
        
        if (!populationTicker) {
            // Create population ticker element in ticker layer
            populationTicker = document.createElement('div');
            populationTicker.id = tickerId;
            populationTicker.className = 'population-ticker';
            this.tickerLayer.appendChild(populationTicker);
        }
        
        // Position ticker based on hex position (relative to hexgrid)
        const hexLeft = parseFloat(hex.style.left) || 0;
        const hexTop = parseFloat(hex.style.top) || 0;
        const hexWidth = parseFloat(hex.style.width) || 0;
        
        populationTicker.style.left = `${hexLeft + hexWidth - 3.5}px`;
        populationTicker.style.top = `${hexTop - 8.4}px`;
        populationTicker.style.transform = 'none';
        
        // Update population value with formatted number
        populationTicker.textContent = `👥 ${this.formatNumber(population)}`;
        populationTicker.style.display = 'block';
    }
    
    removeTownWealthTicker(hex) {
        if (!this.tickerLayer) return;
        const key = `${hex.dataset.col},${hex.dataset.row}`;
        // Replace comma with dash for valid CSS selector
        const tickerId = `wealth-ticker-${key.replace(',', '-')}`;
        const wealthTicker = document.getElementById(tickerId) || 
            this.tickerLayer.querySelector(`#${CSS.escape(tickerId)}`);
        if (wealthTicker) {
            wealthTicker.remove();
        }
    }
    
    removeTownPopulationTicker(hex) {
        if (!this.tickerLayer) return;
        const key = `${hex.dataset.col},${hex.dataset.row}`;
        // Replace comma with dash for valid CSS selector
        const tickerId = `population-ticker-${key.replace(',', '-')}`;
        const populationTicker = document.getElementById(tickerId) || 
            this.tickerLayer.querySelector(`#${CSS.escape(tickerId)}`);
        if (populationTicker) {
            populationTicker.remove();
        }
    }
    
    updateLairDangerTicker(hex, danger) {
        if (!this.tickerLayer) return;
        
        const key = `${hex.dataset.col},${hex.dataset.row}`;
        // Replace comma with dash for valid CSS selector
        const tickerId = `danger-ticker-${key.replace(',', '-')}`;
        
        // Remove existing danger ticker if it exists
        let dangerTicker = document.getElementById(tickerId) || 
            this.tickerLayer.querySelector(`#${CSS.escape(tickerId)}`);
        
        if (!dangerTicker) {
            // Create danger ticker element in ticker layer
            dangerTicker = document.createElement('div');
            dangerTicker.id = tickerId;
            dangerTicker.className = 'danger-ticker';
            this.tickerLayer.appendChild(dangerTicker);
        }
        
        // Position ticker based on hex position (relative to hexgrid)
        const hexLeft = parseFloat(hex.style.left) || 0;
        const hexTop = parseFloat(hex.style.top) || 0;
        const hexWidth = parseFloat(hex.style.width) || 0;
        
        // Position danger ticker on the left side of the hex (opposite from population ticker)
        dangerTicker.style.left = `${hexLeft + 3.5}px`;
        dangerTicker.style.top = `${hexTop - 8.4}px`;
        dangerTicker.style.transform = 'none';
        
        // Update danger value with formatted number and skull emoji
        dangerTicker.textContent = `💀 ${this.formatNumber(danger)}`;
        dangerTicker.style.display = 'block';
    }
    
    removeLairDangerTicker(hex) {
        if (!this.tickerLayer) return;
        const key = `${hex.dataset.col},${hex.dataset.row}`;
        // Replace comma with dash for valid CSS selector
        const tickerId = `danger-ticker-${key.replace(',', '-')}`;
        const dangerTicker = document.getElementById(tickerId) || 
            this.tickerLayer.querySelector(`#${CSS.escape(tickerId)}`);
        if (dangerTicker) {
            dangerTicker.remove();
        }
    }
    
    deleteTown(key) {
        // Remove town from hexData
        const hexData = this.hexData.get(key);
        if (!hexData || !hexData.town) {
            return; // No town to delete
        }
        
        // Remove from economy system
        if (this.economySystem && this.economySystem.towns) {
            this.economySystem.towns.delete(key);
            // Also remove from gatheredResources
            if (this.economySystem.gatheredResources) {
                this.economySystem.gatheredResources.delete(key);
            }
        }
        
        // Remove from population system
        if (this.populationSystem && this.populationSystem.towns) {
            this.populationSystem.towns.delete(key);
        }
        
        // Remove town data
        delete hexData.town;
        delete hexData.wealth; // Wealth is only for settlements
        
        // Clean up empty hexData entries
        if (Object.keys(hexData).length === 0) {
            this.hexData.delete(key);
        }
        
        // Update visuals
        const hex = this.hexgrid.querySelector(`[data-coordinate="${this.getCoordinateFromKey(key)}"]`);
        if (hex) {
            hex.classList.remove('has-town');
            hex.classList.remove('town-settlement', 'town-hamlet', 'town-town', 'town-city', 'town-keep', 'town-ruin');
            this.removeTownWealthTicker(hex);
            this.removeTownPopulationTicker(hex);
            hex.title = ''; // Clear tooltip
        }
        
        // Update JSON editor if this hex is selected
        if (this.selectedHex === key) {
            this.updateJsonEditor(key);
        }
        
        // Log event
        this.logEvent('town_deleted', { location: key });
    }
    
    updateTownSizeVisual(hex, size) {
        // Remove all town size classes
        hex.classList.remove('town-settlement', 'town-hamlet', 'town-town', 'town-city', 'town-keep', 'town-ruin');
        // Add current size class (but not for ruins - they should fade away)
        if (size && size !== 'ruin') {
            hex.classList.add(`town-${size}`);
            // Ensure has-town class is present (required for icons to show)
            hex.classList.add('has-town');
        } else if (size === 'ruin') {
            // Ruins should not have has-town class - they fade into background
            hex.classList.remove('has-town');
        }
        
        // Ensure settlement icons are visible if enabled
        if (this.showSettlementIcons) {
            hex.classList.remove('hide-settlement-icons');
        } else {
            hex.classList.add('hide-settlement-icons');
        }
    }
    
    increaseWealthForPath(fromKey, toKey) {
        // Increase wealth of both hexes when a path/road is formed between them
        // Don't increase wealth for ruins
        const wealthIncrease = 10; // Base increase
        
        [fromKey, toKey].forEach(key => {
            if (!this.hexData.has(key)) {
                this.hexData.set(key, {});
            }
            const data = this.hexData.get(key);
            
            // Don't increase wealth for ruins
            if (data.town && data.town.size === 'ruin') {
                return;
            }
            
            data.wealth = (data.wealth || 0) + wealthIncrease;
            
            // Track trade routes for towns (not ruins)
            if (data.town && data.town.size !== 'ruin') {
                if (!data.town.tradeRoutes) {
                    data.town.tradeRoutes = [];
                }
                const routeKey = fromKey === key ? toKey : fromKey;
                if (!data.town.tradeRoutes.includes(routeKey)) {
                    data.town.tradeRoutes.push(routeKey);
                }
                
                // Update economy system
                if (this.economySystem) {
                    const townData = this.economySystem.towns.get(key);
                    if (townData) {
                        if (!townData.tradeRoutes) {
                            townData.tradeRoutes = [];
                        }
                        if (!townData.tradeRoutes.includes(routeKey)) {
                            townData.tradeRoutes.push(routeKey);
                        }
                    }
                }
            }
        });
        
        this.logEvent('wealth_increased', {
            from: fromKey,
            to: toKey,
            increase: wealthIncrease
        });
    }
    
    setupResources() {
        // Setup Fish resource controls
        const fishLikelihoodSlider = document.getElementById('resourceFishLikelihood');
        const fishLikelihoodValue = document.getElementById('resourceFishLikelihoodValue');
        const fishValueInput = document.getElementById('resourceFishValue');
        
        if (fishLikelihoodSlider && fishLikelihoodValue) {
            fishLikelihoodSlider.value = this.resourceConfig.fish.likelihood;
            fishLikelihoodValue.textContent = this.resourceConfig.fish.likelihood.toFixed(2);
            fishLikelihoodSlider.addEventListener('input', (e) => {
                this.resourceConfig.fish.likelihood = parseFloat(e.target.value) || 0;
                fishLikelihoodValue.textContent = this.resourceConfig.fish.likelihood.toFixed(2);
            });
        }
        
        if (fishValueInput) {
            fishValueInput.value = this.resourceConfig.fish.value;
            fishValueInput.addEventListener('input', (e) => {
                this.resourceConfig.fish.value = parseInt(e.target.value) || 0;
            });
        }
        
        // Setup Gold resource controls
        const goldLikelihoodSlider = document.getElementById('resourceGoldLikelihood');
        const goldLikelihoodValue = document.getElementById('resourceGoldLikelihoodValue');
        const goldValueInput = document.getElementById('resourceGoldValue');
        
        if (goldLikelihoodSlider && goldLikelihoodValue) {
            goldLikelihoodSlider.value = this.resourceConfig.gold.likelihood;
            goldLikelihoodValue.textContent = this.resourceConfig.gold.likelihood.toFixed(2);
            goldLikelihoodSlider.addEventListener('input', (e) => {
                this.resourceConfig.gold.likelihood = parseFloat(e.target.value) || 0;
                goldLikelihoodValue.textContent = this.resourceConfig.gold.likelihood.toFixed(2);
            });
        }
        
        if (goldValueInput) {
            goldValueInput.value = this.resourceConfig.gold.value;
            goldValueInput.addEventListener('input', (e) => {
                this.resourceConfig.gold.value = parseInt(e.target.value) || 0;
            });
        }
        
        // Setup Timber resource controls
        const timberLikelihoodSlider = document.getElementById('resourceTimberLikelihood');
        const timberLikelihoodValue = document.getElementById('resourceTimberLikelihoodValue');
        const timberValueInput = document.getElementById('resourceTimberValue');
        
        if (timberLikelihoodSlider && timberLikelihoodValue) {
            timberLikelihoodSlider.value = this.resourceConfig.timber.likelihood;
            timberLikelihoodValue.textContent = this.resourceConfig.timber.likelihood.toFixed(2);
            timberLikelihoodSlider.addEventListener('input', (e) => {
                this.resourceConfig.timber.likelihood = parseFloat(e.target.value) || 0;
                timberLikelihoodValue.textContent = this.resourceConfig.timber.likelihood.toFixed(2);
            });
        }
        
        if (timberValueInput) {
            timberValueInput.value = this.resourceConfig.timber.value;
            timberValueInput.addEventListener('input', (e) => {
                this.resourceConfig.timber.value = parseInt(e.target.value) || 0;
            });
        }
        
        // Setup Coal resource controls
        const coalLikelihoodSlider = document.getElementById('resourceCoalLikelihood');
        const coalLikelihoodValue = document.getElementById('resourceCoalLikelihoodValue');
        const coalValueInput = document.getElementById('resourceCoalValue');
        
        if (coalLikelihoodSlider && coalLikelihoodValue) {
            coalLikelihoodSlider.value = this.resourceConfig.coal.likelihood;
            coalLikelihoodValue.textContent = this.resourceConfig.coal.likelihood.toFixed(2);
            coalLikelihoodSlider.addEventListener('input', (e) => {
                this.resourceConfig.coal.likelihood = parseFloat(e.target.value) || 0;
                coalLikelihoodValue.textContent = this.resourceConfig.coal.likelihood.toFixed(2);
            });
        }
        
        if (coalValueInput) {
            coalValueInput.value = this.resourceConfig.coal.value;
            coalValueInput.addEventListener('input', (e) => {
                this.resourceConfig.coal.value = parseInt(e.target.value) || 0;
            });
        }
        
        // Setup resource generation buttons
        const generateResourcesBtn = document.getElementById('generateResources');
        const clearResourcesBtn = document.getElementById('clearResources');
        
        if (generateResourcesBtn) {
            generateResourcesBtn.addEventListener('click', () => {
                this.generateResources();
            });
        }
        
        if (clearResourcesBtn) {
            clearResourcesBtn.addEventListener('click', () => {
                this.clearResources();
            });
        }
    }
    
    setupSimulation() {
        // Setup simulation parameter inputs
        const iterationsInput = document.getElementById('simIterations');
        const animationSpeedInput = document.getElementById('simAnimationSpeed');
        const decayRateInput = document.getElementById('simDecayRate');
        
        if (iterationsInput) {
            iterationsInput.value = this.simulationMaxIterations || 1000;
            iterationsInput.addEventListener('input', (e) => {
                const value = parseInt(e.target.value) || 0;
                this.simulationMaxIterations = value > 0 ? value : 0; // 0 means unlimited
            });
        }
        
        if (animationSpeedInput) {
            animationSpeedInput.value = this.simulationAnimationSpeed;
            animationSpeedInput.addEventListener('input', (e) => {
                this.simulationAnimationSpeed = parseInt(e.target.value) || 50;
            });
        }
        
        if (decayRateInput) {
            decayRateInput.value = this.simulationDecayRate;
            decayRateInput.addEventListener('input', (e) => {
                this.simulationDecayRate = parseFloat(e.target.value) || 0.05;
            });
        }
        
        const roadCleanupFloorInput = document.getElementById('roadCleanupFloor');
        if (roadCleanupFloorInput) {
            roadCleanupFloorInput.value = this.roadCleanupFloor || 5;
            roadCleanupFloorInput.addEventListener('input', (e) => {
                this.roadCleanupFloor = parseInt(e.target.value) || 5;
                // Apply cleanup immediately if simulation is running
                if (this.simulationRunning) {
                    this.decayRoads(this.eventLogger.currentTick);
                }
            });
        }
        
        // Setup traversability overlay checkbox
        const showTraversabilityOverlayCheckbox = document.getElementById('showTraversabilityOverlay');
        if (showTraversabilityOverlayCheckbox) {
            showTraversabilityOverlayCheckbox.addEventListener('change', (e) => {
                this.showTraversabilityOverlay = e.target.checked;
                this.updateTraversabilityVisualization();
            });
        }
        
        // Setup simulation control buttons
        const startBtn = document.getElementById('startSimulation');
        const pauseBtn = document.getElementById('pauseSimulation');
        const stopBtn = document.getElementById('stopSimulation');
        const clearBtn = document.getElementById('clearSimulation');
        
        if (startBtn) {
            startBtn.addEventListener('click', () => {
                console.log('Start Simulation button clicked!');
                try {
                    this.startSimulation();
                } catch (error) {
                    console.error('Error starting simulation:', error);
                    alert('Error starting simulation: ' + error.message);
                }
            });
        } else {
            console.error('Start Simulation button not found!');
        }
        
        if (pauseBtn) {
            pauseBtn.addEventListener('click', () => {
                this.pauseSimulation();
            });
        }
        
        if (stopBtn) {
            stopBtn.addEventListener('click', () => {
                this.stopSimulation();
            });
        }
        
        if (clearBtn) {
            clearBtn.addEventListener('click', () => {
                this.clearSimulation();
            });
        }
        
        // Setup agent type controls
        const agentTypeCheckboxes = {
            trader: document.getElementById('agentTypeTrader'),
            settler: document.getElementById('agentTypeSettler'),
            explorer: document.getElementById('agentTypeExplorer'),
            merchant: document.getElementById('agentTypeMerchant')
        };
        
        Object.keys(agentTypeCheckboxes).forEach(type => {
            const checkbox = agentTypeCheckboxes[type];
            if (checkbox) {
                checkbox.checked = this.enabledAgentTypes.includes(type);
                checkbox.addEventListener('change', (e) => {
                    if (e.target.checked) {
                        if (!this.enabledAgentTypes.includes(type)) {
                            this.enabledAgentTypes.push(type);
                        }
                    } else {
                        this.enabledAgentTypes = this.enabledAgentTypes.filter(t => t !== type);
                    }
                });
            }
        });
        
        // Setup agents per type inputs
        const agentsPerTypeInputs = {
            trader: document.getElementById('agentsPerTypeTrader'),
            settler: document.getElementById('agentsPerTypeSettler'),
            explorer: document.getElementById('agentsPerTypeExplorer'),
            merchant: document.getElementById('agentsPerTypeMerchant')
        };
        
        Object.keys(agentsPerTypeInputs).forEach(type => {
            const input = agentsPerTypeInputs[type];
            if (input) {
                input.value = this.agentsPerType[type] || 1;
                input.addEventListener('input', (e) => {
                    this.agentsPerType[type] = parseInt(e.target.value) || 0;
                });
            }
        });
        
        // Setup agent parameter inputs
        const pathDeviationMinInput = document.getElementById('agentPathDeviationMin');
        const pathDeviationMaxInput = document.getElementById('agentPathDeviationMax');
        const settlementLikelihoodMinInput = document.getElementById('agentSettlementLikelihoodMin');
        const settlementLikelihoodMaxInput = document.getElementById('agentSettlementLikelihoodMax');
        
        if (pathDeviationMinInput) {
            pathDeviationMinInput.value = this.agentParams.pathDeviation.min;
            pathDeviationMinInput.addEventListener('input', (e) => {
                this.agentParams.pathDeviation.min = parseFloat(e.target.value) || 0;
                if (this.agentParams.pathDeviation.min > this.agentParams.pathDeviation.max) {
                    this.agentParams.pathDeviation.max = this.agentParams.pathDeviation.min;
                    if (pathDeviationMaxInput) pathDeviationMaxInput.value = this.agentParams.pathDeviation.max;
                }
            });
        }
        
        if (pathDeviationMaxInput) {
            pathDeviationMaxInput.value = this.agentParams.pathDeviation.max;
            pathDeviationMaxInput.addEventListener('input', (e) => {
                this.agentParams.pathDeviation.max = parseFloat(e.target.value) || 1;
                if (this.agentParams.pathDeviation.max < this.agentParams.pathDeviation.min) {
                    this.agentParams.pathDeviation.min = this.agentParams.pathDeviation.max;
                    if (pathDeviationMinInput) pathDeviationMinInput.value = this.agentParams.pathDeviation.min;
                }
            });
        }
        
        if (settlementLikelihoodMinInput) {
            settlementLikelihoodMinInput.value = this.agentParams.settlementLikelihood.min;
            settlementLikelihoodMinInput.addEventListener('input', (e) => {
                this.agentParams.settlementLikelihood.min = parseFloat(e.target.value) || 0;
                if (this.agentParams.settlementLikelihood.min > this.agentParams.settlementLikelihood.max) {
                    this.agentParams.settlementLikelihood.max = this.agentParams.settlementLikelihood.min;
                    if (settlementLikelihoodMaxInput) settlementLikelihoodMaxInput.value = this.agentParams.settlementLikelihood.max;
                }
            });
        }
        
        if (settlementLikelihoodMaxInput) {
            settlementLikelihoodMaxInput.value = this.agentParams.settlementLikelihood.max;
            settlementLikelihoodMaxInput.addEventListener('input', (e) => {
                this.agentParams.settlementLikelihood.max = parseFloat(e.target.value) || 1;
                if (this.agentParams.settlementLikelihood.max < this.agentParams.settlementLikelihood.min) {
                    this.agentParams.settlementLikelihood.min = this.agentParams.settlementLikelihood.max;
                    if (settlementLikelihoodMinInput) settlementLikelihoodMinInput.value = this.agentParams.settlementLikelihood.min;
                }
            });
        }
        
        // Setup history controls
        const viewHistoryBtn = document.getElementById('viewHistory');
        const exportHistoryBtn = document.getElementById('exportHistory');
        const clearHistoryBtn = document.getElementById('clearHistory');
        const historyCountSpan = document.getElementById('historyCount');
        
        if (viewHistoryBtn) {
            viewHistoryBtn.addEventListener('click', () => {
                this.viewHistory();
            });
        }
        
        if (exportHistoryBtn) {
            exportHistoryBtn.addEventListener('click', () => {
                this.exportHistory();
            });
        }
        
        if (clearHistoryBtn) {
            clearHistoryBtn.addEventListener('click', () => {
                if (confirm('Clear all history? This cannot be undone.')) {
                    this.eventLogger.clearHistory();
                    this.updateHistoryCount();
                }
            });
        }
        
        // Update history count periodically
        this.updateHistoryCount();
        setInterval(() => this.updateHistoryCount(), 1000);
    }
    
    updateHistoryCount() {
        const historyCountSpan = document.getElementById('historyCount');
        if (historyCountSpan) {
            historyCountSpan.textContent = this.eventLogger.history.length;
        }
    }
    
    viewHistory() {
        const events = this.eventLogger.history;
        if (events.length === 0) {
            alert('No history events recorded yet.');
            return;
        }
        
        // Group events by type
        const eventsByType = {};
        events.forEach(event => {
            if (!eventsByType[event.type]) {
                eventsByType[event.type] = [];
            }
            eventsByType[event.type].push(event);
        });
        
        // Calculate statistics
        const journeys = eventsByType['agent_journey_complete'] || [];
        const settlements = eventsByType['settlement_founded'] || [];
        const discoveries = eventsByType['terrain_discovered'] || [];
        const trades = eventsByType['agent_trade'] || [];
        const routes = eventsByType['trade_route_established'] || [];
        const migrations = eventsByType['migration'] || [];
        
        const totalJourneyTime = journeys.reduce((sum, j) => sum + (j.duration || 0), 0);
        const avgJourneyTime = journeys.length > 0 ? Math.round(totalJourneyTime / journeys.length) : 0;
        const totalJourneyDistance = journeys.reduce((sum, j) => sum + (j.pathLength || 0), 0);
        const avgJourneyDistance = journeys.length > 0 ? Math.round(totalJourneyDistance / journeys.length) : 0;
        
        // Create detailed summary
        let summary = `=== WORLD HISTORY LOG ===\n`;
        summary += `Total Events: ${events.length}\n`;
        summary += `Current Tick: ${this.eventLogger.currentTick}\n`;
        summary += `Simulation Time: ${this.eventLogger.currentTick} ticks\n\n`;
        
        summary += `=== KEY STATISTICS ===\n`;
        summary += `Journeys Completed: ${journeys.length}\n`;
        summary += `  Average Duration: ${avgJourneyTime} ticks\n`;
        summary += `  Average Distance: ${avgJourneyDistance} hexes\n`;
        summary += `Settlements Founded: ${settlements.length}\n`;
        summary += `Terrain Discoveries: ${discoveries.length}\n`;
        summary += `Trades Completed: ${trades.length}\n`;
        summary += `Trade Routes: ${routes.length}\n`;
        summary += `Migrations: ${migrations.length}\n\n`;
        
        summary += `=== EVENT SUMMARY ===\n`;
        Object.keys(eventsByType).sort().forEach(type => {
            summary += `${type}: ${eventsByType[type].length} events\n`;
        });
        
        summary += `\n=== DETAILED EVENT LOG ===\n\n`;
        
        // Format events in a readable way
        events.forEach(e => {
            const timeStr = e.timestamp ? new Date(e.timestamp).toLocaleTimeString() : `Tick ${e.tick}`;
            
            switch(e.type) {
                case 'agent_spawned':
                    summary += `[${timeStr}] ${e.agentType} ${e.agentId} spawned at ${e.location} (${e.coordinates?.col},${e.coordinates?.row})\n`;
                    break;
                case 'agent_journey_start':
                    summary += `[${timeStr}] ${e.agentType} ${e.agentId} started journey from ${e.from} to ${e.to}\n`;
                    break;
                case 'agent_journey_complete':
                    summary += `[${timeStr}] ${e.agentType} ${e.agentId} completed journey from ${e.from} to ${e.to} (Duration: ${e.duration} ticks, Path: ${e.pathLength} hexes)\n`;
                    break;
                case 'agent_hex_entry':
                    // Only show hex entries for important locations or if staying long
                    if (e.from === null || Math.random() < 0.1) { // Show 10% of hex entries to reduce noise
                        summary += `[${timeStr}] ${e.agentType} ${e.agentId} entered hex ${e.location}\n`;
                    }
                    break;
                case 'agent_hex_exit':
                    // Only show exits if agent stayed for a while (filter noise)
                    if (e.duration > 1) {
                        summary += `[${timeStr}] ${e.agentType} ${e.agentId} left hex ${e.from} for ${e.to} (stayed ${e.duration} ticks)\n`;
                    }
                    break;
                case 'settlement_founded':
                    summary += `[${timeStr}] Settlement founded by ${e.agentType} ${e.agentId} at ${e.location} (${e.coordinates?.col},${e.coordinates?.row})\n`;
                    summary += `    Population: ${e.population}, Wealth: ${e.wealth}, Terrain: ${e.terrainType}\n`;
                    summary += `    Journey: ${e.journeyDuration} ticks, Path: ${e.pathLength} hexes\n`;
                    break;
                case 'terrain_discovered':
                    summary += `[${timeStr}] ${e.agentType} ${e.agentId} discovered ${e.terrainType} at ${e.location} (${e.coordinates?.col},${e.coordinates?.row})\n`;
                    if (e.wealth > 0) summary += `    Wealth: ${e.wealth}\n`;
                    break;
                case 'agent_trade':
                    summary += `[${timeStr}] ${e.agentType} ${e.agentId} traded at ${e.location} (${e.coordinates?.col},${e.coordinates?.row})\n`;
                    summary += `    Profit: ${e.profit}, Gold: ${e.gold}\n`;
                    break;
                case 'trade_route_established':
                    summary += `[${timeStr}] Trade route established by ${e.agentType} ${e.agentId}\n`;
                    summary += `    From: ${e.from} (Wealth: ${e.fromWealth}) to ${e.to} (Wealth: ${e.toWealth})\n`;
                    break;
                case 'migration':
                    summary += `[${timeStr}] Migration: ${e.population} people from ${e.from} to ${e.to}\n`;
                    break;
                case 'wealth_increased':
                    summary += `[${timeStr}] Wealth increased: ${e.from} ↔ ${e.to} (+${e.increase})\n`;
                    break;
                default:
                    summary += `[${timeStr}] ${e.type}: ${JSON.stringify(e).substring(0, 150)}\n`;
            }
            summary += '\n';
        });
        
        // Show in alert or could open a modal
        const textarea = document.createElement('textarea');
        textarea.value = summary;
        textarea.style.width = '100%';
        textarea.style.height = '400px';
        textarea.style.fontFamily = 'monospace';
        textarea.style.fontSize = '11px';
        textarea.readOnly = true;
        
        const modal = document.createElement('div');
        modal.style.position = 'fixed';
        modal.style.top = '50%';
        modal.style.left = '50%';
        modal.style.transform = 'translate(-50%, -50%)';
        modal.style.background = '#2a2a2a';
        modal.style.padding = '20px';
        modal.style.border = '2px solid #3a3a3a';
        modal.style.borderRadius = '8px';
        modal.style.zIndex = '10000';
        modal.style.maxWidth = '80%';
        modal.style.maxHeight = '80%';
        modal.style.overflow = 'auto';
        
        const closeBtn = document.createElement('button');
        closeBtn.textContent = 'Close';
        closeBtn.className = 'btn btn-sm btn-primary';
        closeBtn.style.marginTop = '10px';
        closeBtn.addEventListener('click', () => {
            document.body.removeChild(modal);
        });
        
        modal.appendChild(textarea);
        modal.appendChild(closeBtn);
        document.body.appendChild(modal);
    }
    
    exportHistory() {
        const historyData = {
            version: '1.0',
            exported: new Date().toISOString(),
            totalEvents: this.eventLogger.history.length,
            currentTick: this.eventLogger.currentTick,
            events: this.eventLogger.history
        };
        
        const jsonString = JSON.stringify(historyData, null, 2);
        const blob = new Blob([jsonString], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `hexgrid-history-${new Date().toISOString().split('T')[0]}.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }
    
    getNeighbors(col, row) {
        const isEvenCol = col % 2 === 0;
        return [
            { col: col - 1, row: row }, // Left
            { col: col + 1, row: row }, // Right
            { col: col, row: row - 1 }, // Up
            { col: col, row: row + 1 }, // Down
            { col: col - 1, row: isEvenCol ? row - 1 : row + 1 }, // Top-left or bottom-left
            { col: col + 1, row: isEvenCol ? row - 1 : row + 1 }  // Top-right or bottom-right
        ];
    }
    
    calculateHexValue(col, row) {
        const key = `${col},${row}`;
        const hexData = this.hexData.get(key);
        
        // Get resource value from current hex
        // If resourceValue is stored, use it; otherwise look it up from resourceConfig
        let ownResourceValue = 0;
        if (hexData) {
            if (hexData.resourceValue !== undefined && hexData.resourceValue !== null) {
                ownResourceValue = hexData.resourceValue;
            } else if (hexData.resource && this.resourceConfig && this.resourceConfig[hexData.resource]) {
                ownResourceValue = this.resourceConfig[hexData.resource].value || 0;
            }
        }
        
        // Get all neighbors
        const neighbors = this.getNeighbors(col, row);
        
        // Sum 50% of each neighbor's resource value
        let adjacentValue = 0;
        neighbors.forEach(neighbor => {
            // Check if neighbor is within bounds
            if (neighbor.col >= 0 && neighbor.col < this.width &&
                neighbor.row >= 0 && neighbor.row < this.height) {
                const neighborKey = `${neighbor.col},${neighbor.row}`;
                const neighborData = this.hexData.get(neighborKey);
                
                // Get neighbor's resource value (look up from config if needed)
                let neighborResourceValue = 0;
                if (neighborData) {
                    if (neighborData.resourceValue !== undefined && neighborData.resourceValue !== null) {
                        neighborResourceValue = neighborData.resourceValue;
                    } else if (neighborData.resource && this.resourceConfig && this.resourceConfig[neighborData.resource]) {
                        neighborResourceValue = this.resourceConfig[neighborData.resource].value || 0;
                    }
                }
                
                // Add 50% of neighbor's resource value
                adjacentValue += neighborResourceValue * 0.5;
            }
        });
        
        // Return total value: own resources + 50% of ALL adjacent resources
        return ownResourceValue + adjacentValue;
    }
    
    updateAllHexValues() {
        // Calculate and store value for all hexes in the grid
        for (let col = 0; col < this.width; col++) {
            for (let row = 0; row < this.height; row++) {
                const key = `${col},${row}`;
                const value = this.calculateHexValue(col, row);
                
                // Store value in hexData
                if (!this.hexData.has(key)) {
                    this.hexData.set(key, {});
                }
                this.hexData.get(key).value = value;
            }
        }
        
        // Debug: Verify all resources are captured
        let resourceCount = 0;
        let resourceValueCount = 0;
        this.hexData.forEach((data, key) => {
            if (data.resource) resourceCount++;
            if (data.resourceValue !== undefined) resourceValueCount++;
        });
        console.log(`[Value Calculation] Resources found: ${resourceCount}, ResourceValues found: ${resourceValueCount}`);
        
        // Update visualization if overlay is active
        if (this.showValueOverlay) {
            this.updateValueVisualization();
        }
    }
    
    generateRoads() {
        // Find all towns
        const towns = [];
        this.hexData.forEach((data, key) => {
            if (data.town) {
                const [col, row] = key.split(',').map(Number);
                towns.push({ key, col, row });
            }
        });
        
        if (towns.length < 2) {
            alert('Need at least 2 towns to generate roads');
            return;
        }
        
        // Clear existing roads
        this.roads.clear();
        this.hexData.forEach((data, key) => {
            if (data.road) {
                delete data.road;
                if (Object.keys(data).length === 0) {
                    this.hexData.delete(key);
                }
            }
        });
        
        // Generate roads between all pairs of towns
        for (let i = 0; i < towns.length; i++) {
            for (let j = i + 1; j < towns.length; j++) {
                this.createRoadBetweenTowns(towns[i], towns[j]);
            }
        }
        
        // Update visual representation
        this.updateRoadVisuals();
    }
    
    createRoadBetweenTowns(town1, town2) {
        // Use A* pathfinding with terrain awareness
        const start = { col: town1.col, row: town1.row };
        const goal = { col: town2.col, row: town2.row };
        
        const openSet = [start];
        const cameFrom = new Map();
        const gScore = new Map();
        const fScore = new Map();
        const closedSet = new Set();
        
        const startKey = `${start.col},${start.row}`;
        const goalKey = `${goal.col},${goal.row}`;
        
        gScore.set(startKey, 0);
        fScore.set(startKey, this.heuristic(start, goal));
        
        while (openSet.length > 0) {
            // Find node with lowest fScore
            let current = openSet[0];
            let currentKey = `${current.col},${current.row}`;
            let lowestF = fScore.get(currentKey) || Infinity;
            
            for (const node of openSet) {
                const key = `${node.col},${node.row}`;
                const f = fScore.get(key) || Infinity;
                if (f < lowestF) {
                    current = node;
                    currentKey = key;
                    lowestF = f;
                }
            }
            
            if (currentKey === goalKey) {
                // Reconstruct path
                const path = [];
                let node = goal;
                while (node) {
                    path.unshift(node);
                    const nodeKey = `${node.col},${node.row}`;
                    node = cameFrom.get(nodeKey);
                }
                
                // Smooth the path to reduce grid-like appearance
                const smoothedPath = this.smoothPath(path);
                
                // Mark all hexes in smoothed path as having roads and increase wealth
                // Validate path stays within bounds
                const currentTick = this.eventLogger.currentTick || 0;
                for (let i = 0; i < smoothedPath.length; i++) {
                    const hex = smoothedPath[i];
                    // Ensure path stays within bounds
                    if (hex.col < 0 || hex.col >= this.width || 
                        hex.row < 0 || hex.row >= this.height) {
                        console.warn(`Road path out of bounds at ${hex.col},${hex.row}, skipping`);
                        continue;
                    }
                    const hexKey = `${hex.col},${hex.row}`;
                    // Initialize road using helper method
                    this.initializeRoad(hexKey, currentTick);
                }
                
                // Increase wealth of both towns when road is formed
                this.increaseWealthForPath(town1.key, town2.key);
                
                return;
            }
            
            // Remove current from openSet and add to closedSet
            const currentIndex = openSet.findIndex(n => `${n.col},${n.row}` === currentKey);
            openSet.splice(currentIndex, 1);
            closedSet.add(currentKey);
            
            // Get current terrain info
            const currentTerrainKey = currentKey;
            let currentTerrainValue = 0;
            let currentTerrainType = '';
            if (this.terrainData.has(currentTerrainKey)) {
                const terrain = this.terrainData.get(currentTerrainKey);
                currentTerrainValue = terrain.value;
                currentTerrainType = terrain.type;
            }
            
            // Check neighbors
            const neighbors = this.getNeighbors(current.col, current.row);
            for (const neighbor of neighbors) {
                const neighborKey = `${neighbor.col},${neighbor.row}`;
                
                // Skip if out of bounds or already in closed set
                if (neighbor.col < 0 || neighbor.col >= this.width || 
                    neighbor.row < 0 || neighbor.row >= this.height ||
                    closedSet.has(neighborKey)) {
                    continue;
                }
                
                // Get neighbor terrain info
                let neighborTerrainValue = 0;
                let neighborTerrainType = '';
                if (this.terrainData.has(neighborKey)) {
                    const terrain = this.terrainData.get(neighborKey);
                    neighborTerrainValue = terrain.value;
                    neighborTerrainType = terrain.type;
                }
                
                // Check if this hex is adjacent to a lair (reduces traversability by 50%)
                const adjacentLairs = this.getAdjacentLairs(neighbor.col, neighbor.row);
                const hasAdjacentLair = adjacentLairs > 0;
                
                // Calculate terrain cost
                let terrainCost = 1.0; // Base cost
                
                // Note: Adjacent lair effect is applied to traversability value, not as a direct penalty
                
            // Allow water movement but with higher cost (fishing routes)
            // Roads between towns use standard water costs (not settler-specific)
            const waterTypes = ['Deep Ocean', 'Ocean', 'Coast'];
            if (waterTypes.includes(neighborTerrainType)) {
                if (neighborTerrainType === 'Coast') {
                    terrainCost += 2.0; // Coast is easier to access (shallow water)
                } else if (neighborTerrainType === 'Ocean') {
                    terrainCost += 4.0; // Ocean requires boats
                } else if (neighborTerrainType === 'Deep Ocean') {
                    terrainCost += 6.0; // Deep Ocean is most difficult
                }
            }
                
                // Heavy penalty for mountains
                const mountainTypes = ['Mountains'];
                if (mountainTypes.includes(neighborTerrainType)) {
                    terrainCost += 10.0; // Very expensive to cross mountains
                }
                
                // Prefer level paths (similar elevation)
                const elevationDiff = Math.abs(neighborTerrainValue - currentTerrainValue);
                terrainCost += elevationDiff * 2.0; // Penalty for elevation changes
                
                // Prefer existing roads (encourage branching off existing road network)
                const neighborHexData = this.hexData.get(neighborKey);
                if (neighborHexData && neighborHexData.road) {
                    // Existing roads are much cheaper to use (encourage branching)
                    terrainCost *= 0.1; // 90% cost reduction for existing roads
                }
                
                // Calculate tentative gScore with terrain cost
                const tentativeG = (gScore.get(currentKey) || 0) + terrainCost;
                
                if (!gScore.has(neighborKey) || tentativeG < gScore.get(neighborKey)) {
                    cameFrom.set(neighborKey, current);
                    gScore.set(neighborKey, tentativeG);
                    fScore.set(neighborKey, tentativeG + this.heuristic(neighbor, goal));
                    
                    if (!openSet.find(n => `${n.col},${n.row}` === neighborKey)) {
                        openSet.push(neighbor);
                    }
                }
            }
        }
    }
    
    smoothPath(path) {
        // Remove unnecessary waypoints that create sharp angles
        // If three consecutive points form a nearly straight line, remove the middle point
        if (path.length <= 2) {
            return path; // Can't smooth paths with 2 or fewer points
        }
        
        const smoothed = [path[0]]; // Always keep the start
        
        for (let i = 1; i < path.length - 1; i++) {
            const prev = path[i - 1];
            const current = path[i];
            const next = path[i + 1];
            
            // Calculate vectors
            const v1 = { col: current.col - prev.col, row: current.row - prev.row };
            const v2 = { col: next.col - current.col, row: next.row - current.row };
            
            // Calculate if the path is nearly straight
            // For hex grids, check if the direction change is minimal
            // If both vectors point in similar directions, the middle point is unnecessary
            
            // Normalize vectors (for hex grids, we can use Manhattan distance)
            const len1 = Math.abs(v1.col) + Math.abs(v1.row);
            const len2 = Math.abs(v2.col) + Math.abs(v2.row);
            
            if (len1 === 0 || len2 === 0) {
                // Keep the point if vectors are zero-length
                smoothed.push(current);
                continue;
            }
            
            // Calculate dot product (for hex grids, use a simplified approach)
            // Check if the direction is similar by comparing normalized vectors
            const dot = (v1.col * v2.col + v1.row * v2.row) / (len1 * len2);
            
            // If the angle is close to 0 (cosine close to 1), points are nearly collinear
            // Threshold: if dot product > 0.7, consider it nearly straight
            // Also check if the middle point is close to the line between prev and next
            const distToLine = this.pointToLineDistance(current, prev, next);
            
            // Keep point if angle is significant OR if it's far from the straight line
            if (dot < 0.7 || distToLine > 0.5) {
                smoothed.push(current);
            }
            // Otherwise, skip this point (it's unnecessary)
        }
        
        smoothed.push(path[path.length - 1]); // Always keep the end
        return smoothed;
    }
    
    pointToLineDistance(point, lineStart, lineEnd) {
        // Calculate distance from point to line segment in hex grid
        // Using Manhattan distance approximation for hex grids
        const dx = lineEnd.col - lineStart.col;
        const dy = lineEnd.row - lineStart.row;
        
        if (dx === 0 && dy === 0) {
            // Line is a point, return distance to that point
            return Math.abs(point.col - lineStart.col) + Math.abs(point.row - lineStart.row);
        }
        
        // Project point onto line
        const t = Math.max(0, Math.min(1, 
            ((point.col - lineStart.col) * dx + (point.row - lineStart.row) * dy) / 
            (dx * dx + dy * dy)
        ));
        
        const proj = {
            col: lineStart.col + t * dx,
            row: lineStart.row + t * dy
        };
        
        // Return Manhattan distance from point to projection
        return Math.abs(point.col - proj.col) + Math.abs(point.row - proj.row);
    }
    
    heuristic(a, b) {
        // Hexagonal distance heuristic
        const dx = b.col - a.col;
        const dy = b.row - a.row;
        const dz = -dx - dy;
        return (Math.abs(dx) + Math.abs(dy) + Math.abs(dz)) / 2;
    }
    
    updateRoadVisuals() {
        // Remove existing road SVG
        const existingRoads = this.hexgrid.querySelector('.roads-layer');
        if (existingRoads) {
            existingRoads.remove();
        }
        
        // Count visible roads (only those with tier trail or above)
        let roadCount = 0;
        this.hexData.forEach((data, key) => {
            if (data.road && typeof data.road === 'object' && data.road.tier) {
                // Only count roads with a tier (trail, road, highway, or curving-path)
                // Roads with tier = null are hidden
                roadCount++;
            }
        });
        
        console.log('updateRoadVisuals called, visible roads found:', roadCount);
        
        if (roadCount === 0) {
            console.log('No visible roads to draw');
            return;
        }
        
        // Get actual hexgrid dimensions from computed style
        const hexgridRect = this.hexgrid.getBoundingClientRect();
        const gridWidth = hexgridRect.width || this.hexgrid.offsetWidth || 0;
        const gridHeight = hexgridRect.height || this.hexgrid.offsetHeight || 0;
        
        console.log('Grid dimensions:', { gridWidth, gridHeight });
        
        if (gridWidth === 0 || gridHeight === 0) {
            console.warn('Grid has zero dimensions, cannot draw roads');
            return;
        }
        
        // Create SVG layer for roads
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.classList.add('roads-layer');
        svg.style.position = 'absolute';
        svg.style.top = '0';
        svg.style.left = '0';
        svg.style.width = `${gridWidth}px`;
        svg.style.height = `${gridHeight}px`;
        svg.style.pointerEvents = 'none';
        svg.style.zIndex = '200'; // Above terrain, below agents
        svg.setAttribute('viewBox', `0 0 ${gridWidth} ${gridHeight}`);
        svg.setAttribute('preserveAspectRatio', 'none');
        
        // Calculate hex positions based on actual hex elements
        const hexPositions = new Map();
        const hexes = this.hexgrid.querySelectorAll('.hex');
        
        hexes.forEach(hex => {
            const col = parseInt(hex.dataset.col);
            const row = parseInt(hex.dataset.row);
            if (isNaN(col) || isNaN(row)) return;
            
            const key = `${col},${row}`;
            
            // Get position from style (local coordinates, before transform)
            const left = parseFloat(hex.style.left) || 0;
            const top = parseFloat(hex.style.top) || 0;
            const width = parseFloat(hex.style.width) || this.hexSize;
            const height = parseFloat(hex.style.height) || (this.hexSize / this.aspectRatio);
            
            // Get center of hex in local coordinate space
            const x = left + width / 2;
            const y = top + height / 2;
            
            hexPositions.set(key, { x, y, col, row });
        });
        
        // Draw roads between adjacent road hexes
        const drawnRoads = new Set(); // Track drawn roads to avoid duplicates
        let roadsDrawn = 0;
        
        this.hexData.forEach((data, key) => {
            if (data.road && typeof data.road === 'object' && data.road.tier) {
                // Only render roads that have a tier (trail, road, highway, or curving-path)
                // Roads with tier = null are hidden
                const [col, row] = key.split(',').map(Number);
                const neighbors = this.getNeighbors(col, row);
                
                neighbors.forEach(neighbor => {
                    const neighborKey = `${neighbor.col},${neighbor.row}`;
                    const neighborData = this.hexData.get(neighborKey);
                    
                    // Check if neighbor has a road with a visible tier
                    if (neighborData && neighborData.road && typeof neighborData.road === 'object' && neighborData.road.tier) {
                        // Create unique key for this road segment (avoid drawing twice)
                        const roadKey = [key, neighborKey].sort().join('-');
                        if (!drawnRoads.has(roadKey)) {
                            drawnRoads.add(roadKey);
                            
                            // Get tier (use the higher tier if different)
                            // Curving paths have special styling
                            const tier1 = data.road.tier;
                            const tier2 = neighborData.road.tier;
                            
                            // If either is a curving path, use that (they're rendered differently)
                            if (tier1 === 'curving-path' || tier2 === 'curving-path') {
                                const tier = 'curving-path';
                                const pos1 = hexPositions.get(key);
                                const pos2 = hexPositions.get(neighborKey);
                                if (pos1 && pos2) {
                                    this.drawCurvedRoad(svg, pos1, pos2, tier);
                                    roadsDrawn++;
                                }
                                return; // Use return instead of continue in forEach
                            }
                            
                            const tiers = ['trail', 'road', 'highway'];
                            const tierIndex1 = tiers.indexOf(tier1);
                            const tierIndex2 = tiers.indexOf(tier2);
                            const tier = tiers[Math.max(tierIndex1, tierIndex2)];
                            
                            // Get positions
                            const pos1 = hexPositions.get(key);
                            const pos2 = hexPositions.get(neighborKey);
                            
                            if (pos1 && pos2) {
                                // Draw curved dashed line between hex centers
                                this.drawCurvedRoad(svg, pos1, pos2, tier);
                                roadsDrawn++;
                            } else {
                                console.warn('Missing position for road:', { key, neighborKey, pos1, pos2 });
                            }
                        }
                    }
                });
            }
        });
        
        console.log('Roads drawn:', roadsDrawn, 'SVG paths:', svg.querySelectorAll('path').length);
        
        this.hexgrid.appendChild(svg);
    }
    
    drawCurvedRoad(svg, pos1, pos2, tier) {
        if (!pos1 || !pos2) {
            console.warn('drawCurvedRoad: missing positions', { pos1, pos2 });
            return;
        }
        
        // Create curved path using quadratic bezier
        const midX = (pos1.x + pos2.x) / 2;
        const midY = (pos1.y + pos2.y) / 2;
        
        // Add slight curve perpendicular to the line
        const dx = pos2.x - pos1.x;
        const dy = pos2.y - pos1.y;
        const length = Math.sqrt(dx * dx + dy * dy);
        
        if (length === 0) {
            console.warn('drawCurvedRoad: zero length path');
            return;
        }
        
        const perpX = -dy / length;
        const perpY = dx / length;
        
        // Control point for curve - more pronounced for curving paths
        let curveAmount;
        if (tier === 'curving-path') {
            curveAmount = length * 0.4; // 40% curve for curving paths (more pronounced)
        } else {
            curveAmount = length * 0.2; // 20% of line length for regular roads
        }
        const controlX = midX + perpX * curveAmount;
        const controlY = midY + perpY * curveAmount;
        
        // Create path
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        const d = `M ${pos1.x} ${pos1.y} Q ${controlX} ${controlY} ${pos2.x} ${pos2.y}`;
        path.setAttribute('d', d);
        path.setAttribute('fill', 'none');
        path.setAttribute('stroke-linecap', 'round');
        path.setAttribute('stroke-linejoin', 'round');
        path.setAttribute('opacity', '1'); // Ensure visible
        
        // Apply tier-based styling
        switch (tier) {
            case 'curving-path':
                path.setAttribute('stroke', '#8B4513'); // Brown color for curving paths
                path.setAttribute('stroke-width', '2.5');
                path.setAttribute('stroke-dasharray', '10,5'); // Medium dashes, distinct from regular roads
                break;
            case 'trail':
                path.setAttribute('stroke', '#404040'); // Dark grey color for roads
                path.setAttribute('stroke-width', '1');
                path.setAttribute('stroke-dasharray', '4,4'); // Thin, spaced dashes
                break;
            case 'road':
                path.setAttribute('stroke', '#404040'); // Dark grey color for roads
                path.setAttribute('stroke-width', '2');
                path.setAttribute('stroke-dasharray', '8,4'); // Medium dashes
                break;
            case 'highway':
                path.setAttribute('stroke', '#404040'); // Dark grey color for roads
                path.setAttribute('stroke-width', '3');
                path.setAttribute('stroke-dasharray', '12,2'); // Thick, close dashes
                break;
            default:
                path.setAttribute('stroke', '#404040'); // Dark grey color for roads
                path.setAttribute('stroke-width', '1');
                path.setAttribute('stroke-dasharray', '4,4');
        }
        
        svg.appendChild(path);
    }
    
    drawRoadPath(svg, town1, town2, hexPositions) {
        // Find path between towns by following road connections using A* pathfinding
        const startKey = `${town1.col},${town1.row}`;
        const goalKey = `${town2.col},${town2.row}`;
        
        // Use A* pathfinding to find the best road path
        const openSet = [{ key: startKey, col: town1.col, row: town1.row, g: 0, h: 0 }];
        const closedSet = new Set();
        const cameFrom = new Map();
        const gScore = new Map();
        gScore.set(startKey, 0);
        
        const heuristic = (a, b) => {
            return Math.abs(a.col - b.col) + Math.abs(a.row - b.row);
        };
        
        while (openSet.length > 0) {
            // Find node with lowest f score
            openSet.sort((a, b) => (a.g + a.h) - (b.g + b.h));
            const current = openSet.shift();
            
            if (current.key === goalKey) {
                // Reconstruct path
                const path = [];
                let node = current;
                while (node) {
                    path.unshift(node);
                    node = cameFrom.get(node.key);
                }
                
                // Draw the path
                this.drawPathAsRoad(svg, path, hexPositions);
                return;
            }
            
            closedSet.add(current.key);
            
            // Check neighbors
            const neighbors = this.getNeighbors(current.col, current.row);
            for (const neighbor of neighbors) {
                const neighborKey = `${neighbor.col},${neighbor.row}`;
                
                // Skip if out of bounds or already in closed set
                if (neighbor.col < 0 || neighbor.col >= this.width || 
                    neighbor.row < 0 || neighbor.row >= this.height ||
                    closedSet.has(neighborKey)) {
                    continue;
                }
                
                // Check if neighbor has a road or is a town
                const neighborData = this.hexData.get(neighborKey);
                const hasRoad = neighborData && neighborData.road;
                const isTown = neighborData && neighborData.town && neighborData.town.size !== 'ruin';
                const isGoal = neighborKey === goalKey;
                
                if (hasRoad || isTown || isGoal) {
                    const tentativeG = gScore.get(current.key) + 1;
                    const currentG = gScore.get(neighborKey);
                    
                    if (!currentG || tentativeG < currentG) {
                        cameFrom.set(neighborKey, current);
                        gScore.set(neighborKey, tentativeG);
                        
                        const h = heuristic(neighbor, { col: town2.col, row: town2.row });
                        const existing = openSet.find(n => n.key === neighborKey);
                        if (!existing) {
                            openSet.push({ key: neighborKey, col: neighbor.col, row: neighbor.row, g: tentativeG, h });
                        } else {
                            existing.g = tentativeG;
                            existing.h = h;
                        }
                    }
                }
            }
        }
        
        // No path found
        return;
    }
    
    drawPathAsRoad(svg, path, hexPositions) {
        if (path.length < 2) return;
        
        // Convert path to SVG points
        const points = path.map(node => {
            const pos = hexPositions.get(node.key);
            return pos ? { x: pos.x, y: pos.y } : null;
        }).filter(p => p !== null);
        
        if (points.length < 2) return;
        
        // Create path element with smooth curves
        const pathElement = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        
        // Build path string using simple lines for better clarity
        let pathData = `M ${points[0].x} ${points[0].y}`;
        
        // Use simple lines connecting each point for clearer road visualization
        for (let i = 1; i < points.length; i++) {
            pathData += ` L ${points[i].x} ${points[i].y}`;
        }
        
        // Add a subtle shadow/outline for better visibility
        const shadowPath = pathElement.cloneNode(false);
        shadowPath.setAttribute('d', pathData);
        shadowPath.setAttribute('stroke', '#000000');
        shadowPath.setAttribute('stroke-width', '5');
        shadowPath.setAttribute('fill', 'none');
        shadowPath.setAttribute('stroke-linecap', 'round');
        shadowPath.setAttribute('stroke-linejoin', 'round');
        shadowPath.setAttribute('opacity', '0.3');
        svg.appendChild(shadowPath);
        
        // Main road path
        pathElement.setAttribute('d', pathData);
        pathElement.setAttribute('stroke', '#404040'); // Dark grey road color
        pathElement.setAttribute('stroke-width', '4');
        pathElement.setAttribute('fill', 'none');
        pathElement.setAttribute('stroke-linecap', 'round');
        pathElement.setAttribute('stroke-linejoin', 'round');
        pathElement.setAttribute('opacity', '0.9');
        
        svg.appendChild(pathElement);
    }
    
    clearRoads() {
        // Clear roads map
        this.roads.clear();
        
        // Remove roads from all hex data
        this.hexData.forEach((data, key) => {
            if (data.road) {
                delete data.road;
                // Remove hex data entry if it's now empty
                if (Object.keys(data).length === 0) {
                    this.hexData.delete(key);
                }
            }
        });
        
        // Update visuals
        this.updateRoadVisuals();
    }
    
    generateResources() {
        // Clear existing resources
        this.hexData.forEach((data, key) => {
            if (data.resource) {
                delete data.resource;
                // Also delete resourceValue if it exists
                if (data.resourceValue !== undefined) {
                    delete data.resourceValue;
                }
                // Remove hex data entry if it's now empty (but preserve other properties like town, forest, etc.)
                if (Object.keys(data).length === 0) {
                    this.hexData.delete(key);
                }
            }
        });
        
        // Resource placement rules:
        // Fish: Coastal hexes
        // Gold: Mountains
        // Timber: Forests or Hills
        // Coal: Hills
        
        let resourcesPlaced = 0;
        
        for (let col = 0; col < this.width; col++) {
            for (let row = 0; row < this.height; row++) {
                const key = `${col},${row}`;
                const terrain = this.terrainData.get(key);
                const hexData = this.hexData.get(key);
                
                if (!terrain) continue; // Skip if no terrain data
                
                let resource = null;
                
                // Check for Fish (Ocean hexes)
                if (terrain.type === 'Ocean' || terrain.type === 'Deep Ocean') {
                    if (Math.random() < this.resourceConfig.fish.likelihood) {
                        resource = 'fish';
                    }
                }
                // Check for Gold (Mountains)
                else if (terrain.type === 'Mountains') {
                    if (Math.random() < this.resourceConfig.gold.likelihood) {
                        resource = 'gold';
                    }
                }
                // Check for Timber (mostly in Forests)
                if (hexData && hexData.forest) {
                    // Timber is very likely in forests (use higher likelihood)
                    if (Math.random() < this.resourceConfig.timber.likelihood * 1.5) {
                        resource = 'timber';
                    }
                } else if (terrain.type === 'Hills') {
                    // Small chance for timber in hills without forests
                    if (Math.random() < this.resourceConfig.timber.likelihood * 0.3) {
                        resource = 'timber';
                    }
                }
                // Check for Coal (more likely in Swamps, also in Hills)
                if (!resource) {
                    if (hexData && hexData.swamp) {
                        // Coal is more likely in swamps (use higher likelihood)
                        if (Math.random() < this.resourceConfig.coal.likelihood * 2.0) {
                            resource = 'coal';
                        }
                    } else if (terrain.type === 'Hills') {
                        // Standard chance for coal in hills
                        if (Math.random() < this.resourceConfig.coal.likelihood) {
                            resource = 'coal';
                        }
                    }
                }
                
                // Place the resource with its value
                if (resource) {
                    const resourceValue = this.resourceConfig[resource].value;
                    
                    // Always ensure hexData entry exists and resource is stored
                    if (!hexData) {
                        this.hexData.set(key, { resource, resourceValue });
                    } else {
                        // Ensure we don't overwrite existing data, just add/update resource fields
                        hexData.resource = resource;
                        hexData.resourceValue = resourceValue;
                    }
                    
                    // Double-check: verify resource was stored correctly
                    const storedData = this.hexData.get(key);
                    if (!storedData || !storedData.resource || storedData.resourceValue === undefined) {
                        console.warn(`[Resource Generation] Failed to store resource ${resource} at ${key}, retrying...`, storedData);
                        // Retry storing
                        if (!storedData) {
                            this.hexData.set(key, { resource, resourceValue });
                        } else {
                            storedData.resource = resource;
                            storedData.resourceValue = resourceValue;
                        }
                    }
                    
                    resourcesPlaced++;
                    
                    // If fish resource, impact adjacent hex wealth
                    if (resource === 'fish') {
                        this.applyFishWealthImpact(key, resourceValue);
                    }
                    
                    // Update visual - ensure it matches the stored data
                    const coordinate = (col + 1).toString().padStart(2, '0') + (row + 1).toString().padStart(2, '0');
                    const hex = this.hexgrid.querySelector(`[data-coordinate="${coordinate}"]`);
                    if (hex) {
                        hex.classList.remove('has-resource-fish', 'has-resource-gold', 'has-resource-timber', 'has-resource-coal');
                        hex.classList.add(`has-resource-${resource}`);
                    } else {
                        console.warn(`[Resource Generation] Hex not found for coordinate ${coordinate} (col: ${col}, row: ${row})`);
                    }
                }
            }
        }
        
        // Update all hex values after resource generation
        this.updateAllHexValues();
        
        // Ensure all hex visuals are updated with resources
        this.refreshAllHexVisuals();
        
        console.log(`Generated ${resourcesPlaced} resources`);
    }
    
    refreshAllHexVisuals() {
        // Refresh visual state of all hexes to ensure resources are displayed
        const hexes = this.hexgrid.querySelectorAll('.hex');
        hexes.forEach(hex => {
            const col = parseInt(hex.dataset.col);
            const row = parseInt(hex.dataset.row);
            const key = `${col},${row}`;
            const hexData = this.hexData.get(key);
            
            // Update resource classes
            hex.classList.remove('has-resource-fish', 'has-resource-gold', 'has-resource-timber', 'has-resource-coal');
            if (hexData && hexData.resource) {
                hex.classList.add(`has-resource-${hexData.resource}`);
            }
        });
    }
    
    applyFishWealthImpact(fishKey, fishValue) {
        // Fish resources impact wealth of all adjacent hexes
        const [col, row] = fishKey.split(',').map(Number);
        const neighbors = this.getNeighbors(col, row);
        
        // Wealth bonus from fish (10% of fish value per adjacent hex)
        const wealthBonus = Math.floor(fishValue * 0.1);
        
        neighbors.forEach(neighbor => {
            // Only impact land hexes (not ocean)
            const neighborKey = `${neighbor.col},${neighbor.row}`;
            const neighborTerrain = this.terrainData.get(neighborKey);
            
            if (neighborTerrain && neighborTerrain.type !== 'Ocean' && neighborTerrain.type !== 'Deep Ocean') {
                const neighborData = this.hexData.get(neighborKey);
                
                if (!neighborData) {
                    this.hexData.set(neighborKey, { wealth: wealthBonus });
                } else {
                    neighborData.wealth = (neighborData.wealth || 0) + wealthBonus;
                }
                
                // Update economy system if there's a town (not ruins)
                if (neighborData && neighborData.town && neighborData.town.size !== 'ruin' && this.economySystem) {
                    const townData = this.economySystem.towns.get(neighborKey);
                    if (townData) {
                        townData.wealth = (townData.wealth || 0) + wealthBonus;
                    }
                }
            }
        });
    }
    
    clearResources() {
        // Clear resources from all hex data
        this.hexData.forEach((data, key) => {
            if (data.resource) {
                delete data.resource;
                // Also delete resourceValue if it exists
                if (data.resourceValue !== undefined) {
                    delete data.resourceValue;
                }
                // Don't delete the hex data entry if it has other properties (town, forest, swamp, lair, road, etc.)
                // Only delete if it's completely empty
                const remainingKeys = Object.keys(data);
                if (remainingKeys.length === 0) {
                    this.hexData.delete(key);
                }
            }
        });
        
        // Remove resource visuals
        const hexes = this.hexgrid.querySelectorAll('.hex');
        hexes.forEach(hex => {
            hex.classList.remove('has-resource-fish', 'has-resource-gold', 'has-resource-timber', 'has-resource-coal');
        });
        
        // Update all hex values after clearing resources
        this.updateAllHexValues();
    }
    
    startSimulation() {
        // Check for towns
        const towns = [];
        this.hexData.forEach((data, key) => {
            if (data.town) {
                const [col, row] = key.split(',').map(Number);
                towns.push({ key, col, row });
                
                // Ensure town has proper structure - start as settlement if not specified
                if (typeof data.town === 'boolean' || !data.town.size) {
                    if (typeof data.town === 'boolean') {
                        data.town = {
                            size: 'settlement',
                            population: 10,
                            name: `Settlement ${key}`,
                            tradeRoutes: []
                        };
                    } else {
                        data.town.size = data.town.size || 'settlement';
                        data.town.tradeRoutes = data.town.tradeRoutes || [];
                    }
                }
                
                // Ensure settlements start with minimal population and wealth
                // Don't reset ruins - they should remain ruins
                if (data.town.size === 'settlement' && data.town.size !== 'ruin') {
                    if (!data.town.population || data.town.population < 10) {
                        data.town.population = 10;
                    }
                    // Initialize wealth if not set
                    if (!data.wealth || data.wealth < 50) {
                        data.wealth = 50;
                    }
                }
                
                // Register towns with systems
                this.economySystem.registerTown(key, data.town);
                this.populationSystem.registerTown(key, data.town);
            }
        });
        
        // Check for towns OR settlers - either can start the simulation
        const settlers = [];
        if (this.simulationManager) {
            this.simulationManager.agents.forEach(agent => {
                if (agent.type === 'settler' && !agent.settled) {
                    settlers.push(agent);
                }
            });
        }
        
        if (towns.length < 1 && settlers.length < 1) {
            alert('Need at least 1 town or 1 settler to run simulation');
            return;
        }
        
        // Initialize traversable values if needed
        if (this.traversableValues.size === 0) {
            this.traversableValues.clear();
        }
        
        // Reset simulation state
        this.simulationRunning = true;
        this.simulationPaused = false;
        this.simulationIteration = 0;
        this.simulationAgents = [];
        
        // Reset new simulation system
        this.simulationManager.running = true;
        this.simulationManager.paused = false;
        this.simulationManager.tick = 0;
        
        // Preserve any settlers that were placed before simulation started
        const existingSettlers = this.simulationManager.agents.filter(a => a.type === 'settler' && !a.settled);
        
        // Clear other agents but preserve settlers
        this.simulationManager.clear();
        
        // Restore settlers
        existingSettlers.forEach(settler => {
            this.simulationManager.addAgent(settler);
            // Ensure settler has a goal to start moving
            if (!settler.goal || settler.reached) {
                settler.findBestLocation(this);
            }
        });
        
        this.eventLogger.currentTick = 0;
        
        // Update progress bar to show initial state
        this.updateSimulationProgress();
        
        // Spawn initial agents for each settlement
        console.log('Starting simulation with settlements:', towns.length);
        console.log('Preserved settlers:', existingSettlers.length);
        this.simulationManager.spawnAgents(this.enabledAgentTypes);
        console.log('Total agents after spawn:', this.simulationManager.agents.length);
        
        // Update agent visuals to show all agents including settlers
        this.simulationManager.updateAgentVisuals();
        
        // Ensure settlement icons are visible when simulation starts
        this.refreshTownVisuals();
        
        // Update statistics tables when simulation starts
        if (this.simulationManager) {
            this.simulationManager.updateStatisticsTables();
        }
        
        // Ensure agents start exploring/gathering immediately
        this.simulationManager.agents.forEach(agent => {
            if (agent.type === 'gatherer' && !agent.goal) {
                // Gatherers should immediately seek resources
                agent.findNearestResource(this);
            } else if (agent.type === 'explorer' && !agent.goal) {
                // Explorers should start exploring
                agent.findUnexploredArea(this);
            } else if (agent.type === 'settler' && (!agent.goal || agent.reached)) {
                // Settlers should find their best location
                agent.findBestLocation(this);
            }
        });
        
        // Update UI
        const startBtn = document.getElementById('startSimulation');
        const pauseBtn = document.getElementById('pauseSimulation');
        const stopBtn = document.getElementById('stopSimulation');
        
        if (startBtn) startBtn.disabled = true;
        if (pauseBtn) pauseBtn.disabled = false;
        if (stopBtn) stopBtn.disabled = false;
        
        // Start simulation loop
        console.log('Starting simulation loop...');
        this.runSimulationIteration();
    }
    
    pauseSimulation() {
        this.simulationPaused = !this.simulationPaused;
        const pauseBtn = document.getElementById('pauseSimulation');
        if (pauseBtn) {
            pauseBtn.textContent = this.simulationPaused ? 'Resume' : 'Pause';
        }
        
        if (!this.simulationPaused) {
            this.runSimulationIteration();
        }
    }
    
    stopSimulation() {
        this.simulationRunning = false;
        this.simulationPaused = false;
        this.simulationAgents = [];
        
        // Stop new simulation system
        this.simulationManager.running = false;
        this.simulationManager.paused = false;
        
        if (this.simulationAnimationFrame) {
            clearTimeout(this.simulationAnimationFrame);
            this.simulationAnimationFrame = null;
        }
        
        // Update UI
        const startBtn = document.getElementById('startSimulation');
        const pauseBtn = document.getElementById('pauseSimulation');
        const stopBtn = document.getElementById('stopSimulation');
        
        if (startBtn) startBtn.disabled = false;
        if (pauseBtn) {
            pauseBtn.disabled = true;
            pauseBtn.textContent = 'Pause';
        }
        if (stopBtn) stopBtn.disabled = true;
        
        // Generate roads from final traversable values
        // Roads are now created by traders when settlements evolve to towns
        // No automatic road generation from traversable values
        
        // Log simulation end
        this.logEvent('simulation_stopped', {
            tick: this.simulationManager.tick,
            iterations: this.simulationIteration
        });
    }
    
    clearSimulation() {
        if (this.simulationRunning) {
            if (!confirm('Simulation is running. Stop and clear?')) {
                return;
            }
            this.stopSimulation();
        }
        
        this.traversableValues.clear();
        this.updateTraversableVisuals();
        
        // Clear new simulation system
        this.simulationManager.clear();
        this.eventLogger.clearHistory();
        
        // Clear roads generated from simulation
        this.clearRoads();
    }
    
    runSimulationIteration() {
        if (!this.simulationRunning || this.simulationPaused) {
            console.log('Simulation stopped or paused. Running:', this.simulationRunning, 'Paused:', this.simulationPaused);
            return;
        }
        
        // Check if we've reached max iterations (0 means unlimited)
        if (this.simulationMaxIterations > 0 && this.simulationIteration >= this.simulationMaxIterations) {
            console.log('Simulation reached max iterations:', this.simulationIteration, '/', this.simulationMaxIterations);
            this.stopSimulation();
            return;
        }
        
        // Update new simulation system
        this.simulationManager.update();
        
        // Spawn legacy agents for road erosion (if enabled)
        const towns = [];
        this.hexData.forEach((data, key) => {
            if (data.town) {
                const [col, row] = key.split(',').map(Number);
                towns.push({ key, col, row });
            }
        });
        
        // Spawn legacy road agents for this iteration
        if (towns.length > 0) {
            for (let i = 0; i < this.simulationAgentsPerIteration; i++) {
                const startTown = towns[Math.floor(Math.random() * towns.length)];
                let endTown = towns[Math.floor(Math.random() * towns.length)];
                while (endTown.key === startTown.key && towns.length > 1) {
                    endTown = towns[Math.floor(Math.random() * towns.length)];
                }
                
                const agent = {
                    current: { col: startTown.col, row: startTown.row },
                    goal: { col: endTown.col, row: endTown.row },
                    path: [{ col: startTown.col, row: startTown.row }],
                    reached: false
                };
                
                this.simulationAgents.push(agent);
            }
        }
        
        // Move legacy agents one step
        this.moveAgents();
        
        // Spawn new agents periodically (check before increment)
        if (this.simulationIteration % 10 === 0) {
            this.simulationManager.spawnAgents(this.enabledAgentTypes);
        }
        
        // Apply decay to traversable values
        this.applyDecay();
        
        // Increment iteration counter before updating progress
        this.simulationIteration++;
        
        // Update visuals
        this.updateTraversableVisuals();
        this.updateSimulationProgress();
        
        // Update road visuals if roads exist
        this.updateRoadVisuals();
        
        // Ensure towns remain visible during simulation (refresh after traversable visuals)
        this.refreshTownVisuals();
        
        // Schedule next iteration
        this.simulationAnimationFrame = setTimeout(() => {
            this.runSimulationIteration();
        }, this.simulationAnimationSpeed);
    }
    
    moveAgents() {
        const activeAgents = [];
        
        for (const agent of this.simulationAgents) {
            if (agent.reached) continue;
            
            const currentKey = `${agent.current.col},${agent.current.row}`;
            const goalKey = `${agent.goal.col},${agent.goal.row}`;
            
            // Check if reached goal
            if (currentKey === goalKey) {
                agent.reached = true;
                continue;
            }
            
            // Find next step using terrain-aware pathfinding (legacy agents don't have pathDeviation)
            const next = this.findNextStep(agent.current, agent.goal, 0.3);
            
            if (next) {
                agent.current = next;
                agent.path.push(next);
                
                // Increment traversable value
                const nextKey = `${next.col},${next.row}`;
                const currentValue = this.traversableValues.get(nextKey) || 0;
                this.traversableValues.set(nextKey, currentValue + 1);
                
                activeAgents.push(agent);
            } else {
                agent.reached = true;
            }
        }
        
        this.simulationAgents = activeAgents;
    }
    
    findNextStep(current, goal, pathDeviation = 0.3, agentType = null) {
        // Use A* with terrain awareness and preference for already traversed paths
        // pathDeviation: 0 = strict optimal path, 1 = very random
        const neighbors = this.getNeighbors(current.col, current.row);
        const candidates = [];
        
        for (const neighbor of neighbors) {
            const neighborKey = `${neighbor.col},${neighbor.row}`;
            
            // Skip if out of bounds
            if (neighbor.col < 0 || neighbor.col >= this.width || 
                neighbor.row < 0 || neighbor.row >= this.height) {
                continue;
            }
            
            // Get terrain info
            let terrainCost = 1.0;
            if (this.terrainData.has(neighborKey)) {
                const terrain = this.terrainData.get(neighborKey);
                const waterTypes = ['Deep Ocean', 'Ocean', 'Coast'];
                const mountainTypes = ['Mountains'];
                
                // Allow water movement but with higher cost (fishing routes)
                // Settlers can move through water more easily (they're good at creating paths)
                if (waterTypes.includes(terrain.type)) {
                    const isSettler = agentType === 'settler';
                    if (terrain.type === 'Coast') {
                        terrainCost += isSettler ? 1.0 : 2.0; // Settlers find coast easier
                    } else if (terrain.type === 'Ocean') {
                        terrainCost += isSettler ? 2.0 : 4.0; // Settlers find ocean easier
                    } else if (terrain.type === 'Deep Ocean') {
                        terrainCost += isSettler ? 3.0 : 6.0; // Settlers find deep ocean easier
                    }
                }
                
                if (mountainTypes.includes(terrain.type)) {
                    terrainCost += 5.0; // Penalty for mountains
                }
            }
            
            // Check if this hex is a ruin - agents should avoid ruins (treat like very difficult terrain)
            const neighborHexData = this.hexData.get(neighborKey);
            if (neighborHexData && neighborHexData.town && neighborHexData.town.size === 'ruin') {
                terrainCost += 50.0; // Very high penalty for ruins - agents should avoid them
            }
            
            // Check if this hex is adjacent to a lair (reduces traversability by 50%)
            const adjacentLairs = this.getAdjacentLairs(neighbor.col, neighbor.row);
            const hasAdjacentLair = adjacentLairs > 0;
            
            // Prefer already traversed paths (road formation)
            // Gatherers are less influenced by traversability (can reach resources even on untraveled paths)
            let traversableValue = this.traversableValues.get(neighborKey) || 0;
            const baseValue = this.baseTraversabilityValues.get(neighborKey) || 3;
            
            // Reduce traversability by 50% if adjacent to a lair
            if (hasAdjacentLair) {
                traversableValue = traversableValue * 0.5;
            }
            
            const agentImprovement = Math.max(0, traversableValue - baseValue);
            
            // Default traversability multiplier (for traders and other agents)
            let traversabilityMultiplier = 2.0;
            const isGatherer = agentType === 'gatherer';
            const isSettler = agentType === 'settler';
            
            // Gatherers and settlers prioritize value/resources over traversability
            if (isGatherer || isSettler) {
                traversabilityMultiplier = 0.5; // Get 50% of traversability bonus
            }
            
            const traversableBonus = agentImprovement * traversabilityMultiplier;
            terrainCost = Math.max(0.1, terrainCost - traversableBonus);
            
            // Strongly prefer road hexes, especially highways
            // Gatherers and settlers still benefit from roads but less so than traders
            // neighborHexData already declared above
            if (neighborHexData && neighborHexData.road && typeof neighborHexData.road === 'object') {
                const roadTier = neighborHexData.road.tier || 'trail';
                if (isGatherer || isSettler) {
                    // Gatherers and settlers get reduced road bonuses (prioritize value/resources over ease of travel)
                    switch (roadTier) {
                        case 'highway':
                            terrainCost *= 0.5; // Moderate preference (50% cost reduction)
                            break;
                        case 'road':
                            terrainCost *= 0.7; // Light preference (30% cost reduction)
                            break;
                        case 'trail':
                            terrainCost *= 0.9; // Very light preference (10% cost reduction)
                            break;
                    }
                } else {
                    // Traders and other agents get full road bonuses
                    switch (roadTier) {
                        case 'highway':
                            terrainCost *= 0.1; // Very strong preference for highways (90% cost reduction)
                            break;
                        case 'road':
                            terrainCost *= 0.3; // Strong preference for roads (70% cost reduction)
                            break;
                        case 'trail':
                            terrainCost *= 0.6; // Moderate preference for trails (40% cost reduction)
                            break;
                    }
                }
            }
            
            // Calculate score (distance to goal + terrain cost)
            const distance = this.heuristic(neighbor, goal);
            const score = distance + terrainCost;
            
            candidates.push({ neighbor, score });
        }
        
        if (candidates.length === 0) return null;
        
        // Sort by score
        candidates.sort((a, b) => a.score - b.score);
        
        // Apply path deviation: higher deviation = more likely to pick non-optimal path
        if (pathDeviation > 0 && candidates.length > 1) {
            const deviationRange = Math.ceil(candidates.length * pathDeviation);
            const randomIndex = Math.min(
                Math.floor(Math.random() * deviationRange),
                candidates.length - 1
            );
            return candidates[randomIndex].neighbor;
        }
        
        return candidates[0].neighbor;
    }
    
    getAdjacentLairs(col, row) {
        // Count how many active (non-abandoned) lairs are adjacent to this hex
        const neighbors = this.getNeighbors(col, row);
        let lairCount = 0;
        
        neighbors.forEach(neighbor => {
            const neighborKey = `${neighbor.col},${neighbor.row}`;
            if (neighbor.col >= 0 && neighbor.col < this.width &&
                neighbor.row >= 0 && neighbor.row < this.height) {
                const hexData = this.hexData.get(neighborKey);
                if (hexData && hexData.lair) {
                    const lairData = typeof hexData.lair === 'object' ? hexData.lair : {};
                    // Only count active lairs (not abandoned)
                    if (lairData.status !== 'abandoned') {
                        lairCount++;
                    }
                }
            }
        });
        
        return lairCount;
    }
    
    updateAdjacentHexesForLair(lairKey, isAdding) {
        // When a lair is added/removed, update traversable values of adjacent hexes
        const [col, row] = lairKey.split(',').map(Number);
        const neighbors = this.getNeighbors(col, row);
        
        neighbors.forEach(neighbor => {
            const neighborKey = `${neighbor.col},${neighbor.row}`;
            if (neighbor.col >= 0 && neighbor.col < this.width &&
                neighbor.row >= 0 && neighbor.row < this.height) {
                // Reduce traversable value when lair is added, restore when removed
                const currentValue = this.traversableValues.get(neighborKey) || 0;
                if (isAdding) {
                    // Reduce traversability by 50% when lair is added
                    this.traversableValues.set(neighborKey, Math.max(0, currentValue * 0.5));
                } else {
                    // Note: We can't fully restore, but we can increase it slightly
                    // The actual restoration would require tracking original values
                    // For now, just ensure it doesn't go negative
                }
            }
        });
        
        // Update visuals if simulation is running
        if (this.simulationRunning) {
            this.updateTraversableVisuals();
        }
    }
    
    applyDecay() {
        // Legacy method - now calls decayTraversabilityValues
        this.decayTraversabilityValues();
    }
    
    decayTraversabilityValues() {
        // Apply gradual decay to agent-improved traversability values toward base
        // Only decays values above base, preserving base terrain traversability
        this.traversableValues.forEach((value, key) => {
            const baseValue = this.baseTraversabilityValues.get(key) || 3;
            
            // Only decay if value is above base (agent improvements)
            if (value > baseValue) {
                // Exponential decay toward base: decay 15% per tick
                // Formula: decayedValue = baseValue + (currentValue - baseValue) * 0.85
                const agentImprovement = value - baseValue;
                const decayedImprovement = agentImprovement * 0.85;
                const newValue = baseValue + decayedImprovement;
                
                // If decayed value is very close to base, set to base
                if (newValue < baseValue + 0.1) {
                    this.traversableValues.set(key, baseValue);
                } else {
                    this.traversableValues.set(key, newValue);
                }
            } else if (value < baseValue) {
                // If value is somehow below base, restore to base
                this.traversableValues.set(key, baseValue);
            }
        });
    }
    
    // Get traversability value for a hex (base + agent improvements + road bonuses)
    getTraversabilityValue(key, col, row) {
        // Get base traversability
        const baseValue = this.baseTraversabilityValues.get(key) || 3;
        
        // Get agent-improved value (includes base)
        let traversability = this.traversableValues.get(key) || baseValue;
        
        // Reduce traversability by 50% if adjacent to a lair
        const adjacentLairs = this.getAdjacentLairs(col, row);
        if (adjacentLairs > 0) {
            traversability = traversability * 0.5;
        }
        
        // Apply road bonus if road exists
        const hexData = this.hexData.get(key);
        if (hexData && hexData.road && typeof hexData.road === 'object') {
            const roadTier = hexData.road.tier || 'trail';
            switch (roadTier) {
                case 'trail':
                    traversability += 10;
                    break;
                case 'road':
                    traversability += 25;
                    break;
                case 'highway':
                    traversability += 50;
                    break;
            }
        }
        
        return traversability;
    }
    
    // Helper method to initialize or update a road
    initializeRoad(key, currentTick) {
        if (!this.hexData.has(key)) {
            this.hexData.set(key, {});
        }
        const hexData = this.hexData.get(key);
        const [col, row] = key.split(',').map(Number);
        
        if (!hexData.road) {
            // Initialize new road - start without a tier (hidden until it reaches trail threshold)
            hexData.road = {
                tier: null, // No tier yet - road is hidden
                lastUsed: currentTick || this.eventLogger.currentTick || 0,
                traversability: this.getTraversabilityValue(key, col, row)
            };
        } else {
            // Update existing road - never delete it, just update properties
            hexData.road.lastUsed = currentTick || this.eventLogger.currentTick || 0;
            hexData.road.traversability = this.getTraversabilityValue(key, col, row);
        }
    }
    
    generateRoadsFromTraversable() {
        // Clear existing roads
        this.clearRoads();
        
        const currentTick = this.eventLogger.currentTick || 0;
        
        // Generate roads from hexes above threshold (only agent movement, not terrain)
        this.traversableValues.forEach((value, key) => {
            // Only consider agent improvement (subtract base terrain)
            const baseValue = this.baseTraversabilityValues.get(key) || 3;
            const agentImprovement = value - baseValue;
            
            // Only create roads based on agent movement, not terrain
            if (agentImprovement >= this.simulationRoadThreshold) {
                this.initializeRoad(key, currentTick);
            }
        });
        
        // Update road visuals
        this.updateRoadVisuals();
    }
    
    // Get agent-improved traversability only (excludes base terrain)
    getAgentTraversability(key) {
        const baseValue = this.baseTraversabilityValues.get(key) || 3;
        const currentValue = this.traversableValues.get(key) || baseValue;
        // Return only the agent improvement (subtract base terrain)
        return Math.max(0, currentValue - baseValue);
    }
    
    createRoadsFromTraversability() {
        // Legacy function - kept for compatibility but no longer used
        // Roads are now created via updateRoadsByPercentile()
    }
    
    updateRoadsByPercentile() {
        // Collect all hexes with agent-improved traversability
        const traversabilityScores = [];
        this.traversableValues.forEach((value, key) => {
            const agentTraversability = this.getAgentTraversability(key);
            if (agentTraversability > 0) {
                traversabilityScores.push({ key, score: agentTraversability });
            }
        });
        
        if (traversabilityScores.length === 0) {
            return; // No traversability data yet
        }
        
        // Sort by score (descending)
        traversabilityScores.sort((a, b) => b.score - a.score);
        
        // Calculate percentiles
        const top10PercentIndex = Math.floor(traversabilityScores.length * 0.1);
        const top20PercentIndex = Math.floor(traversabilityScores.length * 0.2);
        
        // Get top 10% and next 10% (10-20th percentile)
        const top10Percent = traversabilityScores.slice(0, top10PercentIndex);
        const next10Percent = traversabilityScores.slice(top10PercentIndex, top20PercentIndex);
        
        // Find all cities (for connecting top 10% to cities)
        const cities = [];
        this.hexData.forEach((data, key) => {
            if (data.town && data.town.size === 'city') {
                const [col, row] = key.split(',').map(Number);
                cities.push({ col, row, key });
            }
        });
        
        // Don't clear existing roads - just update their tiers based on traversability
        // Roads will be hidden/shown based on tier, but never deleted
        // First, update tiers for all existing roads
        this.updateRoadTiersWithoutDeletion();
        
        const currentTick = this.eventLogger.currentTick || 0;
        
        // Create roads for top 10% - connect them to cities and to each other
        // Connect top 10% hexes to cities
        if (cities.length > 0) {
            top10Percent.forEach(item => {
                const [col, row] = item.key.split(',').map(Number);
                
                // Find nearest city
                let nearestCity = null;
                let minDistance = Infinity;
                cities.forEach(city => {
                    const distance = Math.abs(col - city.col) + Math.abs(row - city.row);
                    if (distance < minDistance) {
                        minDistance = distance;
                        nearestCity = city;
                    }
                });
                
                if (nearestCity) {
                    // Create road from this hex to the nearest city
                    this.createRoadPath(item.key, nearestCity.key, 'highway', currentTick);
                }
            });
        }
        
        // Connect top 10% hexes to each other (within reasonable distance)
        for (let i = 0; i < top10Percent.length; i++) {
            for (let j = i + 1; j < top10Percent.length; j++) {
                const hex1 = top10Percent[i];
                const hex2 = top10Percent[j];
                const [col1, row1] = hex1.key.split(',').map(Number);
                const [col2, row2] = hex2.key.split(',').map(Number);
                
                // Only connect if within reasonable distance (e.g., 10 hexes)
                const distance = Math.abs(col1 - col2) + Math.abs(row1 - row2);
                if (distance <= 10) {
                    this.createRoadPath(hex1.key, hex2.key, 'highway', currentTick);
                }
            }
        }
        
        // Create roads for next 10% (10-20th percentile) - these become regular roads
        next10Percent.forEach(item => {
            const hexData = this.hexData.get(item.key) || {};
            if (!hexData.road || hexData.road.tier !== 'highway') {
                this.initializeRoad(item.key, currentTick);
                if (hexData.road) {
                    hexData.road.tier = 'road';
                }
            }
        });
        
        // Update road visuals
        this.updateRoadVisuals();
    }
    
    updateRoadTiersWithoutDeletion() {
        // Update road tiers based on traversability, but never delete roads
        // Roads below trail threshold are hidden (tier = null) but persist
        const trailThreshold = this.trailThreshold || 8;
        const roadThreshold = this.roadThreshold || 20;
        const highwayThreshold = this.highwayThreshold || 50;
        
        this.hexData.forEach((data, key) => {
            if (data.road && typeof data.road === 'object' && data.road.tier !== 'curving-path') {
                // Get agent-improved traversability
                const agentTraversability = this.getAgentTraversability(key);
                
                // Update tier based on traversability, but never delete the road
                let newTier = null;
                if (agentTraversability >= highwayThreshold) {
                    newTier = 'highway';
                } else if (agentTraversability >= roadThreshold) {
                    newTier = 'road';
                } else if (agentTraversability >= trailThreshold) {
                    newTier = 'trail';
                } else {
                    // Below trail threshold - hide the road (tier = null) but keep it
                    newTier = null;
                }
                
                // Update tier if changed
                if (newTier !== data.road.tier) {
                    data.road.tier = newTier;
                    const [col, row] = key.split(',').map(Number);
                    data.road.traversability = this.getTraversabilityValue(key, col, row);
                }
            }
        });
    }
    
    createRoadPath(fromKey, toKey, tier, currentTick) {
        // Use A* pathfinding to create a road path between two hexes
        const [fromCol, fromRow] = fromKey.split(',').map(Number);
        const [toCol, toRow] = toKey.split(',').map(Number);
        
        const start = { col: fromCol, row: fromRow };
        const goal = { col: toCol, row: toRow };
        
        const path = this.findRoadPath(start, goal);
        
        if (path && path.length > 0) {
            // Mark all hexes in path as having a road
            path.forEach(hex => {
                const hexKey = `${hex.col},${hex.row}`;
                if (!this.hexData.has(hexKey)) {
                    this.hexData.set(hexKey, {});
                }
                const hexData = this.hexData.get(hexKey);
                
                // Only set if not already a highway (highways take precedence)
                if (!hexData.road || hexData.road.tier !== 'highway') {
                    this.initializeRoad(hexKey, currentTick);
                    if (hexData.road) {
                        hexData.road.tier = tier;
                    }
                }
            });
        }
    }
    
    findRoadPath(from, to) {
        // Simple A* pathfinding for road creation
        const openSet = [from];
        const cameFrom = new Map();
        const gScore = new Map();
        const fScore = new Map();
        const closedSet = new Set();
        
        const startKey = `${from.col},${from.row}`;
        const goalKey = `${to.col},${to.row}`;
        
        gScore.set(startKey, 0);
        fScore.set(startKey, this.heuristic(from, to));
        
        while (openSet.length > 0) {
            // Find node with lowest fScore
            let current = openSet[0];
            let currentKey = `${current.col},${current.row}`;
            let lowestF = fScore.get(currentKey) || Infinity;
            
            for (const node of openSet) {
                const key = `${node.col},${node.row}`;
                const f = fScore.get(key) || Infinity;
                if (f < lowestF) {
                    current = node;
                    currentKey = key;
                    lowestF = f;
                }
            }
            
            if (currentKey === goalKey) {
                // Reconstruct path
                const path = [];
                let node = to;
                while (node) {
                    path.unshift(node);
                    const nodeKey = `${node.col},${node.row}`;
                    node = cameFrom.get(nodeKey);
                }
                return path;
            }
            
            // Remove current from openSet and add to closedSet
            const currentIndex = openSet.findIndex(n => `${n.col},${n.row}` === currentKey);
            openSet.splice(currentIndex, 1);
            closedSet.add(currentKey);
            
            // Check neighbors
            const neighbors = this.getNeighbors(current.col, current.row);
            for (const neighbor of neighbors) {
                const neighborKey = `${neighbor.col},${neighbor.row}`;
                
                // Skip if out of bounds or already in closed set
                if (neighbor.col < 0 || neighbor.col >= this.width ||
                    neighbor.row < 0 || neighbor.row >= this.height ||
                    closedSet.has(neighborKey)) {
                    continue;
                }
                
                // Calculate terrain cost (prefer existing roads)
                let terrainCost = 1.0;
                const neighborHexData = this.hexData.get(neighborKey);
                if (neighborHexData && neighborHexData.road) {
                    terrainCost *= 0.3; // Prefer existing roads
                }
                
                // Calculate tentative gScore
                const tentativeG = (gScore.get(currentKey) || 0) + terrainCost;
                
                if (!gScore.has(neighborKey) || tentativeG < gScore.get(neighborKey)) {
                    cameFrom.set(neighborKey, current);
                    gScore.set(neighborKey, tentativeG);
                    fScore.set(neighborKey, tentativeG + this.heuristic(neighbor, to));
                    
                    if (!openSet.find(n => `${n.col},${n.row}` === neighborKey)) {
                        openSet.push(neighbor);
                    }
                }
            }
        }
        
        return null; // No path found
    }
    
    updateRoadTiers() {
        // Use configurable thresholds as floors (agent-improved traversability only)
        // Roads evolve up or down based on traversability:
        // - Below floor: road is removed
        // - Floor to trail: trail
        // - Trail to road: road
        // - Road to highway: highway
        let floorThreshold = this.roadCleanupFloor || 8; // Increased from 5 to 8 (more aggressive cleanup)
        let trailThreshold = this.trailThreshold || 15; // Increased from 8 to 15 (matches creation threshold)
        let roadThreshold = this.roadThreshold || 20;
        let highwayThreshold = this.highwayThreshold || 50;
        
        // Ensure thresholds are in ascending order
        if (floorThreshold >= trailThreshold) {
            trailThreshold = floorThreshold + 1;
        }
        if (trailThreshold >= roadThreshold) {
            roadThreshold = trailThreshold + 1;
        }
        if (roadThreshold >= highwayThreshold) {
            highwayThreshold = roadThreshold + 1;
        }
        
        // Update road tiers based on agent-improved traversability
        this.hexData.forEach((data, key) => {
            if (data.road && typeof data.road === 'object') {
                // Get agent-improved traversability (excludes base terrain)
                const agentTraversability = this.getAgentTraversability(key);
                
                // Water hexes require 2x the thresholds
                const terrain = this.terrainData.get(key);
                const isWater = terrain && (terrain.type === 'Ocean' || terrain.type === 'Deep Ocean');
                const waterMultiplier = isWater ? 2 : 1;
                
                const effectiveFloor = floorThreshold * waterMultiplier;
                const effectiveTrail = trailThreshold * waterMultiplier;
                const effectiveRoad = roadThreshold * waterMultiplier;
                const effectiveHighway = highwayThreshold * waterMultiplier;
                
                let newTier = null;
                
                // Check thresholds as floors - road evolves up or down
                // Check from highest to lowest to get the correct tier
                if (agentTraversability < effectiveFloor) {
                    // Below floor threshold - remove road entirely
                    delete data.road;
                    // Remove hex data entry if it's now empty
                    if (Object.keys(data).length === 0) {
                        this.hexData.delete(key);
                    }
                    // Update visuals
                    this.updateHexVisuals(key);
                    return; // Skip to next hex
                } else if (agentTraversability >= effectiveHighway) {
                    newTier = 'highway';
                } else if (agentTraversability >= effectiveRoad) {
                    newTier = 'road';
                } else if (agentTraversability >= effectiveTrail) {
                    newTier = 'trail';
                } else {
                    // Between floor and trail - keep as trail (lowest tier)
                    newTier = 'trail';
                }
                
                // Update tier if changed - always check and update
                if (newTier && newTier !== data.road.tier) {
                    data.road.tier = newTier;
                    const [col, row] = key.split(',').map(Number);
                    data.road.traversability = this.getTraversabilityValue(key, col, row);
                    // Force visual update for road tier change
                    this.updateRoadVisuals();
                }
            }
        });
    }
    
    createCurvingPathsBetweenTowns() {
        // Guard: only run if hexgrid exists and has been generated
        if (!this.hexgrid || !this.hexgrid.querySelector('.hex')) {
            return;
        }
        
        // Clear previous curving paths (marked with tier 'curving-path')
        this.hexData.forEach((data, key) => {
            if (data.road && typeof data.road === 'object' && data.road.tier === 'curving-path') {
                delete data.road;
                // Remove hex data entry if it's now empty
                if (Object.keys(data).length === 0) {
                    this.hexData.delete(key);
                }
            }
        });
        
        // Find all towns (not ruins)
        const towns = [];
        this.hexData.forEach((data, key) => {
            if (data.town && data.town.size !== 'ruin') {
                const [col, row] = key.split(',').map(Number);
                towns.push({ col, row, key, data });
            }
        });
        
        if (towns.length < 2) {
            return; // Need at least 2 towns to create paths
        }
        
        // Find high traversability hexes (top 20% by agent-improved traversability)
        const traversabilityScores = [];
        this.traversableValues.forEach((value, key) => {
            const agentTraversability = this.getAgentTraversability(key);
            if (agentTraversability > 0) {
                traversabilityScores.push({ key, score: agentTraversability });
            }
        });
        
        // Sort by score and take top 20%
        traversabilityScores.sort((a, b) => b.score - a.score);
        const topCount = Math.max(5, Math.floor(traversabilityScores.length * 0.2));
        const highTraversabilityHexes = traversabilityScores.slice(0, topCount).map(item => {
            const [col, row] = item.key.split(',').map(Number);
            return { col, row, key: item.key, score: item.score };
        });
        
        // Create paths between towns (connect all towns to each other)
        const currentTick = this.eventLogger.currentTick || 0;
        for (let i = 0; i < towns.length; i++) {
            for (let j = i + 1; j < towns.length; j++) {
                const town1 = towns[i];
                const town2 = towns[j];
                this.createCurvingPath(town1, town2, currentTick);
            }
        }
        
        // Connect each town to nearest high traversability hexes (up to 2 per town)
        towns.forEach(town => {
            const nearbyHighTraversability = highTraversabilityHexes
                .map(h => ({
                    ...h,
                    distance: Math.abs(h.col - town.col) + Math.abs(h.row - town.row)
                }))
                .sort((a, b) => a.distance - b.distance)
                .slice(0, 2); // Connect to 2 nearest high traversability hexes
            
            nearbyHighTraversability.forEach(h => {
                this.createCurvingPath(town, h, currentTick);
            });
        });
        
        // Update road visuals to show new paths (only if roads layer exists)
        try {
            if (this.hexgrid && this.hexgrid.querySelector('.hex')) {
                this.updateRoadVisuals();
            }
        } catch (error) {
            console.warn('Error updating road visuals in createCurvingPathsBetweenTowns:', error);
        }
    }
    
    createCurvingPath(from, to, currentTick) {
        // Use A* to find path, then smooth it into a curve
        const path = this.findPathWithCurving(from, to);
        
        if (!path || path.length < 2) {
            return;
        }
        
        // Mark all hexes in path as having a curving path road
        path.forEach(hex => {
            const hexKey = `${hex.col},${hex.row}`;
            if (!this.hexData.has(hexKey)) {
                this.hexData.set(hexKey, {});
            }
            const hexData = this.hexData.get(hexKey);
            
            // Only create curving path if there isn't already a regular road
            // Curving paths are a separate overlay system
            if (!hexData.road || hexData.road.tier !== 'curving-path') {
                hexData.road = {
                    tier: 'curving-path',
                    created: currentTick,
                    lastUsed: currentTick
                };
            }
        });
    }
    
    findPathWithCurving(from, to) {
        // Use A* pathfinding with preference for existing roads and smooth terrain
        const start = { col: from.col, row: from.row };
        const goal = { col: to.col, row: to.row };
        
        const openSet = [start];
        const cameFrom = new Map();
        const gScore = new Map();
        const fScore = new Map();
        const closedSet = new Set();
        
        const startKey = `${start.col},${start.row}`;
        const goalKey = `${goal.col},${goal.row}`;
        
        gScore.set(startKey, 0);
        fScore.set(startKey, this.heuristic(start, goal));
        
        while (openSet.length > 0) {
            // Find node with lowest fScore
            let current = openSet[0];
            let currentKey = `${current.col},${current.row}`;
            let lowestF = fScore.get(currentKey) || Infinity;
            
            for (const node of openSet) {
                const key = `${node.col},${node.row}`;
                const f = fScore.get(key) || Infinity;
                if (f < lowestF) {
                    current = node;
                    currentKey = key;
                    lowestF = f;
                }
            }
            
            if (currentKey === goalKey) {
                // Reconstruct path
                const path = [];
                let node = goal;
                while (node) {
                    path.unshift(node);
                    const nodeKey = `${node.col},${node.row}`;
                    node = cameFrom.get(nodeKey);
                }
                
                // Smooth the path to create a curving effect
                return this.smoothPath(path);
            }
            
            // Remove current from openSet and add to closedSet
            const currentIndex = openSet.findIndex(n => `${n.col},${n.row}` === currentKey);
            openSet.splice(currentIndex, 1);
            closedSet.add(currentKey);
            
            // Check neighbors
            const neighbors = this.getNeighbors(current.col, current.row);
            for (const neighbor of neighbors) {
                const neighborKey = `${neighbor.col},${neighbor.row}`;
                
                // Skip if out of bounds or already in closed set
                if (neighbor.col < 0 || neighbor.col >= this.width ||
                    neighbor.row < 0 || neighbor.row >= this.height ||
                    closedSet.has(neighborKey)) {
                    continue;
                }
                
                // Calculate terrain cost
                let terrainCost = 1.0;
                const terrain = this.terrainData.get(neighborKey);
                const terrainType = terrain?.type || '';
                
                // Prefer existing roads (curving paths should follow established routes)
                const neighborHexData = this.hexData.get(neighborKey);
                if (neighborHexData && neighborHexData.road) {
                    terrainCost *= 0.3; // Strong preference for existing roads
                }
                
                // Avoid water and mountains
                const waterTypes = ['Deep Ocean', 'Ocean'];
                if (waterTypes.includes(terrainType)) {
                    terrainCost += 5.0;
                }
                if (terrainType === 'Mountains') {
                    terrainCost += 3.0;
                }
                
                // Prefer high traversability hexes
                const agentTraversability = this.getAgentTraversability(neighborKey);
                if (agentTraversability > 10) {
                    terrainCost *= 0.7; // Prefer high traversability areas
                }
                
                // Calculate tentative gScore
                const tentativeG = (gScore.get(currentKey) || 0) + terrainCost;
                
                if (!gScore.has(neighborKey) || tentativeG < gScore.get(neighborKey)) {
                    cameFrom.set(neighborKey, current);
                    gScore.set(neighborKey, tentativeG);
                    fScore.set(neighborKey, tentativeG + this.heuristic(neighbor, goal));
                    
                    if (!openSet.find(n => `${n.col},${n.row}` === neighborKey)) {
                        openSet.push(neighbor);
                    }
                }
            }
        }
        
        return null; // No path found
    }
    
    decayRoads(tick) {
        // Road removal based on traversability floor is now handled in updateRoadTiers()
        // This function can be used for additional time-based decay logic if needed in the future
        // For now, we rely on the floor threshold system in updateRoadTiers()
    }
    
    updateTraversableVisuals() {
        // If traversability overlay is active, use that instead
        if (this.showTraversabilityOverlay) {
            this.updateTraversabilityVisualization();
            return;
        }
        
        // If overlay is disabled, remove all traversable classes and restore terrain colors
        this.hexgrid.querySelectorAll('.has-traversable').forEach(hex => {
            hex.classList.remove('has-traversable');
        });
        
        // If value overlay is also off, ensure terrain colors are visible
        if (!this.showValueOverlay) {
            const hexes = this.hexgrid.querySelectorAll('.hex');
            hexes.forEach(hex => {
                const col = parseInt(hex.dataset.col);
                const row = parseInt(hex.dataset.row);
                const key = `${col},${row}`;
                
                // Restore terrain color if it exists
                if (this.terrainData.has(key)) {
                    const terrain = this.terrainData.get(key);
                    hex.style.setProperty('background', terrain.color, 'important');
                } else {
                    hex.style.setProperty('background', '#2a2a2a', 'important');
                }
            });
        }
    }
    
    updateTraversabilityVisualization() {
        const hexes = this.hexgrid.querySelectorAll('.hex');
        
        if (!this.showTraversabilityOverlay) {
            // Remove all traversable classes first to clear any overlay visuals
            this.hexgrid.querySelectorAll('.has-traversable').forEach(hex => {
                hex.classList.remove('has-traversable');
            });
            
            // Restore terrain colors (and forest/swamp colors via CSS)
            hexes.forEach(hex => {
                const col = parseInt(hex.dataset.col);
                const row = parseInt(hex.dataset.row);
                const key = `${col},${row}`;
                
                // Explicitly restore terrain color if it exists
                // Don't remove background first - just set it directly to ensure it's visible
                if (this.terrainData.has(key)) {
                    const terrain = this.terrainData.get(key);
                    hex.style.setProperty('background', terrain.color, 'important');
                } else {
                    hex.style.setProperty('background', '#2a2a2a', 'important');
                }
            });
            return;
        }
        
        // Helper function to get traversability value (base + agent improvements + road bonuses)
        const getTraversabilityValue = (key, col, row) => {
            // Get base traversability
            const baseValue = this.baseTraversabilityValues.get(key) || 3;
            
            // Get agent-improved value (includes base)
            let traversability = this.traversableValues.get(key) || baseValue;
            
            // Apply road bonus if road exists
            const hexData = this.hexData.get(key);
            if (hexData && hexData.road && typeof hexData.road === 'object') {
                const roadTier = hexData.road.tier || 'trail';
                switch (roadTier) {
                    case 'trail':
                        traversability += 10;
                        break;
                    case 'road':
                        traversability += 25;
                        break;
                    case 'highway':
                        traversability += 50;
                        break;
                }
            }
            
            return traversability;
        };
        
        // Find min/max traversable values across all hexes
        let minValue = Infinity;
        let maxValue = -Infinity;
        
        hexes.forEach(hex => {
            const col = parseInt(hex.dataset.col);
            const row = parseInt(hex.dataset.row);
            const key = `${col},${row}`;
            const traversableValue = getTraversabilityValue(key, col, row);
            
            if (traversableValue < minValue) minValue = traversableValue;
            if (traversableValue > maxValue) maxValue = traversableValue;
        });
        
        // If all values are the same, use a default range
        if (minValue === maxValue) {
            minValue = 0;
            maxValue = Math.max(1, minValue + 1);
        }
        
        // Use logarithmic scaling for better visual distribution
        const logMin = Math.log1p(Math.max(0, minValue));
        const logMax = Math.log1p(maxValue);
        const logRange = logMax - logMin;
        
        // Apply monochromatic black-to-white gradient to each hex based on traversability
        hexes.forEach(hex => {
            const col = parseInt(hex.dataset.col);
            const row = parseInt(hex.dataset.row);
            const key = `${col},${row}`;
            const traversableValue = getTraversabilityValue(key, col, row);
            
            // Use logarithmic scaling: logValue = (log1p(value) - logMin) / logRange
            const logValue = logRange > 0 ? (Math.log1p(Math.max(0, traversableValue)) - logMin) / logRange : 0;
            const normalized = Math.max(0, Math.min(1, logValue));
            
            // Map normalized value to a grayscale RGB value (0-255)
            const gray = Math.floor(normalized * 255);
            
            // Use setProperty with important flag to override terrain/forest/swamp colors
            hex.style.setProperty('background', `rgb(${gray}, ${gray}, ${gray})`, 'important');
        });
    }
    
    updateSimulationProgress() {
        const progressBar = document.getElementById('simProgressBar');
        const progressText = document.getElementById('simProgress');
        
        if (progressBar && progressText) {
            // Show current tick
            const tick = this.simulationManager.tick || 0;
            progressText.textContent = tick.toString();
            
            // Progress bar shows iteration progress if max iterations is set
            if (this.simulationMaxIterations > 0) {
                const percent = Math.min(100, (this.simulationIteration / this.simulationMaxIterations) * 100);
                progressBar.style.width = `${percent}%`;
                progressBar.textContent = `${Math.round(percent)}%`;
            } else {
                // If no max iterations (0 = unlimited), just show a pulse animation
                progressBar.style.width = '100%';
                progressBar.textContent = 'Running...';
            }
        }
    }
    
    refreshTownVisuals() {
        // Ensure all towns remain visible during simulation and update tickers
        this.hexData.forEach((data, key) => {
            if (data.town) {
                const town = typeof data.town === 'object' ? data.town : { size: 'settlement', population: 10 };
                const size = town.size || 'settlement';
                const isRuin = size === 'ruin';
                
                // For ruins, just update visuals to ensure tickers are removed - then skip
                if (isRuin) {
                    this.updateHexVisuals(key); // This will remove all town classes and tickers
                    return; // Don't process further for ruins
                }
                
                // Active settlements only - update visuals
                this.updateHexVisuals(key);
                
                // Explicitly ensure settlement icons are visible and updated (only for active settlements)
                const hex = this.hexgrid.querySelector(`[data-coordinate="${this.getCoordinateFromKey(key)}"]`);
                if (hex) {
                    // Ensure has-town class is added (only for active settlements)
                    hex.classList.add('has-town');
                    
                    // Ensure icon is updated with current size
                    this.updateTownSizeVisual(hex, size);
                    
                    // Ensure settlement icons are visible if enabled
                    if (this.showSettlementIcons) {
                        hex.classList.remove('hide-settlement-icons');
                    } else {
                        hex.classList.add('hide-settlement-icons');
                    }
                    
                    // Update wealth and population tickers (economy system is source of truth)
                    const economyData = this.economySystem?.towns.get(key);
                    const wealth = economyData?.wealth ?? data.wealth ?? 0;
                    
                    // Ensure hexData wealth stays synchronized
                    if (economyData && data.wealth !== economyData.wealth) {
                        data.wealth = economyData.wealth;
                    }
                    
                    // Get population from population system (source of truth)
                    const popData = this.populationSystem?.towns.get(key);
                    const pop = popData?.population ?? town.population ?? 10;
                    
                    this.updateTownWealthTicker(hex, wealth);
                    this.updateTownPopulationTicker(hex, pop);
                }
            }
        });
    }
}

// Initialization is now handled by js/main.js
