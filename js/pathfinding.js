// ============================================================================
// PATHFINDING UTILITIES
// ============================================================================

import { getNeighbors, heuristic } from './utils.js';

export function findNextStep(hexgrid, current, goal, pathDeviation = 0.3) {
    // Use A* with terrain awareness and preference for already traversed paths
    // pathDeviation: 0 = strict optimal path, 1 = very random
    const neighbors = getNeighbors(current.col, current.row);
    const candidates = [];
    
    for (const neighbor of neighbors) {
        const neighborKey = `${neighbor.col},${neighbor.row}`;
        
        // Skip if out of bounds
        if (neighbor.col < 0 || neighbor.col >= hexgrid.width || 
            neighbor.row < 0 || neighbor.row >= hexgrid.height) {
            continue;
        }
        
        // Get terrain info
        let terrainCost = 1.0;
        if (hexgrid.terrainData.has(neighborKey)) {
            const terrain = hexgrid.terrainData.get(neighborKey);
            const waterTypes = ['Deep Ocean', 'Ocean', 'Coast'];
            const mountainTypes = ['Mountains'];
            
            // Allow water movement but with higher cost (fishing routes)
            if (waterTypes.includes(terrain.type)) {
                if (terrain.type === 'Coast') {
                    terrainCost += 2.0; // Coast is easier to access (shallow water)
                } else if (terrain.type === 'Ocean') {
                    terrainCost += 4.0; // Ocean requires boats
                } else if (terrain.type === 'Deep Ocean') {
                    terrainCost += 6.0; // Deep Ocean is most difficult
                }
            }
            
            if (mountainTypes.includes(terrain.type)) {
                terrainCost += 5.0; // Penalty for mountains
            }
        }
        
        // Check if this hex is adjacent to a lair (reduces traversability)
        const adjacentLairs = getAdjacentLairs(hexgrid, neighbor.col, neighbor.row);
        if (adjacentLairs > 0) {
            terrainCost += 3.0 * adjacentLairs; // Penalty for each adjacent lair
        }
        
        // Heavily prefer already traversed paths (road formation)
        const traversableValue = hexgrid.traversableValues.get(neighborKey) || 0;
        const traversableBonus = traversableValue * 2.0; // Strong bonus for traversed paths
        terrainCost = Math.max(0.1, terrainCost - traversableBonus);
        
        // Calculate score (distance to goal + terrain cost)
        const distance = heuristic(neighbor, goal);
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

export function getAdjacentLairs(hexgrid, col, row) {
    // Count how many lairs are adjacent to this hex
    const neighbors = getNeighbors(col, row);
    let lairCount = 0;
    
    neighbors.forEach(neighbor => {
        const neighborKey = `${neighbor.col},${neighbor.row}`;
        if (neighbor.col >= 0 && neighbor.col < hexgrid.width &&
            neighbor.row >= 0 && neighbor.row < hexgrid.height) {
            const hexData = hexgrid.hexData.get(neighborKey);
            if (hexData && hexData.lair) {
                lairCount++;
            }
        }
    });
    
    return lairCount;
}

export function createRoadBetweenTowns(hexgrid, town1, town2) {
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
    fScore.set(startKey, heuristic(start, goal));
    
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
            
            // Mark all hexes in path as having roads and increase wealth
            // Validate path stays within bounds
            for (let i = 0; i < path.length; i++) {
                const hex = path[i];
                // Ensure path stays within bounds
                if (hex.col < 0 || hex.col >= hexgrid.width || 
                    hex.row < 0 || hex.row >= hexgrid.height) {
                    console.warn(`Road path out of bounds at ${hex.col},${hex.row}, skipping`);
                    continue;
                }
                const hexKey = `${hex.col},${hex.row}`;
                if (!hexgrid.hexData.has(hexKey)) {
                    hexgrid.hexData.set(hexKey, {});
                }
                // Mark hex as having a road
                hexgrid.hexData.get(hexKey).road = true;
            }
            
            // Increase wealth of both towns when road is formed
            hexgrid.increaseWealthForPath(town1.key, town2.key);
            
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
        if (hexgrid.terrainData.has(currentTerrainKey)) {
            const terrain = hexgrid.terrainData.get(currentTerrainKey);
            currentTerrainValue = terrain.value;
            currentTerrainType = terrain.type;
        }
        
        // Check neighbors
        const neighbors = getNeighbors(current.col, current.row);
        for (const neighbor of neighbors) {
            const neighborKey = `${neighbor.col},${neighbor.row}`;
            
            // Skip if out of bounds or already in closed set
            if (neighbor.col < 0 || neighbor.col >= hexgrid.width || 
                neighbor.row < 0 || neighbor.row >= hexgrid.height ||
                closedSet.has(neighborKey)) {
                continue;
            }
            
            // Get neighbor terrain info
            let neighborTerrainValue = 0;
            let neighborTerrainType = '';
            if (hexgrid.terrainData.has(neighborKey)) {
                const terrain = hexgrid.terrainData.get(neighborKey);
                neighborTerrainValue = terrain.value;
                neighborTerrainType = terrain.type;
            }
            
            // Check if this hex is adjacent to a lair (reduces traversability by 50%)
            const adjacentLairs = getAdjacentLairs(hexgrid, neighbor.col, neighbor.row);
            const hasAdjacentLair = adjacentLairs > 0;
            
            // Calculate terrain cost
            let terrainCost = 1.0; // Base cost
            
            // Note: Adjacent lair effect is applied to traversability value, not as a direct penalty
            
            // Allow water movement but with higher cost (fishing routes)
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
            
            // Calculate tentative gScore with terrain cost
            const tentativeG = (gScore.get(currentKey) || 0) + terrainCost;
            
            if (!gScore.has(neighborKey) || tentativeG < gScore.get(neighborKey)) {
                cameFrom.set(neighborKey, current);
                gScore.set(neighborKey, tentativeG);
                fScore.set(neighborKey, tentativeG + heuristic(neighbor, goal));
                
                if (!openSet.find(n => `${n.col},${n.row}` === neighborKey)) {
                    openSet.push(neighbor);
                }
            }
        }
    }
}
