// Your modules: the ones made in the module editor, kept in this browser (localStorage) so the
// box editor can use them before they are added to the repo. Both editors read and write them
// here; a change in one tab reaches the other through the browser's "storage" event.
export const MINE_KEY = 'mbb-my-modules-v3';

// { id: module file }
export function readMine() {
  try {
    const o = JSON.parse(localStorage.getItem(MINE_KEY) || '{}');
    return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
  } catch { return {}; }
}
export function writeMine(mine) {
  try { localStorage.setItem(MINE_KEY, JSON.stringify(mine)); return true; } catch { return false; }
}
// Calls fn(mine) when another tab changes them.
export function onMineChange(fn) {
  window.addEventListener('storage', (e) => { if (e.key === MINE_KEY || e.key === null) fn(readMine()); });
}
