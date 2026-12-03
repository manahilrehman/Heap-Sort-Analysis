# Heap Sort Visualization

An interactive, browser-based **Heap Sort Visualization** web application built with vanilla HTML, CSS, and JavaScript.

## Features
- **Max-Heap & Min-Heap Modes**:
  - **Max-Heap**: Builds a Max-Heap and sorts elements top-down from root (index 1) downward in **Descending** order.
  - **Min-Heap**: Builds a Min-Heap and sorts elements top-down from root (index 1) downward in **Ascending** order.
- **Keyboard-First Key Entry**:
  - Blank `Key` input auto-focused on load; press `Enter` or click **Insert Key** to add numbers continuously without leaving the keyboard.
- **Delete Key**:
  - Delete a matching key entered in `Key` or click any array box / tree node and click **Delete Key** (or press `Delete`).
- **Pre-Sort & Post-Sort Workflows**:
  - Before sorting, keys remain in entered order (`Left to sort`).
  - After sorting completes, inserting or deleting a key automatically re-sorts and verifies the updated sequence.
- **Live Visuals & Animations**:
  - Synchronized 1-based indexed array boxes and SVG binary heap tree with smooth `requestAnimationFrame` swap animations.
  - Dynamic **Slow / Medium / Fast** visualization speed selector.
  - Toggleable **Step Trace** log panel and post-sort order verification banner.

## Running Locally
Open `index.html` directly in any modern web browser.
