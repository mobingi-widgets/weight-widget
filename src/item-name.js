'use strict';

const colors = new Set(['aqua', 'black', 'blue', 'brown', 'cyan', 'darkblue', 'fuchsia', 'green', 'grey', 'lightblue',
  'lime', 'magenta', 'maroon', 'navy', 'olive', 'orange', 'purple', 'red', 'silver', 'teal', 'white', 'yellow']);
const hex = /^#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i;

function parseItemName(raw) {
  const runs = [];
  const stack = [];
  for (const token of raw.split(/(<\/?[a-z#][^<>]*>)/gi)) {
    if (!token) continue;
    const colorTag = token.match(/^<(?:color\s*=\s*|(?=#))\s*["']?([^\s"'>]+)["']?\s*>$/i);
    if (colorTag) {
      const color = colorTag[1].toLowerCase();
      stack.push(hex.test(color) || colors.has(color) ? color : null);
    } else if (/^<\/color\s*>$/i.test(token)) {
      stack.pop();
    } else if (!/^<\/?[a-z#][^<>]*>$/i.test(token)) {
      runs.push({ text: token, color: stack.at(-1) ?? null });
    }
  }
  const name = runs.map((run) => run.text).join('');
  return { name, nameRuns: runs.some((run) => run.color) ? runs : null };
}

module.exports = { parseItemName };
