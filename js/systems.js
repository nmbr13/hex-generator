// ============================================================================
// SIMULATION SYSTEMS
// ============================================================================

import { TraderAgent, SettlerAgent, ExplorerAgent, GathererAgent, MerchantAgent, TaxCollectorAgent, MonsterAgent } from './agents.js';

// ============================================================================
// EVENT LOGGER
// ============================================================================

export class EventLogger {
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
// ECONOMY SYSTEM
// ============================================================================

export class EconomySystem {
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
            wealthFromResources += gathered.fish * resourceValue * 0.5;
        }
        if (gathered.gold) {
            const resourceValue = this.hexgrid.resourceConfig.gold.value || 100;
            wealthFromResources += gathered.gold * resourceValue * 1.0;
        }
        if (gathered.timber) {
            const resourceValue = this.hexgrid.resourceConfig.timber.value || 15;
            wealthFromResources += gathered.timber * resourceValue * 0.3;
        }
        if (gathered.coal) {
            const resourceValue = this.hexgrid.resourceConfig.coal.value || 25;
            wealthFromResources += gathered.coal * resourceValue * 0.4;
        }
        
        // Increase wealth over time based on trade routes
        const tradeRoutes = townData.tradeRoutes || [];
        let wealthIncrease = 0;
        if (tradeRoutes.length > 0) {
            // Wealth increases by 2 per trade route per update
            wealthIncrease = tradeRoutes.length * 2;
        }
        
        // Add wealth from resources
        wealthIncrease += Math.floor(wealthFromResources);
        
        if (wealthIncrease > 0) {
            townData.wealth = (townData.wealth || 0) + wealthIncrease;
            
            // Also update hexData wealth (only for settlements)
            const hexData = this.hexgrid.hexData.get(townKey);
            if (hexData && hexData.town) {
                hexData.wealth = (hexData.wealth || 0) + wealthIncrease;
            }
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
        this.towns.set(townKey, {
            resources: townData.resources || {},
            wealth: townData.wealth || 100,
            population: townData.population || 10,
            size: townData.size || 'settlement',
            tradeRoutes: townData.tradeRoutes || [] // Track incoming trade routes
        });
    }
}

// ============================================================================
// POPULATION SYSTEM
// ============================================================================

export class PopulationSystem {
    constructor(hexgrid) {
        this.hexgrid = hexgrid;
        this.towns = new Map(); // town key -> { population, growthRate, maxPopulation }
    }
    
    update(tick) {
        this.towns.forEach((townData, townKey) => {
            this.updateTownPopulation(townKey, townData, tick);
            this.updateTownEvolution(townKey, townData, tick);
        });
    }
    
    updateTownPopulation(townKey, townData, tick) {
        if (!townData.population) {
            townData.population = 10;
        }
        
        // Calculate growth rate based on terrain and resources
        const growthRate = this.calculateGrowthRate(townKey, townData);
        townData.growthRate = growthRate;
        
        // Grow population periodically
        if (tick % 20 === 0) {
            const oldPopulation = townData.population;
            const maxPopulation = this.getMaxPopulation(townKey);
            
            // Base growth
            let populationGrowth = Math.floor(townData.population * growthRate);
            
            // Add growth from gathered resources
            const economySystem = this.hexgrid.economySystem;
            if (economySystem && economySystem.gatheredResources) {
                const gathered = economySystem.gatheredResources.get(townKey) || {};
                
                // Convert resources to population growth
                if (gathered.fish) {
                    populationGrowth += Math.floor(gathered.fish * 0.1); // Fish provides food, small pop growth
                }
                if (gathered.timber) {
                    populationGrowth += Math.floor(gathered.timber * 0.2); // Timber for building, good pop growth
                }
                if (gathered.coal) {
                    populationGrowth += Math.floor(gathered.coal * 0.15); // Coal for industry, moderate pop growth
                }
                if (gathered.gold) {
                    populationGrowth += Math.floor(gathered.gold * 0.05); // Gold attracts people, small pop growth
                }
                
                // Clear gathered resources after both wealth and population have used them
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
        let rate = 0.01; // Base growth rate
        
        // Terrain bonus
        const terrain = this.hexgrid.terrainData.get(townKey);
        if (terrain) {
            if (terrain.type === 'Plains') rate += 0.02;
            if (terrain.type === 'Coast') rate += 0.015;
        }
        
        // Economy bonus (if economy system exists)
        const economy = this.hexgrid.economySystem;
        if (economy) {
            const townEconomy = economy.towns.get(townKey);
            if (townEconomy && townEconomy.wealth > 200) {
                rate += 0.01;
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
                
                this.hexgrid.logEvent('migration', {
                    from: fromTownKey,
                    to: destination.key,
                    fromCoordinates: fromTownKey.split(',').map(Number),
                    toCoordinates: { col: destination.col, row: destination.row },
                    population: population,
                    agentId: settler.id,
                    tick: this.hexgrid.eventLogger.currentTick
                });
            }
        }
    }
    
    registerTown(townKey, townData) {
        this.towns.set(townKey, {
            population: townData.population || 10,
            growthRate: 0.01,
            maxPopulation: this.getMaxPopulation(townKey),
            size: townData.size || 'settlement'
        });
    }
    
    updateTownEvolution(townKey, townData, tick) {
        // Check for town evolution every 50 ticks
        if (tick % 50 !== 0) return;
        
        const hexData = this.hexgrid.hexData.get(townKey);
        if (!hexData || !hexData.town) return;
        
        const currentSize = hexData.town.size || 'settlement';
        const population = townData.population || 10;
        const economyData = this.hexgrid.economySystem.towns.get(townKey);
        // Only settlements have wealth
        const wealth = (economyData?.wealth || hexData.wealth) || 0;
        const tradeRoutes = hexData.town.tradeRoutes || economyData?.tradeRoutes || [];
        const tradeRouteCount = tradeRoutes.length;
        
        // Determine new size based on thresholds
        let newSize = currentSize;
        
        // Evolution thresholds
        const sizeThresholds = {
            settlement: { pop: 10, wealth: 50, routes: 0 },
            hamlet: { pop: 50, wealth: 200, routes: 1 },
            town: { pop: 200, wealth: 500, routes: 2 },
            city: { pop: 500, wealth: 1000, routes: 3 },
            keep: { pop: 1000, wealth: 2000, routes: 5 }
        };
        
        // Check if town can evolve
        if (currentSize === 'settlement' && 
            population >= sizeThresholds.hamlet.pop &&
            wealth >= sizeThresholds.hamlet.wealth &&
            tradeRouteCount >= sizeThresholds.hamlet.routes) {
            newSize = 'hamlet';
        } else if (currentSize === 'hamlet' &&
            population >= sizeThresholds.town.pop &&
            wealth >= sizeThresholds.town.wealth &&
            tradeRouteCount >= sizeThresholds.town.routes) {
            newSize = 'town';
        } else if (currentSize === 'town' &&
            population >= sizeThresholds.city.pop &&
            wealth >= sizeThresholds.city.wealth &&
            tradeRouteCount >= sizeThresholds.city.routes) {
            newSize = 'city';
        } else if (currentSize === 'city' &&
            population >= sizeThresholds.keep.pop &&
            wealth >= sizeThresholds.keep.wealth &&
            tradeRouteCount >= sizeThresholds.keep.routes) {
            newSize = 'keep';
        }
        
        // Update size if changed
        if (newSize !== currentSize) {
            hexData.town.size = newSize;
            this.hexgrid.logEvent('town_evolved', {
                location: townKey,
                oldSize: currentSize,
                newSize: newSize,
                population: population,
                wealth: wealth,
                tradeRoutes: tradeRouteCount,
                tick: tick
            });
            
            // When settlement evolves to town, spawn traders to establish trade routes
            if (newSize === 'town' && currentSize !== 'town') {
                this.hexgrid.simulationManager.spawnAgentsForSettlement(townKey, hexData.town);
            }
            
            // Update visual
            this.hexgrid.updateHexVisuals(townKey);
            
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
// SIMULATION MANAGER
// ============================================================================

export class SimulationManager {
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
        
        // Update all systems
        this.systems.forEach(system => {
            if (system.update) {
                system.update(this.tick);
            }
        });
        
        // Spawn monsters from lairs (2% chance per lair per update)
        this.spawnMonsters();
        
        // Update all agents
        const activeAgents = [];
        this.agents.forEach(agent => {
            if (agent.reached && agent.type === 'trader' && Math.random() < 0.1) {
                // Remove some agents periodically
                return;
            }
            
            agent.update(this.hexgrid);
            
            // Move agent if it has a goal
            if (agent.goal && !agent.reached) {
                const pathDeviation = agent.pathDeviation || 0.3;
                const next = this.hexgrid.findNextStep(agent.current, agent.goal, pathDeviation);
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
    }
    
    updateAgentVisuals() {
        // Remove old agent markers
        this.hexgrid.hexgrid.querySelectorAll('.agent-marker').forEach(marker => marker.remove());
        
        // Add agent markers during simulation
        if (this.hexgrid.simulationRunning) {
            this.agents.forEach(agent => {
                const coordinate = this.hexgrid.getCoordinateFromKey(`${agent.current.col},${agent.current.row}`);
                const hex = this.hexgrid.hexgrid.querySelector(
                    `[data-coordinate="${coordinate}"]`
                );
                if (hex) {
                    const marker = document.createElement('div');
                    marker.className = `agent-marker agent-${agent.type}`;
                    marker.dataset.agentId = agent.id;
                    marker.title = `${agent.type} (${agent.id})`;
                    hex.appendChild(marker);
                }
            });
        }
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
        const [col, row] = townKey.split(',').map(Number);
        const townPos = { col, row, key: townKey };
        const size = town.size || 'settlement';
        let spawned = 0;
        
        // Generate random parameters
        const pathDeviation = this.hexgrid.agentParams.pathDeviation.min + 
            Math.random() * (this.hexgrid.agentParams.pathDeviation.max - this.hexgrid.agentParams.pathDeviation.min);
        const settlementLikelihood = this.hexgrid.agentParams.settlementLikelihood.min + 
            Math.random() * (this.hexgrid.agentParams.settlementLikelihood.max - this.hexgrid.agentParams.settlementLikelihood.min);
        
        // Spawn agents based on settlement size
        if (size === 'settlement') {
            // Settlements: 1-2 gatherers, 0-1 explorers
            const gathererCount = 1 + Math.floor(Math.random() * 2); // 1-2
            const explorerCount = Math.random() < 0.5 ? 1 : 0; // 0-1
            
            for (let i = 0; i < gathererCount; i++) {
                const agentId = `gatherer_${this.tick}_${townKey}_${i}_${Math.random()}`;
                const agent = new GathererAgent(agentId, townPos, {
                    pathDeviation: 0.1 + Math.random() * 0.1, // 0.1-0.2
                    maxCarryCapacity: 2 + Math.floor(Math.random() * 2) // 2-3
                });
                this.addAgent(agent);
                spawned++;
            }
            
            for (let i = 0; i < explorerCount; i++) {
                const agentId = `explorer_${this.tick}_${townKey}_${i}_${Math.random()}`;
                const agent = new ExplorerAgent(agentId, townPos, {
                    explorationRadius: 5,
                    pathDeviation: 0.5 + Math.random() * 0.2 // 0.5-0.7
                });
                this.addAgent(agent);
                spawned++;
            }
        } else if (size === 'hamlet' || size === 'town') {
            // Towns: 1-2 gatherers, 1 trader, 0-1 explorers
            const gathererCount = 1 + Math.floor(Math.random() * 2); // 1-2
            const explorerCount = Math.random() < 0.5 ? 1 : 0; // 0-1
            
            for (let i = 0; i < gathererCount; i++) {
                const agentId = `gatherer_${this.tick}_${townKey}_${i}_${Math.random()}`;
                const agent = new GathererAgent(agentId, townPos, {
                    pathDeviation: 0.1 + Math.random() * 0.1,
                    maxCarryCapacity: 2 + Math.floor(Math.random() * 2)
                });
                this.addAgent(agent);
                spawned++;
            }
            
            // Spawn trader
            const traderId = `trader_${this.tick}_${townKey}_${Math.random()}`;
            const trader = new TraderAgent(traderId, townPos, {
                gold: 100 + Math.random() * 200,
                cargo: {},
                pathDeviation: pathDeviation
            });
            this.addAgent(trader);
            spawned++;
            
            for (let i = 0; i < explorerCount; i++) {
                const agentId = `explorer_${this.tick}_${townKey}_${i}_${Math.random()}`;
                const agent = new ExplorerAgent(agentId, townPos, {
                    explorationRadius: 5,
                    pathDeviation: 0.5 + Math.random() * 0.2
                });
                this.addAgent(agent);
                spawned++;
            }
        } else if (size === 'city') {
            // Cities: 2-3 gatherers, 1-2 traders, 1 merchant, 0-1 explorers
            const gathererCount = 2 + Math.floor(Math.random() * 2); // 2-3
            const traderCount = 1 + Math.floor(Math.random() * 2); // 1-2
            const explorerCount = Math.random() < 0.5 ? 1 : 0; // 0-1
            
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
                    pathDeviation: pathDeviation
                });
                this.addAgent(trader);
                spawned++;
            }
            
            // Spawn merchant
            const merchantId = `merchant_${this.tick}_${townKey}_${Math.random()}`;
            const merchant = new MerchantAgent(merchantId, townPos, {
                wealth: 500 + Math.random() * 500,
                pathDeviation: pathDeviation
            });
            this.addAgent(merchant);
            spawned++;
            
            for (let i = 0; i < explorerCount; i++) {
                const agentId = `explorer_${this.tick}_${townKey}_${i}_${Math.random()}`;
                const agent = new ExplorerAgent(agentId, townPos, {
                    explorationRadius: 5,
                    pathDeviation: 0.5 + Math.random() * 0.2
                });
                this.addAgent(agent);
                spawned++;
            }
        } else if (size === 'keep') {
            // Keeps: 2-3 gatherers, 2 traders, 1 merchant, 1 tax collector, 0-1 explorers
            const gathererCount = 2 + Math.floor(Math.random() * 2); // 2-3
            const explorerCount = Math.random() < 0.5 ? 1 : 0; // 0-1
            
            for (let i = 0; i < gathererCount; i++) {
                const agentId = `gatherer_${this.tick}_${townKey}_${i}_${Math.random()}`;
                const agent = new GathererAgent(agentId, townPos, {
                    pathDeviation: 0.1 + Math.random() * 0.1,
                    maxCarryCapacity: 3 + Math.floor(Math.random() * 2) // 3-4
                });
                this.addAgent(agent);
                spawned++;
            }
            
            // Spawn 2 traders
            for (let i = 0; i < 2; i++) {
                const traderId = `trader_${this.tick}_${townKey}_${i}_${Math.random()}`;
                const trader = new TraderAgent(traderId, townPos, {
                    gold: 100 + Math.random() * 200,
                    cargo: {},
                    pathDeviation: pathDeviation
                });
                this.addAgent(trader);
                spawned++;
            }
            
            // Spawn merchant
            const merchantId = `merchant_${this.tick}_${townKey}_${Math.random()}`;
            const merchant = new MerchantAgent(merchantId, townPos, {
                wealth: 500 + Math.random() * 500,
                pathDeviation: pathDeviation
            });
            this.addAgent(merchant);
            spawned++;
            
            // Spawn tax collector if population system exists
            if (this.hexgrid.populationSystem) {
                this.hexgrid.populationSystem.spawnTaxCollector(townKey);
            }
            
            for (let i = 0; i < explorerCount; i++) {
                const agentId = `explorer_${this.tick}_${townKey}_${i}_${Math.random()}`;
                const agent = new ExplorerAgent(agentId, townPos, {
                    explorationRadius: 5,
                    pathDeviation: 0.5 + Math.random() * 0.2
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
        // Check all lairs for monster spawning (2% chance per lair)
        this.hexgrid.hexData.forEach((data, key) => {
            if (data.lair && Math.random() < 0.02) {
                const [col, row] = key.split(',').map(Number);
                const lairPos = { col, row, key };
                
                // Find nearest town that isn't a ruin
                const towns = [];
                this.hexgrid.hexData.forEach((townData, townKey) => {
                    if (townData.town && townData.town.size !== 'ruin') {
                        const [tCol, tRow] = townKey.split(',').map(Number);
                        const distance = Math.abs(tCol - col) + Math.abs(tRow - row);
                        towns.push({ col: tCol, row: tRow, key: townKey, distance });
                    }
                });
                
                if (towns.length > 0) {
                    // Find nearest town
                    towns.sort((a, b) => a.distance - b.distance);
                    const target = towns[0];
                    
                    const monster = new MonsterAgent(
                        `monster_${Date.now()}_${Math.random()}`,
                        lairPos,
                        { 
                            homeLair: lairPos,
                            damage: 10 + Math.floor(Math.random() * 10), // 10-20 damage
                            wealthDamage: 20 + Math.floor(Math.random() * 20), // 20-40 wealth damage
                            hexgrid: this.hexgrid
                        }
                    );
                    
                    monster.setGoal(target, this.hexgrid);
                    this.addAgent(monster);
                    
                    this.hexgrid.logEvent('monster_spawned', {
                        lair: key,
                        destination: target.key,
                        tick: this.tick
                    });
                }
            }
        });
    }
    
    clear() {
        this.agents = [];
        this.tick = 0;
    }
}
