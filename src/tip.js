'use strict';

const box = document.getElementById('tip');
const api = window.weightWidget;
let seq = 0;
function report() {
  if (!seq) return;
  const r = box.getBoundingClientRect();
  api.send('tip-size', { seq, w: Math.ceil(r.width) + 2, h: Math.ceil(r.height) + 2 });
}
api.subscribe((data) => {
  if (data.type !== 'tip') return;
  seq = data.seq;
  document.documentElement.style.setProperty('--text', String(data.text));
  const { model } = data;
  const heading = document.createElement('strong');
  paintItemName(heading, { name: model.title, nameRuns: model.nameRuns });
  box.replaceChildren(heading);
  if (model.rows?.length) {
    const table = document.createElement('table');
    for (const [label, value] of model.rows) {
      const row = table.insertRow();
      row.insertCell().textContent = label;
      row.insertCell().textContent = value;
    }
    box.append(table);
  }
  for (const line of model.lines ?? []) {
    const paragraph = document.createElement('p');
    paragraph.textContent = line;
    box.append(paragraph);
  }
  report();
});
new ResizeObserver(report).observe(box);
