'use strict';

function paintItemName(element, item) {
  if (!item.nameRuns) {
    element.textContent = item.name;
    return;
  }
  element.replaceChildren(...item.nameRuns.map(({ text, color }) => {
    if (!color) return document.createTextNode(text);
    const span = document.createElement('span');
    span.textContent = text;
    span.style.color = color;
    return span;
  }));
}
