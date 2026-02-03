// ============================================================================
// UTILITY FUNCTIONS
// ============================================================================

export function getCoordinateFromKey(key) {
    const [col, row] = key.split(',').map(Number);
    return (col + 1).toString().padStart(2, '0') + (row + 1).toString().padStart(2, '0');
}

export function formatNumber(num) {
    if (num >= 1000000) {
        return (num / 1000000).toFixed(1) + 'M';
    } else if (num >= 1000) {
        return (num / 1000).toFixed(1) + 'k';
    }
    return Math.floor(num).toString();
}

export function getNeighbors(col, row) {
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

export function heuristic(a, b) {
    // Hexagonal distance heuristic
    const dx = b.col - a.col;
    const dy = b.row - a.row;
    const dz = -dx - dy;
    return (Math.abs(dx) + Math.abs(dy) + Math.abs(dz)) / 2;
}
