// ============================================================================
// AGENT CLASSES
// ============================================================================

// ============================================================================
// BASE AGENT CLASS
// ============================================================================

export class Agent {
    constructor(id, type, startPos, config = {}) {
        this.id = id;
        this.type = type;
        this.current = { col: startPos.col, row: startPos.row };
        this.goal = null;
        this.reached = false;
        this.pathDeviation = config.pathDeviation || 0.3;
    }
    
    setGoal(destination, hexgrid) {
        this.goal = { col: destination.col, row: destination.row };
        this.reached = false;
    }
    
    moveTo(position, hexgrid) {
        this.current = { col: position.col, row: position.row };
        
        // Update traversable value
        const key = `${position.col},${position.row}`;
        const currentValue = hexgrid.traversableValues.get(key) || 0;
        hexgrid.traversableValues.set(key, currentValue + 1);
        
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
// TRADER AGENT
// ============================================================================

export class TraderAgent extends Agent {
    constructor(id, startPos, config) {
        super(id, 'trader', startPos, config);
        this.cargo = config.cargo || {};
        this.gold = config.gold || 100;
        this.homeTown = startPos;
        this.pathDeviation = config.pathDeviation || 0.3;
    }
    
    update(hexgrid) {
        super.update(hexgrid);
        
        // Create roads as trader moves (only if home settlement is town or larger)
        if (this.goal && !this.reached) {
            const homeKey = `${this.homeTown.col},${this.homeTown.row}`;
            const homeData = hexgrid.hexData.get(homeKey);
            const homeSize = homeData?.town?.size || 'settlement';
            
            // Only create roads if home settlement is town or larger
            if (homeSize === 'town' || homeSize === 'city' || homeSize === 'keep') {
                const currentKey = `${this.current.col},${this.current.row}`;
                if (!hexgrid.hexData.has(currentKey)) {
                    hexgrid.hexData.set(currentKey, {});
                }
                const currentHexData = hexgrid.hexData.get(currentKey);
                currentHexData.road = true;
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
            
            // Return home or find new destination
            if (Math.random() < 0.3) {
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
            // Weight selection by town size (larger towns more desirable)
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

// ============================================================================
// SETTLER AGENT
// ============================================================================

export class SettlerAgent extends Agent {
    constructor(id, startPos, config) {
        super(id, 'settler', startPos, config);
        this.population = config.population || 10;
        this.settled = false;
        this.settlementLikelihood = config.settlementLikelihood || 0.1;
        this.pathDeviation = config.pathDeviation || 0.3;
    }
    
    update(hexgrid) {
        super.update(hexgrid);
        
        // Check current location for settlement opportunity (even if not at goal)
        const currentKey = `${this.current.col},${this.current.row}`;
        const hexData = hexgrid.hexData.get(currentKey);
        
        // Check if suitable for settlement based on likelihood and value
        if (!hexData || !hexData.town) {
            const terrain = hexgrid.terrainData.get(currentKey);
            if (terrain && this.isSuitableTerrain(terrain.type)) {
                // Use hex value (not wealth) to determine settlement attractiveness
                const hexValue = hexgrid.calculateHexValue(this.current.col, this.current.row);
                // Higher value increases settlement likelihood
                const valueBonus = Math.min(0.3, hexValue / 200);
                const settlementChance = this.settlementLikelihood + valueBonus;
                
                if (Math.random() < settlementChance) {
                    // Create new town
                    if (!hexData) {
                        hexgrid.hexData.set(currentKey, {});
                    }
                    const newHexData = hexgrid.hexData.get(currentKey);
                    newHexData.town = {
                        name: `Settlement ${this.id}`,
                        population: this.population,
                        size: 'settlement',
                        founded: hexgrid.eventLogger.currentTick,
                        tradeRoutes: []
                    };
                    // Initialize settlement wealth (settlements start with wealth, terrain hexes don't have wealth)
                    const initialWealth = hexgrid.calculateInitialWealth(terrain.name, terrain.value || 0);
                    newHexData.wealth = initialWealth;
                    
                    // Register with economy system
                    if (hexgrid.economySystem) {
                        hexgrid.economySystem.registerTown(currentKey, newHexData.town);
                    }
                    if (hexgrid.populationSystem) {
                        hexgrid.populationSystem.registerTown(currentKey, newHexData.town);
                    }
                    
                    hexgrid.logEvent('settlement_founded', {
                        agentId: this.id,
                        location: currentKey,
                        population: this.population,
                        wealth: initialWealth
                    });
                    
                    this.settled = true;
                    hexgrid.updateHexVisuals(currentKey);
                }
            }
        }
    }
    
    isSuitableTerrain(terrainType) {
        const suitable = ['Plains', 'Hills', 'Coast'];
        return suitable.includes(terrainType);
    }
}

// ============================================================================
// EXPLORER AGENT
// ============================================================================

export class ExplorerAgent extends Agent {
    constructor(id, startPos, config) {
        super(id, 'explorer', startPos, config);
        this.discovered = new Set();
        this.explorationRadius = config.explorationRadius || 5;
        this.pathDeviation = config.pathDeviation || 0.5; // Explorers naturally have higher deviation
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
                
                // Chance to discover a resource (5% chance per hex)
                if (!hexData || !hexData.resource) {
                    if (Math.random() < 0.05) {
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
            if (!hexData) {
                hexgrid.hexData.set(key, { resource, resourceValue });
            } else {
                hexData.resource = resource;
                hexData.resourceValue = resourceValue;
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

// ============================================================================
// GATHERER AGENT
// ============================================================================

export class GathererAgent extends Agent {
    constructor(id, startPos, config) {
        super(id, 'gatherer', startPos, config);
        this.homeSettlement = startPos;
        this.gatheredResources = {}; // {resourceType: count}
        this.maxCarryCapacity = config.maxCarryCapacity || 3;
        this.currentLoad = 0;
        this.pathDeviation = config.pathDeviation || 0.15; // More direct paths
        this.state = 'seeking'; // 'seeking', 'gathering', 'returning'
        this.targetResource = null; // {col, row, key, resource}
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
        if (this.reached) {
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
        // Increment gathered resource count
        if (!this.gatheredResources[resourceType]) {
            this.gatheredResources[resourceType] = 0;
        }
        this.gatheredResources[resourceType]++;
        this.currentLoad++;
        
        hexgrid.logEvent('resource_gathered', {
            agentId: this.id,
            agentType: this.type,
            location: resourceKey,
            resource: resourceType,
            currentLoad: this.currentLoad,
            tick: hexgrid.eventLogger.currentTick
        });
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

// ============================================================================
// MERCHANT AGENT
// ============================================================================

export class MerchantAgent extends Agent {
    constructor(id, startPos, config) {
        super(id, 'merchant', startPos, config);
        this.tradeRoutes = [];
        this.wealth = config.wealth || 500;
        this.pathDeviation = config.pathDeviation || 0.3;
    }
    
    update(hexgrid) {
        super.update(hexgrid);
        
        if (this.reached && this.goal) {
            const goalKey = `${this.goal.col},${this.goal.row}`;
            const currentKey = `${this.current.col},${this.current.row}`;
            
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
            if (data.town) {
                const [col, row] = key.split(',').map(Number);
                const wealth = data.wealth || 0;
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

// ============================================================================
// TAX COLLECTOR AGENT
// ============================================================================

export class TaxCollectorAgent extends Agent {
    constructor(id, startPos, config) {
        super(id, 'taxcollector', startPos, config);
        this.homeKeep = config.homeKeep;
        this.pathDeviation = 0.2; // Tax collectors follow more direct paths
        this.visitedTowns = new Set();
        this.taxRate = 0.1; // 10% tax rate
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

// ============================================================================
// MONSTER AGENT
// ============================================================================

export class MonsterAgent extends Agent {
    constructor(id, startPos, config) {
        super(id, 'monster', startPos, config);
        this.homeLair = config.homeLair;
        this.pathDeviation = 0.1; // Monsters are more direct
        this.damage = config.damage || 10; // Population damage
        this.wealthDamage = config.wealthDamage || 20; // Wealth damage
    }
    
    update(hexgrid) {
        super.update(hexgrid);
        
        if (this.reached && this.goal) {
            const goalKey = `${this.goal.col},${this.goal.row}`;
            const goalData = hexgrid.hexData.get(goalKey);
            
            // Attack town if it exists and isn't already a ruin
            if (goalData && goalData.town && goalData.town.size !== 'ruin') {
                this.attackTown(hexgrid, goalKey, goalData);
            }
            
            // After attacking, find next target or return to lair
            this.findNextTarget(hexgrid);
        }
    }
    
    attackTown(hexgrid, townKey, townData) {
        // Reduce population
        const populationSystem = hexgrid.populationSystem;
        const townPopData = populationSystem.towns.get(townKey);
        
        if (townPopData) {
            const oldPopulation = townPopData.population || 10;
            townPopData.population = Math.max(0, townPopData.population - this.damage);
            
            // Reduce wealth
            const economySystem = hexgrid.economySystem;
            const townEconData = economySystem.towns.get(townKey);
            
            if (townEconData) {
                const oldWealth = townEconData.wealth || 0;
                townEconData.wealth = Math.max(0, townEconData.wealth - this.wealthDamage);
                
                // Also update hexData wealth
                townData.wealth = Math.max(0, (townData.wealth || 0) - this.wealthDamage);
                
                hexgrid.logEvent('monster_attack', {
                    agentId: this.id,
                    agentType: this.type,
                    location: townKey,
                    populationDamage: this.damage,
                    wealthDamage: this.wealthDamage,
                    oldPopulation: oldPopulation,
                    newPopulation: townPopData.population,
                    oldWealth: oldWealth,
                    newWealth: townEconData.wealth,
                    tick: hexgrid.eventLogger.currentTick
                });
            }
            
            // Check if town becomes a ruin (population reaches 0)
            if (townPopData.population <= 0) {
                this.convertToRuin(hexgrid, townKey, townData);
            } else {
                // Update visuals
                hexgrid.updateHexVisuals(townKey);
            }
        }
    }
    
    convertToRuin(hexgrid, townKey, townData) {
        // Mark town as ruin
        townData.town.size = 'ruin';
        townData.town.population = 0;
        
        // Clear wealth
        const economySystem = hexgrid.economySystem;
        const townEconData = economySystem.towns.get(townKey);
        if (townEconData) {
            townEconData.wealth = 0;
        }
        townData.wealth = 0;
        
        // Clear population
        const populationSystem = hexgrid.populationSystem;
        const townPopData = populationSystem.towns.get(townKey);
        if (townPopData) {
            townPopData.population = 0;
        }
        
        hexgrid.logEvent('town_ruined', {
            agentId: this.id,
            agentType: this.type,
            location: townKey,
            tick: hexgrid.eventLogger.currentTick
        });
        
        // Update visual
        hexgrid.updateHexVisuals(townKey);
    }
    
    findNextTarget(hexgrid) {
        // Find nearest town that isn't a ruin
        const towns = [];
        hexgrid.hexData.forEach((data, key) => {
            if (data.town && data.town.size !== 'ruin') {
                const [col, row] = key.split(',').map(Number);
                const distance = Math.abs(col - this.current.col) + Math.abs(row - this.current.row);
                towns.push({ col, row, key, distance });
            }
        });
        
        if (towns.length > 0) {
            // Find nearest town
            towns.sort((a, b) => a.distance - b.distance);
            const target = towns[0];
            this.setGoal(target, hexgrid);
        } else {
            // No towns left, return to lair
            if (this.homeLair) {
                this.setGoal(this.homeLair, hexgrid);
            }
        }
    }
}
