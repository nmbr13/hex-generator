// ============================================================================
// SIMULATION SYSTEM - Bare Bones
// ============================================================================

class EventLogger {
    constructor() {
        this.history = [];
        this.currentYear = 0;
    }
    
    logEvent(type, data = {}) {
        const event = {
            year: this.currentYear,
            timestamp: new Date().toISOString(),
            type: type,
            ...data
        };
        this.history.push(event);
    }
    
    clearHistory() {
        this.history = [];
        this.currentYear = 0;
    }
    
    advanceYear() {
        this.currentYear++;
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
        this.tradeRoutePaths = []; // Year-end trade routes: { fromKey, toKey, path: [{col,row},...], tier }
        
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
                year: this.eventLogger?.currentYear ?? 0,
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
        this.simulationAnimationFrame = null;
        this.seaRoutes = new Set(); // Track created sea routes to avoid duplicates
        
        // Year-based simulation
        this.eventLogger = new EventLogger();
        this.enabledAgentTypes = []; // Legacy UI; no agents in year-pass sim
        
        // Factions (Slice 1): id -> { id, name, settlementKeys: string[] }
        this.factions = new Map();
        this.nextFactionId = 1;
        // World history feed for DM (Slice 2): { year, text }[]
        this.worldHistoryFeed = [];
        
        // Legacy agent settings (Settings tab UI still references these; no agents in year-pass sim)
        this.agentSettings = {
            trader: { pathDeviation: 0.1, returnHomeChance: 0.15, traversabilityIncrement: 3 },
            settler: { pathDeviation: 0.15, maxMoves: 20, minDistanceFromSettlements: 2, searchRadius: 8 },
            gatherer: { pathDeviation: 0.15, maxCarryCapacity: 3, traversabilityIncrement: 0.1 },
            explorer: { pathDeviation: 0.5, explorationRadius: 5, resourceDiscoveryChance: 0.05 },
            merchant: { pathDeviation: 0.1, initialWealth: 500 },
            monster: { pathDeviation: 0.1, maxMoves: 20 },
            taxcollector: { pathDeviation: 0.2, taxRate: 0.1 }
        };
        this.agentSpawnRates = { trader: 1, gatherer: 1, explorer: 1, merchant: 1, hero: 1 };
        this.agentParams = { pathDeviation: { min: 0, max: 1 }, settlementLikelihood: { min: 0, max: 1 } };
        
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
            factions: Array.from(this.factions.entries()).map(([id, f]) => ({ id, name: f.name, settlementKeys: f.settlementKeys })),
            nextFactionId: this.nextFactionId,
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
                currentYear: this.eventLogger.currentYear
            },
            history: {
                events: this.eventLogger.history,
                currentYear: this.eventLogger.currentYear
            },
            worldHistoryFeed: this.worldHistoryFeed,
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
            
            // Import factions (Slice 1)
            if (data.factions && Array.isArray(data.factions)) {
                this.factions.clear();
                data.factions.forEach(({ id, name, settlementKeys }) => {
                    this.factions.set(id, { id, name, settlementKeys: settlementKeys || [] });
                });
            }
            if (data.nextFactionId !== undefined) {
                this.nextFactionId = Math.max(this.nextFactionId, data.nextFactionId);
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
                if (data.history.currentYear !== undefined) {
                    this.eventLogger.currentYear = data.history.currentYear;
                }
                if (data.history.currentTick !== undefined) {
                    this.eventLogger.currentYear = data.history.currentTick;
                }
            }
            
            // Import simulation time
            if (data.simulation && data.simulation.currentYear !== undefined) {
                this.eventLogger.currentYear = data.simulation.currentYear;
            }
            
            if (data.worldHistoryFeed && Array.isArray(data.worldHistoryFeed)) {
                this.worldHistoryFeed = data.worldHistoryFeed;
            }
            
            // Regenerate grid with imported settings
            this.generateGrid();
            
            // Apply terrain if it exists
            if (this.terrainData.size > 0) {
                this.applyTerrainToGrid();
            }
            
            // Update view
            this.updateTransform();
            // Recompute roads from settlements/resources (tradeRoutePaths not persisted)
            this.recalculateRoads();
            this.updateRoadVisuals();
            this.updateSettlementsTableFromHexData();
            this.updateWorldHistoryFeedUI();
            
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
        
        // Re-center once layout is ready (container may be 0x0 on first run)
        requestAnimationFrame(() => {
            const rect = this.container?.getBoundingClientRect();
            if (rect && rect.width > 0 && rect.height > 0) {
                this.centerGrid();
            }
        });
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
        // If container just got dimensions and we're still at origin, center so hexes are visible
        const rect = this.container?.getBoundingClientRect();
        if (rect && rect.width > 0 && rect.height > 0 && this.panX === 0 && this.panY === 0) {
            this.centerGrid();
        }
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
            // Place a new settlement (same as place town - no moving agent)
            if (!this.hexData.has(key)) {
                this.hexData.set(key, {});
            }
            const name = `Settlement ${key}`;
            const faction = this.createFaction(`The ${name} Dominion`, key);
            this.hexData.get(key).town = {
                size: 'settlement',
                population: 10,
                wealth: 50,
                name,
                factionId: faction.id,
                tradeRoutes: []
            };
            this.logHexEvent(key, 'settlement_founded', {
                population: 10,
                wealth: 50,
                year: this.eventLogger.currentYear
            });
            this.logEvent('settler_placed', {
                location: key,
                year: this.eventLogger.currentYear
            });
            this.refreshTownVisuals();
            this.updateSettlementsTableFromHexData();
            
            // Exit placement mode
            this.placementMode = null;
            const placeSettlerBtn = document.getElementById('placeSettler');
            if (placeSettlerBtn) placeSettlerBtn.classList.remove('active');
            const cancelPlacementBtn = document.getElementById('cancelPlacement');
            if (cancelPlacementBtn) cancelPlacementBtn.style.display = 'none';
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
                // Initialize town with default values and new faction (Slice 1)
                const defaultName = `Settlement ${key}`;
                if (!this.hexData.get(key).town) {
                    const faction = this.createFaction(`The ${defaultName} Dominion`, key);
                    this.hexData.get(key).town = {
                        size: 'settlement',
                        population: 10,
                        wealth: 50,
                        name: defaultName,
                        factionId: faction.id,
                        tradeRoutes: []
                    };
                } else if (typeof this.hexData.get(key).town === 'boolean') {
                    const faction = this.createFaction(`The ${defaultName} Dominion`, key);
                    this.hexData.get(key).town = {
                        size: 'settlement',
                        population: 10,
                        wealth: 50,
                        name: defaultName,
                        factionId: faction.id,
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
                this.hexData.get(key).lair = { danger: 1, status: 'active' };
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
            const narrativeContainer = document.getElementById('hexNarrativeContainer');
            if (narrativeContainer) narrativeContainer.style.display = 'none';
            return;
        }
        
        const [col, row] = key.split(',').map(Number);
        const colStr = (col + 1).toString().padStart(2, '0');
        const rowStr = (row + 1).toString().padStart(2, '0');
        const coordinate = colStr + rowStr;
        coordinateSpan.textContent = `Hex ${coordinate} (Col ${colStr}, Row ${rowStr})`;
        
        // Narrative history (Slice 1)
        const narrative = this.getHexNarrative(key);
        const narrativeEl = document.getElementById('hexNarrative');
        const narrativeContainer = document.getElementById('hexNarrativeContainer');
        if (narrativeEl) narrativeEl.textContent = narrative || 'No recorded history.';
        if (narrativeContainer) narrativeContainer.style.display = 'block';
        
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
        
        // Get population/wealth from hexData.town (but not for ruins)
        let population = null;
        if (data.town && !isRuin && typeof data.town === 'object') {
            population = data.town.population ?? 10;
        }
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
                    hex.style.removeProperty('--faction-color');
                    delete hex.dataset.factionId;
                    return; // Early return - don't process further for ruins
                }
                
                // Active settlements only - get population and wealth from hexData.town
                const pop = town.population ?? 10;
                const wealth = town.wealth ?? hexData.wealth ?? 50;
                const factionName = town.factionId ? this.getFactionName(town.factionId) : '';
                
                // Active settlements - add has-town class and show icons
                hex.classList.add('has-town');
                hex.title = `${town.name || 'Town'} (${size})${factionName ? `\n${factionName}` : ''}\nPopulation: ${pop}\nWealth: ${wealth}`;
                if (town.factionId != null) {
                    hex.style.setProperty('--faction-color', this.getFactionColor(town.factionId));
                    hex.dataset.factionId = String(town.factionId);
                } else {
                    hex.style.removeProperty('--faction-color');
                    delete hex.dataset.factionId;
                }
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
                hex.style.removeProperty('--faction-color');
                delete hex.dataset.factionId;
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
    
    getFactionColor(factionId) {
        if (factionId == null) return 'transparent';
        const palette = [
            '#4a9ac9', '#c94a4a', '#4ac94a', '#c9c94a', '#c94ac9',
            '#4ac9c9', '#c97a4a', '#7a4ac9', '#4ac97a', '#9a6a3a'
        ];
        const id = typeof factionId === 'number' ? factionId : (parseInt(String(factionId), 10) || 0);
        return palette[Math.abs(id) % palette.length] || palette[0];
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
                    this.decayRoads(this.eventLogger.currentYear);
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
        
        const advance100Btn = document.getElementById('advance100Years');
        if (advance100Btn) {
            advance100Btn.addEventListener('click', () => {
                try {
                    this.advanceYears(100);
                } catch (error) {
                    console.error('Error advancing years:', error);
                    alert('Error advancing years: ' + error.message);
                }
            });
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
        
        this.updateSimulationProgress();
        this.updateSettlementsTableFromHexData();
        this.updateWorldHistoryFeedUI();
        
        // Setup agent type controls (legacy; no agents in year-pass sim)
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
        summary += `Current Year: ${this.eventLogger.currentYear}\n`;
        summary += `Simulation Time: ${this.eventLogger.currentYear} years\n\n`;
        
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
            currentYear: this.eventLogger.currentYear,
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
    
    getHexesWithinDistance(originKey, maxSteps) {
        const [col, row] = originKey.split(',').map(Number);
        const seen = new Set([originKey]);
        const out = [];
        let frontier = [{ col, row }];
        for (let step = 0; step < maxSteps && frontier.length > 0; step++) {
            const next = [];
            for (const cell of frontier) {
                this.getNeighbors(cell.col, cell.row).forEach(n => {
                    if (n.col < 0 || n.col >= this.width || n.row < 0 || n.row >= this.height) return;
                    const key = `${n.col},${n.row}`;
                    if (seen.has(key)) return;
                    seen.add(key);
                    next.push(n);
                    out.push(key);
                });
            }
            frontier = next;
        }
        return out;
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
                const currentTick = this.eventLogger.currentYear || 0;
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
        const existingRoads = this.hexgrid.querySelector('.roads-layer');
        if (existingRoads) existingRoads.remove();
        
        const hasTradeRoutes = (this.tradeRoutePaths && this.tradeRoutePaths.length > 0);
        if (!hasTradeRoutes) return;
        
        const hexgridRect = this.hexgrid.getBoundingClientRect();
        const gridWidth = hexgridRect.width || this.hexgrid.offsetWidth || 0;
        const gridHeight = hexgridRect.height || this.hexgrid.offsetHeight || 0;
        if (gridWidth === 0 || gridHeight === 0) return;
        
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.classList.add('roads-layer');
        svg.style.position = 'absolute';
        svg.style.top = '0';
        svg.style.left = '0';
        svg.style.width = `${gridWidth}px`;
        svg.style.height = `${gridHeight}px`;
        svg.style.pointerEvents = 'none';
        svg.style.zIndex = '200';
        svg.setAttribute('viewBox', `0 0 ${gridWidth} ${gridHeight}`);
        svg.setAttribute('preserveAspectRatio', 'none');
        
        const hexPositions = new Map();
        this.hexgrid.querySelectorAll('.hex').forEach(hex => {
            const col = parseInt(hex.dataset.col);
            const row = parseInt(hex.dataset.row);
            if (isNaN(col) || isNaN(row)) return;
            const key = `${col},${row}`;
            const left = parseFloat(hex.style.left) || 0;
            const top = parseFloat(hex.style.top) || 0;
            const width = parseFloat(hex.style.width) || this.hexSize;
            const height = parseFloat(hex.style.height) || (this.hexSize / this.aspectRatio);
            hexPositions.set(key, { x: left + width / 2, y: top + height / 2, col, row });
        });
        
        // Major roads only: one smooth curve per trade route, stroke width by combined wealth
        this.tradeRoutePaths.forEach(route => {
            const points = (route.path || [])
                .map(p => hexPositions.get(`${p.col},${p.row}`))
                .filter(Boolean);
            if (points.length < 2) return;
            const combinedWealth = route.combinedWealth != null ? route.combinedWealth : 0;
            // Stroke width scales with wealth: min 1, max 5 (e.g. 0->1, 2000->2, 10000->5)
            const strokeWidth = Math.min(5, Math.max(1, 1 + combinedWealth / 2500));
            const pathEl = document.createElementNS('http://www.w3.org/2000/svg', 'path');
            pathEl.setAttribute('d', this.buildSmoothPathD(points));
            pathEl.setAttribute('fill', 'none');
            pathEl.setAttribute('stroke', '#404040');
            pathEl.setAttribute('stroke-width', String(strokeWidth));
            pathEl.setAttribute('stroke-linecap', 'round');
            pathEl.setAttribute('stroke-linejoin', 'round');
            pathEl.setAttribute('stroke-dasharray', strokeWidth >= 3 ? '12,2' : strokeWidth >= 2 ? '8,4' : '6,4');
            svg.appendChild(pathEl);
        });
        
        this.hexgrid.appendChild(svg);
    }
    
    buildSmoothPathD(points) {
        // Build SVG path "d" through points using cubic Bezier (Catmull-Rom style)
        if (points.length < 2) return '';
        if (points.length === 2) {
            return `M ${points[0].x} ${points[0].y} L ${points[1].x} ${points[1].y}`;
        }
        const tension = 0.25; // Catmull-Rom tension (0.5 = standard)
        let d = `M ${points[0].x} ${points[0].y}`;
        for (let i = 0; i < points.length - 1; i++) {
            const p0 = points[Math.max(0, i - 1)];
            const p1 = points[i];
            const p2 = points[i + 1];
            const p3 = points[Math.min(points.length - 1, i + 2)];
            const cp1x = p1.x + (p2.x - p0.x) * tension / 2;
            const cp1y = p1.y + (p2.y - p0.y) * tension / 2;
            const cp2x = p2.x - (p3.x - p1.x) * tension / 2;
            const cp2y = p2.y - (p3.y - p1.y) * tension / 2;
            d += ` C ${cp1x} ${cp1y} ${cp2x} ${cp2y} ${p2.x} ${p2.y}`;
        }
        return d;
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
        this.roads.clear();
        this.tradeRoutePaths = [];
        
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
                
                // Ensure town wealth is on hexData.town if present
                if (neighborData && neighborData.town && neighborData.town.size !== 'ruin') {
                    neighborData.town.wealth = (neighborData.town.wealth || 0) + wealthBonus;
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
                
                // Slice 1: backfill faction for any settlement without one
                if (data.town.size !== 'ruin' && !data.town.factionId) {
                    const name = data.town.name || `Settlement ${key}`;
                    const faction = this.createFaction(`The ${name} Dominion`, key);
                    data.town.factionId = faction.id;
                }
            }
        });
        
        // Advance one year (year-pass simulation)
        this.advanceOneYear();
        this.updateSimulationProgress();
    }
    
    advanceYears(n) {
        if (n < 1) return;
        const advance100Btn = document.getElementById('advance100Years');
        if (advance100Btn) {
            advance100Btn.disabled = true;
            advance100Btn.textContent = 'Advancing…';
        }
        let done = 0;
        const delayMs = 45;
        const runOne = () => {
            if (done === 0) {
                this.startSimulation();
            } else {
                this.advanceOneYear();
            }
            done++;
            if (done < n) {
                setTimeout(runOne, delayMs);
            } else {
                if (advance100Btn) {
                    advance100Btn.disabled = false;
                    advance100Btn.textContent = 'Advance 100 Years';
                }
            }
        };
        runOne();
    }
    
    advanceOneYear() {
        this.eventLogger.advanceYear();
        this.passCheckSize();
        this.passAdjustBorders();
        this.passGatherAdjacent();
        this.passAdjustWealthAndPopulation();
        this.passEstablishTrade();
        this.passExploreAdjacent();
        this.passFoundSettlementFromTown();
        this.passSendSettlers();
        this.passWageWar();
        this.passDefendFromMonsters();
        this.passCataclysm();
        this.recalculateRoads();
        this.updateRoadVisuals();
        this.updateSimulationProgress();
        this.updateSettlementsTableFromHexData();
        this.updateWorldHistoryFeedUI();
        this.refreshTownVisuals();
    }
    
    updateWorldHistoryFeedUI() {
        const el = document.getElementById('worldHistoryFeed');
        if (!el) return;
        const feed = this.worldHistoryFeed || [];
        if (feed.length === 0) {
            el.innerHTML = '<span class="text-muted">Recent events will appear here.</span>';
            return;
        }
        const yearStr = (y) => this.formatYearNCE ? this.formatYearNCE(y) : `${y} N CE`;
        el.innerHTML = feed.slice(-50).reverse().map(e => `<div>${yearStr(e.year)}: ${e.text}</div>`).join('');
    }
    
    passCheckSize() {
        this.hexData.forEach((data, key) => {
            if (!data.town || data.town.size === 'ruin') return;
            const pop = data.town.population ?? 10;
            let size = 'settlement';
            if (pop >= 5000) size = 'keep';
            else if (pop >= 1000) size = 'city';
            else if (pop >= 100) size = 'town';
            if (size !== (data.town.size || 'settlement')) {
                const oldSize = data.town.size || 'settlement';
                data.town.size = size;
                this.logHexEvent(key, 'settlement_evolved', { year: this.eventLogger.currentYear, from: oldSize, to: size, population: pop });
            }
        });
    }
    
    passAdjustBorders() {
        // Optional: update influence/ownership; stub for now
    }
    
    passGatherAdjacent() {
        this.hexData.forEach((data, key) => {
            if (!data.town || data.town.size === 'ruin') return;
            const [col, row] = key.split(',').map(Number);
            const neighbors = this.getNeighbors(col, row);
            let gathered = { fish: 0, gold: 0, timber: 0, coal: 0 };
            neighbors.forEach(n => {
                const nk = `${n.col},${n.row}`;
                if (n.col < 0 || n.col >= this.width || n.row < 0 || n.row >= this.height) return;
                const nd = this.hexData.get(nk);
                const res = nd?.resource;
                const amt = nd?.resourceValue ?? 0;
                if (res && amt > 0 && gathered[res] !== undefined) {
                    const take = Math.min(amt, 5);
                    gathered[res] += take;
                    if (!nd.resourceValue) nd.resourceValue = 0;
                    nd.resourceValue = Math.max(0, (nd.resourceValue || 0) - take);
                    this.logHexEvent(nk, 'resource_gathered', { year: this.eventLogger.currentYear, resource: res, amount: take, by: key });
                }
            });
            const value = (this.resourceConfig?.fish?.value ?? 10) * gathered.fish * 0.3 +
                (this.resourceConfig?.gold?.value ?? 100) * gathered.gold * 0.2 +
                (this.resourceConfig?.timber?.value ?? 15) * gathered.timber * 0.2 +
                (this.resourceConfig?.coal?.value ?? 25) * gathered.coal * 0.25;
            if (value > 0) {
                data.town.wealth = (data.town.wealth ?? 0) + Math.round(value);
            }
        });
    }
    
    passAdjustWealthAndPopulation() {
        this.hexData.forEach((data, key) => {
            if (!data.town || data.town.size === 'ruin') return;
            const w = data.town.wealth ?? 50;
            const p = data.town.population ?? 10;
            const growth = Math.max(-2, Math.min(5, Math.floor(p * 0.02 + (w > 100 ? 1 : 0))));
            data.town.population = Math.max(0, p + growth);
            if (data.town.population === 0) {
                data.town.size = 'ruin';
                const year = this.eventLogger.currentYear;
                data.ruin = { wealth: w, formerName: data.town.name, yearFell: year };
                this.logHexEvent(key, 'settlement_ruined', { year, wealth: w });
            }
        });
    }
    
    passEstablishTrade() {
        const towns = [];
        this.hexData.forEach((data, key) => {
            if (data.town && data.town.size !== 'ruin' && (data.town.size === 'town' || data.town.size === 'city' || data.town.size === 'keep')) {
                towns.push({ key, data });
            }
        });
        for (let i = 0; i < towns.length; i++) {
            for (let j = i + 1; j < towns.length; j++) {
                const a = towns[i], b = towns[j];
                const [c1, r1] = a.key.split(',').map(Number);
                const [c2, r2] = b.key.split(',').map(Number);
                const dist = Math.abs(c1 - c2) + Math.abs(r1 - r2);
                if (dist <= 8 && Math.random() < 0.3) {
                    const routes = a.data.town.tradeRoutes || [];
                    if (!routes.includes(b.key)) { a.data.town.tradeRoutes = routes; a.data.town.tradeRoutes.push(b.key); }
                    const routes2 = b.data.town.tradeRoutes || [];
                    if (!routes2.includes(a.key)) { b.data.town.tradeRoutes = routes2; b.data.town.tradeRoutes.push(a.key); }
                    const gain = 5;
                    a.data.town.wealth = (a.data.town.wealth ?? 0) + gain;
                    b.data.town.wealth = (b.data.town.wealth ?? 0) + gain;
                    this.logHexEvent(a.key, 'trade_established', { year: this.eventLogger.currentYear, with: b.key });
                }
            }
        }
    }
    
    passExploreAdjacent() {
        this.hexData.forEach((data, key) => {
            if (!data.town || data.town.size === 'ruin') return;
            const [col, row] = key.split(',').map(Number);
            this.getNeighbors(col, row).forEach(n => {
                const nk = `${n.col},${n.row}`;
                if (n.col < 0 || n.col >= this.width || n.row < 0 || n.row >= this.height) return;
                let nd = this.hexData.get(nk);
                if (!nd) this.hexData.set(nk, nd = {});
                nd.explored = (nd.explored ?? 0) + 1;
                if (this.terrainData.has(nk) && Math.random() < 0.05) {
                    const terrain = this.terrainData.get(nk);
                    if (terrain.type === 'Ocean' || terrain.type === 'Coast') { nd.resource = 'fish'; nd.resourceValue = (nd.resourceValue ?? 0) + 20; }
                    else if (terrain.type === 'Mountains') { nd.resource = 'gold'; nd.resourceValue = (nd.resourceValue ?? 0) + 10; }
                    this.logHexEvent(nk, 'resource_discovered', { year: this.eventLogger.currentYear, by: key });
                }
            });
        });
    }
    
    scoreSettlementHex(hexKey, originKey, minDistanceFromSettlements = 2) {
        const terrain = this.terrainData.get(hexKey);
        if (!terrain || ['Ocean', 'Deep Ocean'].includes(terrain.type)) return -1;
        if (this.hexData.get(hexKey)?.town) return -1;
        if (hexKey === originKey) return -1;
        const [xc, yr] = hexKey.split(',').map(Number);
        const [xo, yo] = originKey.split(',').map(Number);
        const distFromOrigin = Math.abs(xc - xo) + Math.abs(yr - yo);
        let score = 0;
        if (terrain.type === 'Plains') score += 30;
        else if (terrain.type === 'Coast') score += 25;
        else if (terrain.type === 'Hills') score += 20;
        else if (terrain.type === 'Mountains') score += 5;
        else score += 10;
        if (distFromOrigin >= 2 && distFromOrigin <= 12) score += 15;
        else if (distFromOrigin > 12) score += 5;
        const hexData = this.hexData.get(hexKey);
        if (hexData?.resource) score += 10;
        let minDistToTown = 999;
        this.hexData.forEach((d, k) => {
            if (!d.town || d.town.size === 'ruin') return;
            const [xt, yt] = k.split(',').map(Number);
            const d2 = Math.abs(xc - xt) + Math.abs(yr - yt);
            if (d2 < minDistToTown) minDistToTown = d2;
        });
        if (minDistToTown < minDistanceFromSettlements) return -1;
        if (minDistToTown >= minDistanceFromSettlements) score += 20;
        const [col, row] = hexKey.split(',').map(Number);
        let adjacentLairs = 0;
        this.getNeighbors(col, row).forEach(n => {
            const nk = `${n.col},${n.row}`;
            if (this.hexData.get(nk)?.lair) adjacentLairs++;
        });
        score -= adjacentLairs * 15;
        return score;
    }
    
    settlerWander(originKey, maxSteps = 18) {
        const [col, row] = originKey.split(',').map(Number);
        let bestKey = null;
        let bestScore = -1;
        let currentKey = originKey;
        const visited = new Set([originKey]);
        const steps = 5 + Math.floor(Math.random() * (maxSteps - 5));
        for (let s = 0; s < steps; s++) {
            const [c, r] = currentKey.split(',').map(Number);
            const scoreHere = this.scoreSettlementHex(currentKey, originKey);
            if (scoreHere > bestScore) {
                bestScore = scoreHere;
                bestKey = currentKey;
            }
            const neighbors = this.getNeighbors(c, r);
            const moveCandidates = neighbors.filter(n => {
                const nk = `${n.col},${n.row}`;
                if (n.col < 0 || n.col >= this.width || n.row < 0 || n.row >= this.height) return false;
                const terrain = this.terrainData.get(nk);
                if (!terrain || ['Ocean', 'Deep Ocean'].includes(terrain.type)) return false;
                if (this.hexData.get(nk)?.town) return false;
                return true;
            });
            if (moveCandidates.length === 0) break;
            const scored = moveCandidates.map(n => {
                const nk = `${n.col},${n.row}`;
                return { key: nk, score: this.scoreSettlementHex(nk, originKey) };
            }).filter(x => x.score >= 0);
            if (scored.length === 0) break;
            scored.sort((a, b) => b.score - a.score);
            const top = scored.slice(0, 3);
            const pick = top[Math.floor(Math.random() * top.length)];
            if (pick.score > bestScore) {
                bestScore = pick.score;
                bestKey = pick.key;
            }
            currentKey = pick.key;
            visited.add(currentKey);
        }
        return bestKey;
    }
    
    passFoundSettlementFromTown() {
        this.hexData.forEach((data, key) => {
            if (!data.town || data.town.size === 'ruin') return;
            const pop = data.town.population ?? 0;
            const wealth = data.town.wealth ?? 0;
            if (pop < 200 || wealth < 300) return;
            const candidates = this.getHexesWithinDistance(key, 3).filter(hexKey => {
                const terrain = this.terrainData.get(hexKey);
                if (!terrain || ['Ocean', 'Deep Ocean'].includes(terrain.type)) return false;
                if (this.hexData.get(hexKey)?.town) return false;
                return true;
            });
            if (candidates.length === 0) return;
            let bestKey = candidates[0];
            let bestValue = this.calculateHexValue(...bestKey.split(',').map(Number));
            for (let i = 1; i < candidates.length; i++) {
                const k = candidates[i];
                const v = this.calculateHexValue(...k.split(',').map(Number));
                if (v > bestValue) {
                    bestValue = v;
                    bestKey = k;
                }
            }
            const nk = bestKey;
            if (!this.hexData.has(nk)) this.hexData.set(nk, {});
            data.town.population = Math.max(0, pop - 100);
            data.town.wealth = Math.max(0, wealth - 300);
            const newName = this.generateSettlementName(nk);
            const parentFactionId = data.town.factionId;
            let fid;
            if (parentFactionId) {
                const faction = this.getFaction(parentFactionId);
                if (faction) {
                    fid = faction.id;
                    faction.settlementKeys = faction.settlementKeys || [];
                    if (!faction.settlementKeys.includes(nk)) faction.settlementKeys.push(nk);
                } else {
                    const newF = this.createFaction(`The ${newName} Dominion`, nk);
                    fid = newF.id;
                }
            } else {
                const newF = this.createFaction(`The ${newName} Dominion`, nk);
                fid = newF.id;
            }
            this.hexData.get(nk).town = { size: 'settlement', population: 10, wealth: 50, name: newName, factionId: fid, tradeRoutes: [] };
            this.logHexEvent(nk, 'settlement_founded', { year: this.eventLogger.currentYear, from: key, population: 10, wealth: 50, reason: 'founded_by_town' });
        });
    }
    
    passSendSettlers() {
        this.hexData.forEach((data, key) => {
            if (!data.town || data.town.size === 'ruin') return;
            const size = data.town.size || 'settlement';
            if ((size !== 'city' && size !== 'keep') || Math.random() > 0.15) return;
            const nk = this.settlerWander(key);
            if (!nk) return;
            if (!this.hexData.has(nk)) this.hexData.set(nk, {});
            const newName = this.generateSettlementName(nk);
            const parentFactionId = data.town.factionId;
            let fid;
            if (parentFactionId) {
                const faction = this.getFaction(parentFactionId);
                if (faction) {
                    fid = faction.id;
                    faction.settlementKeys = faction.settlementKeys || [];
                    if (!faction.settlementKeys.includes(nk)) faction.settlementKeys.push(nk);
                } else {
                    const newF = this.createFaction(`The ${newName} Dominion`, nk);
                    fid = newF.id;
                }
            } else {
                const newF = this.createFaction(`The ${newName} Dominion`, nk);
                fid = newF.id;
            }
            this.hexData.get(nk).town = { size: 'settlement', population: 10, wealth: 50, name: newName, factionId: fid, tradeRoutes: [] };
            this.logHexEvent(nk, 'settlement_founded', { year: this.eventLogger.currentYear, from: key, population: 10, wealth: 50 });
        });
    }
    
    generateSettlementName(hexKey) {
        // Slice 3: culture from terrain - word banks by terrain type
        const terrain = this.terrainData.get(hexKey);
        const type = terrain?.type || 'Plains';
        const [col, row] = hexKey.split(',').map(Number);
        const seed = Math.abs(col * 7 + row * 13);
        const banks = {
            Coast: { pre: ['Bay', 'Port', 'Cape', 'Haven', 'Shore'], suf: ['port', 'haven', 'bay', 'cove', 'shore'] },
            Plains: { pre: ['Green', 'Fair', 'Meadow', 'Golden', 'Sun'], suf: ['field', 'meadow', 'stead', 'ton', 'ville'] },
            Hills: { pre: ['High', 'Barrow', 'Ridge', 'Stone', 'Briar'], suf: ['dale', 'hill', 'ridge', 'bury', 'worth'] },
            Mountains: { pre: ['Stone', 'Iron', 'High', 'Frost', 'Crag'], suf: ['peak', 'crag', 'hold', 'gate', 'fort'] },
            Ocean: { pre: ['Deep', 'Salt', 'Wave', 'Tide'], suf: ['harbor', 'reef'] },
            'Deep Ocean': { pre: ['Abyss', 'Deep'], suf: [] }
        };
        const bank = banks[type] || banks.Plains;
        const pre = bank.pre[seed % bank.pre.length];
        const suf = bank.suf.length ? bank.suf[(seed >> 4) % bank.suf.length] : '';
        return suf ? `${pre}${suf.charAt(0).toUpperCase() + suf.slice(1)}` : pre;
    }
    
    passWageWar() {
        // Slice 1: adjacent settlements of different factions can conquer (one per year, 25% chance)
        const settlements = [];
        this.hexData.forEach((data, key) => {
            if (data.town && data.town.size !== 'ruin' && data.town.factionId) {
                const [col, row] = key.split(',').map(Number);
                settlements.push({ key, col, row, data });
            }
        });
        if (settlements.length < 2) return;
        const shuffled = settlements.slice().sort(() => Math.random() - 0.5);
        for (const a of shuffled) {
            const neighbors = this.getNeighbors(a.col, a.row);
            for (const n of neighbors) {
                const nk = `${n.col},${n.row}`;
                const bData = this.hexData.get(nk)?.town;
                if (!bData || bData.size === 'ruin' || bData.factionId === a.data.town.factionId) continue;
                if (Math.random() > 0.25) continue; // 25% chance to attempt conquest
                const attackerName = this.getFactionName(a.data.town.factionId);
                const defenderName = bData.name || nk;
                this.assignSettlementToFaction(nk, a.data.town.factionId);
                this.logHexEvent(nk, 'conquest', { year: this.eventLogger.currentYear, byFaction: a.data.town.factionId, byFactionName: attackerName });
                this.worldHistoryFeed.push({ year: this.eventLogger.currentYear, text: `${attackerName} conquered ${defenderName}.` });
                return; // one conquest per year
            }
        }
    }
    
    passDefendFromMonsters() {
        this.hexData.forEach((data, key) => {
            if (!data.lair) return;
            if (typeof data.lair === 'boolean') data.lair = { danger: 1, status: 'active' };
            if (data.lair.status === 'abandoned') return;
            const danger = data.lair.danger ?? 1;
            const [col, row] = key.split(',').map(Number);
            this.getNeighbors(col, row).forEach(n => {
                const nk = `${n.col},${n.row}`;
                const nd = this.hexData.get(nk);
                if (!nd?.town || nd.town.size === 'ruin') return;
                if (Math.random() < 0.1 * danger) {
                    const loss = Math.min(5, Math.floor((nd.town.population ?? 10) * 0.1));
                    nd.town.population = Math.max(0, (nd.town.population ?? 10) - loss);
                    nd.town.wealth = Math.max(0, (nd.town.wealth ?? 50) - 10);
                    this.logHexEvent(nk, 'monster_attack', { year: this.eventLogger.currentYear, fromLair: key, populationLoss: loss });
                }
            });
            data.lair.danger = (data.lair.danger ?? 1) + 1;
        });
    }
    
    passCataclysm() {
        // Slice 2: one disaster type (plague), weighted targeting, ~8% per year one event
        if (Math.random() > 0.08) return;
        const candidates = [];
        this.hexData.forEach((data, key) => {
            if (!data.town || data.town.size === 'ruin') return;
            const pop = data.town.population ?? 10;
            const wealth = data.town.wealth ?? 50;
            const [col, row] = key.split(',').map(Number);
            let danger = 0;
            this.getNeighbors(col, row).forEach(n => {
                const nk = `${n.col},${n.row}`;
                const nd = this.hexData.get(nk);
                if (nd?.lair && (nd.lair.danger ?? 1) > 0) danger += nd.lair.danger ?? 1;
            });
            const weight = pop * 0.1 + wealth * 0.05 + danger * 2;
            if (weight > 0) candidates.push({ key, weight, name: data.town.name || key });
        });
        if (candidates.length === 0) return;
        const total = candidates.reduce((s, c) => s + c.weight, 0);
        let r = Math.random() * total;
        let target = candidates[0];
        for (const c of candidates) {
            r -= c.weight;
            if (r <= 0) { target = c; break; }
        }
        const data = this.hexData.get(target.key);
        const year = this.eventLogger.currentYear;
        const pop = data.town.population ?? 10;
        const loss = Math.min(pop - 1, Math.max(1, Math.floor(pop * 0.4)));
        data.town.population = Math.max(0, pop - loss);
        data.town.wealth = Math.max(0, (data.town.wealth ?? 50) - 30);
        if (data.town.population === 0) {
            data.town.size = 'ruin';
            data.ruin = { wealth: data.town.wealth ?? 0, formerName: data.town.name, yearFell: year };
            this.logHexEvent(target.key, 'settlement_ruined', { year, cause: 'cataclysm' });
            this.worldHistoryFeed.push({ year, text: `Cataclysm at ${target.name || target.key}. The settlement fell.` });
        } else {
            this.logHexEvent(target.key, 'cataclysm', { year, populationLoss: loss });
            this.worldHistoryFeed.push({ year, text: `Cataclysm at ${target.name || target.key}.` });
        }
    }
    
    clearSimulation() {
        this.traversableValues.clear();
        this.updateTraversableVisuals();
        this.eventLogger.clearHistory();
        this.worldHistoryFeed = [];
        this.clearRoads();
        this.updateSimulationProgress();
    }
    
    pauseSimulation() {
        // No-op for year-pass sim (no continuous loop)
    }
    
    stopSimulation() {
        // No-op for year-pass sim (no continuous loop)
    }
    
    updateSettlementsTableFromHexData() {
        const tbody = document.getElementById('settlementsBody');
        if (!tbody) return;
        const settlements = [];
        this.hexData.forEach((data, key) => {
            const [col, row] = key.split(',').map(Number);
            const colStr = (col + 1).toString().padStart(2, '0');
            const rowStr = (row + 1).toString().padStart(2, '0');
            const hexCode = colStr + rowStr;
            if (data.town) {
                const town = typeof data.town === 'object' ? data.town : { size: 'settlement' };
                const size = town.size || 'settlement';
                const isRuin = size === 'ruin';
                const wealth = isRuin ? (data.ruin?.wealth ?? 0) : (town.wealth ?? 0);
                const population = isRuin ? 0 : (town.population ?? 0);
                const type = size.charAt(0).toUpperCase() + size.slice(1);
                const name = (isRuin ? data.ruin?.formerName : town.name) || hexCode;
                const factionName = !isRuin && town.factionId ? this.getFactionName(town.factionId) : '—';
                settlements.push({ hexCode, name, factionName, type, wealth, population, isRuin });
            }
            if (data.lair) {
                settlements.push({ hexCode, name: '—', factionName: '—', type: 'Lair', wealth: 0, population: 0, isRuin: false });
            }
        });
        settlements.sort((a, b) => (b.wealth !== a.wealth) ? (b.wealth - a.wealth) : a.type.localeCompare(b.type));
        if (settlements.length > 0) {
            const rows = settlements.map(s => {
                const ruinClass = s.isRuin ? ' text-muted' : '';
                return `<tr><td class="text-light small${ruinClass}">${s.hexCode}</td><td class="text-light small${ruinClass}">${s.name}</td><td class="text-light small${ruinClass}">${s.factionName}</td><td class="text-light small${ruinClass}">${s.type}</td><td class="text-light small text-end${ruinClass}">${this.formatNumber(s.wealth)}</td><td class="text-light small text-end${ruinClass}">${s.population}</td></tr>`;
            });
            tbody.innerHTML = rows.join('');
        } else {
            tbody.innerHTML = '<tr><td colspan="6" class="text-muted small text-center">No settlements or lairs</td></tr>';
        }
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
                lastUsed: currentTick ?? this.eventLogger.currentYear ?? 0,
                traversability: this.getTraversabilityValue(key, col, row)
            };
        } else {
            // Update existing road - never delete it, just update properties
            hexData.road.lastUsed = currentTick ?? this.eventLogger.currentYear ?? 0;
            hexData.road.traversability = this.getTraversabilityValue(key, col, row);
        }
    }
    
    generateRoadsFromTraversable() {
        // Clear existing roads
        this.clearRoads();
        
        const currentTick = this.eventLogger.currentYear || 0;
        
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
        
        const currentTick = this.eventLogger.currentYear || 0;
        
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
    
    findRoadPathForTrade(start, goal) {
        // A* for trade routes: avoids Ocean/Deep Ocean (or very high cost). Returns path as [{col,row},...] or null.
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
                const path = [];
                let node = { col: goal.col, row: goal.row };
                while (node) {
                    path.unshift(node);
                    const nodeKey = `${node.col},${node.row}`;
                    node = cameFrom.get(nodeKey);
                }
                return path;
            }
            const currentIndex = openSet.findIndex(n => `${n.col},${n.row}` === currentKey);
            openSet.splice(currentIndex, 1);
            closedSet.add(currentKey);
            
            const neighbors = this.getNeighbors(current.col, current.row);
            for (const neighbor of neighbors) {
                const neighborKey = `${neighbor.col},${neighbor.row}`;
                if (neighbor.col < 0 || neighbor.col >= this.width ||
                    neighbor.row < 0 || neighbor.row >= this.height ||
                    closedSet.has(neighborKey)) continue;
                
                let cost = 1.0;
                const terrain = this.terrainData.get(neighborKey);
                if (terrain) {
                    if (terrain.type === 'Deep Ocean' || terrain.type === 'Ocean') {
                        cost = 1e6; // effectively exclude water
                    } else if (terrain.type === 'Coast') {
                        cost += 2.0; // optional higher cost for coast
                    }
                    if (terrain.type === 'Mountains') cost += 10.0;
                }
                const neighborHexData = this.hexData.get(neighborKey);
                if (neighborHexData && neighborHexData.road && typeof neighborHexData.road === 'object') {
                    cost *= 0.3; // prefer existing roads
                }
                const tentativeG = (gScore.get(currentKey) || 0) + cost;
                if (!gScore.has(neighborKey) || tentativeG < gScore.get(neighborKey)) {
                    cameFrom.set(neighborKey, current);
                    gScore.set(neighborKey, tentativeG);
                    fScore.set(neighborKey, tentativeG + this.heuristic(neighbor, goal));
                    if (!openSet.find(n => `${n.col},${n.row}` === neighborKey)) openSet.push(neighbor);
                }
            }
        }
        return null;
    }
    
    recalculateRoads() {
        const year = this.eventLogger.currentYear ?? 0;
        const isFifthYear = year > 0 && year % 5 === 0;
        const noRoadsYet = !this.tradeRoutePaths || this.tradeRoutePaths.length === 0;
        
        if (isFifthYear || noRoadsYet) {
            // Every 5th year: full rebuild so NEW roads are established and tie into existing network
            this.hexData.forEach((data, key) => {
                if (data.road) {
                    delete data.road;
                    if (Object.keys(data).length === 0) this.hexData.delete(key);
                }
            });
            this.tradeRoutePaths = [];
        } else {
            // Other years: drop routes to/from ruins and update wealth only; do not clear roads
            this.tradeRoutePaths = this.tradeRoutePaths.filter(route => {
                const fromData = this.hexData.get(route.fromKey);
                const toData = this.hexData.get(route.toKey);
                const fromRuin = !fromData?.town || fromData.town.size === 'ruin';
                const toRuin = !toData?.town || toData.town.size === 'ruin';
                if (fromRuin || toRuin) return false;
                const wA = (fromData?.town?.wealth != null) ? fromData.town.wealth : 0;
                const wB = (toData?.town?.wealth != null) ? toData.town.wealth : 0;
                route.combinedWealth = wA + wB;
                return true;
            });
            this.updateRoadVisuals();
            return;
        }
        
        // Build list of all non-ruin settlements (including small settlements) so roads connect everyone
        const settlements = [];
        this.hexData.forEach((data, key) => {
            if (!data.town || data.town.size === 'ruin') return;
            const [col, row] = key.split(',').map(Number);
            const wealth = (data.town && data.town.wealth != null) ? data.town.wealth : 0;
            settlements.push({ key, col, row, wealth });
        });
        const maxRouteDistance = 20;
        for (let i = 0; i < settlements.length; i++) {
            for (let j = i + 1; j < settlements.length; j++) {
                const A = settlements[i], B = settlements[j];
                const dist = Math.abs(A.col - B.col) + Math.abs(A.row - B.row);
                if (dist > maxRouteDistance) continue;
                const start = { col: A.col, row: A.row };
                const goal = { col: B.col, row: B.row };
                const path = this.findRoadPathForTrade(start, goal);
                if (!path || path.length < 2) continue;
                const combinedWealth = A.wealth + B.wealth;
                this.tradeRoutePaths.push({ fromKey: A.key, toKey: B.key, path, combinedWealth });
                path.forEach(hex => {
                    const hexKey = `${hex.col},${hex.row}`;
                    if (!this.hexData.has(hexKey)) this.hexData.set(hexKey, {});
                    const hd = this.hexData.get(hexKey);
                    hd.road = { tier: 'road' };
                });
            }
        }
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
        const currentTick = this.eventLogger.currentYear || 0;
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
    
    formatYearNCE(year) {
        return `${year} N CE`;
    }
    
    updateSimulationProgress() {
        const progressBar = document.getElementById('simProgressBar');
        const progressText = document.getElementById('simProgress');
        
        if (progressBar && progressText) {
            const year = this.eventLogger.currentYear ?? 0;
            const yearStr = this.formatYearNCE(year);
            progressText.textContent = yearStr;
            progressBar.style.width = '100%';
            progressBar.textContent = yearStr;
        }
    }
    
    createFaction(displayName, firstSettlementKey) {
        const id = `f${this.nextFactionId++}`;
        const faction = { id, name: displayName || `Faction ${id}`, settlementKeys: [] };
        if (firstSettlementKey) faction.settlementKeys.push(firstSettlementKey);
        this.factions.set(id, faction);
        return faction;
    }
    
    getFaction(id) {
        return id ? this.factions.get(id) : null;
    }
    
    getFactionName(id) {
        const f = this.getFaction(id);
        return f ? f.name : (id || '—');
    }
    
    assignSettlementToFaction(hexKey, factionId) {
        const data = this.hexData.get(hexKey);
        if (!data?.town || data.town.size === 'ruin') return;
        const oldId = data.town.factionId;
        if (oldId === factionId) return;
        if (oldId) {
            const oldF = this.factions.get(oldId);
            if (oldF) oldF.settlementKeys = oldF.settlementKeys.filter(k => k !== hexKey);
        }
        data.town.factionId = factionId;
        const fac = this.factions.get(factionId);
        if (fac && !fac.settlementKeys.includes(hexKey)) fac.settlementKeys.push(hexKey);
    }
    
    getHexNarrative(key) {
        const data = this.hexData.get(key);
        if (!data) return '';
        const events = (data.events || []).slice().sort((a, b) => (a.year ?? 0) - (b.year ?? 0));
        const parts = [];
        let foundedYear = null;
        let lastSize = null;
        let conqueredBy = null;
        let conqueredYear = null;
        let ruinedYear = null;
        for (const e of events) {
            const y = e.year ?? 0;
            if (e.type === 'settlement_founded') { foundedYear = y; }
            else if (e.type === 'settlement_evolved') { lastSize = e.to; }
            else if (e.type === 'conquest') { conqueredBy = e.byFactionName ?? e.byFaction; conqueredYear = y; }
            else if (e.type === 'settlement_ruined') { ruinedYear = y; }
        }
        if (data.town?.size === 'ruin' && data.ruin) {
            const fallYear = data.ruin.yearFell ?? ruinedYear;
            parts.push(`In ruins to this day${fallYear != null ? ` (fell in ${this.formatYearNCE(fallYear)})` : ''}.`);
            if (data.ruin.formerName) parts.push(`Formerly: ${data.ruin.formerName}.`);
            return parts.join(' ');
        }
        if (foundedYear != null) parts.push(`Founded in ${this.formatYearNCE(foundedYear)}.`);
        const evolvedEvent = events.filter(e => e.type === 'settlement_evolved' && e.to === lastSize).pop();
        if (lastSize && evolvedEvent) parts.push(`Grew to ${lastSize} by ${this.formatYearNCE(evolvedEvent.year)}.`);
        if (conqueredBy != null && conqueredYear != null) parts.push(`Conquered by ${conqueredBy} in ${this.formatYearNCE(conqueredYear)}.`);
        const factionName = data.town?.factionId ? this.getFactionName(data.town.factionId) : null;
        if (factionName) parts.push(`Controlled by ${factionName}.`);
        return parts.length ? parts.join(' ') : 'No recorded history.';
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
                    
                    // Update wealth and population tickers from hexData.town
                    const wealth = town.wealth ?? data.wealth ?? 0;
                    const pop = town.population ?? 10;
                    this.updateTownWealthTicker(hex, wealth);
                    this.updateTownPopulationTicker(hex, pop);
                }
            }
        });
    }
}

// Initialization is now handled by js/main.js
