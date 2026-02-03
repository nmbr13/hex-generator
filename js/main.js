// ============================================================================
// MAIN ENTRY POINT
// ============================================================================

// Immediate test to verify script is loading
console.log('=== HEXGRID SCRIPT LOADING ===');
console.log('Script file: js/main.js');
console.log('Timestamp:', new Date().toISOString());

// Import the main HexgridConfigurator class
import { HexgridConfigurator } from '../script.js';

console.log('✓ Script module imported');
console.log('HexgridConfigurator class:', HexgridConfigurator);

// Initialize the hexgrid when DOM is ready
document.addEventListener('DOMContentLoaded', async () => {
    try {
        console.log('=== DOM LOADED ===');
        console.log('Hexgrid element exists:', !!document.getElementById('hexgrid'));
        console.log('Container element exists:', !!document.getElementById('hexgridContainer'));
        
        if (!HexgridConfigurator) {
            throw new Error('HexgridConfigurator class not imported!');
        }
        
        console.log('Creating HexgridConfigurator instance...');
        window.hexgrid = new HexgridConfigurator();
        // Note: init() is already called in the constructor
        console.log('✓ HexgridConfigurator created:', window.hexgrid);
        console.log('✓ Hexgrid element after init:', window.hexgrid.hexgrid);
        console.log('✓ Hexes in grid:', window.hexgrid.hexgrid?.children.length || 0);
        
        // Force visibility check
        if (window.hexgrid.hexgrid) {
            const hexes = window.hexgrid.hexgrid.querySelectorAll('.hex');
            console.log('✓ Total hexes found:', hexes.length);
            if (hexes.length > 0) {
                const firstHex = hexes[0];
                const rect = firstHex.getBoundingClientRect();
                console.log('First hex position:', {
                    x: rect.x,
                    y: rect.y,
                    width: rect.width,
                    height: rect.height,
                    visible: rect.width > 0 && rect.height > 0
                });
            }
        }
    } catch (error) {
        console.error('✗ Error initializing HexgridConfigurator:', error);
        console.error('Stack trace:', error.stack);
        console.error('If you see CORS errors, you need to serve this page from a web server.');
        console.error('Try: python -m http.server 8000 or npx serve');
    }
});
