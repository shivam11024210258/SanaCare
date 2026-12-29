export function icon(name) {
  return `<svg class="icon" aria-hidden="true"><use href="./icons.svg#${name}"></use></svg>`;
}

const commands = document.querySelector('#commands');
const search = commands.querySelector('input');
const groups = document.querySelector('#groups');
const results = document.querySelector('#results');
const categories = {
  Overview: ['home', 'progress', 'assessment', 'settings'],
  'Daily care': ['plan', 'medicines', 'meal', 'activity', 'recovery'],
  'Dr. Sana': ['chat', 'symptom', 'photo'],
};
const destinations = {
  home: ['Home', 'House'], progress: ['Progress', 'ChartNoAxesColumn'],
  assessment: ['Health Assessment', 'ClipboardList'], settings: ['Settings', 'Settings'],
  plan: ['Today’s plan', 'CalendarDays'], medicines: ['Medicines', 'Pill'],
  meal: ['Diet Plan', 'Salad'], activity: ['Activity', 'Footprints'],
  recovery: ['Recovery', 'HeartPulse'], chat: ['Talk to Dr. Sana', 'Sparkles'],
  symptom: ['Symptom Checker', 'Stethoscope'], photo: ['Injury Scanner', 'ScanLine'],
};
const shortcuts = Object.keys(destinations).slice(0, 4);
const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
const shortcut = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K';
let category = 'Overview';
let menuTimeout;
let previousPoint;

export function commandButton() {
  return `<button type="button" class="command-trigger" data-commands aria-label="Open command menu" aria-keyshortcuts="Control+k Meta+k" title="Search SanaCare (${shortcut})">${icon('Search')}<kbd>${shortcut}</kbd></button>`;
}

function populate() {
  const query = search.value.trim().toLowerCase();
  groups.hidden = Boolean(query);
  const ids = query ? Object.keys(destinations).filter(id =>
    (id + ' ' + destinations[id][0]).toLowerCase().includes(query)) : categories[category];
  for (const group of groups.children) {
    group.setAttribute('aria-pressed', String(group.dataset.group === category));
  }
  results.innerHTML = ids.map(id => {
    const [label, symbol] = destinations[id];
    const index = shortcuts.indexOf(id);
    const hint = index < 0 ? '' : `<kbd>Alt ${index + 1}</kbd>`;
    const start = query ? label.toLowerCase().indexOf(query) : -1;
    const end = start + query.length;
    const match = start < 0 ? label : label.slice(0, start) + '<mark>' + label.slice(start, end) + '</mark>' + label.slice(end);
    return `<a href="#${id}">${icon(symbol)}<span>${match}</span>${hint}</a>`;
  }).join('') || '<p>No matching commands</p>';
}

function showMenu() {
  if (document.body.classList.contains('auth-page')) return;
  if (commands.open) return commands.close();
  if (document.querySelector('dialog[open]')) return;
  search.value = '';
  category = 'Overview';
  populate();
  commands.showModal();
  search.focus();
}

groups.innerHTML = Object.keys(categories).map(name =>
  `<button type="button" data-group="${name}">${name}${icon('ChevronRight')}</button>`).join('');
search.addEventListener('input', populate);
function selectGroup(button) {
  clearTimeout(menuTimeout);
  if (category === button.dataset.group) return;
  category = button.dataset.group;
  populate();
}
groups.addEventListener('click', event => {
  const group = event.target.closest('button');
  if (group) selectGroup(group);
});

// Avoid switching groups while the pointer travels diagonally into the result pane.
function crossesPane(point, target, pane) {
  if (!point || point.x >= pane.left || target.x <= point.x) return false;
  const ratio = (target.x - point.x) / (pane.left - point.x);
  const top = point.y + (pane.top - 6 - point.y) * ratio;
  const bottom = point.y + (pane.bottom + 6 - point.y) * ratio;
  return target.y >= top && target.y <= bottom;
}
groups.addEventListener('pointermove', event => {
  if (event.pointerType !== 'mouse') return;
  const group = event.target.closest('button');
  const point = { x: event.clientX, y: event.clientY };
  const protectedPath = crossesPane(previousPoint, point, results.getBoundingClientRect());
  previousPoint = point;
  if (!group) return;
  clearTimeout(menuTimeout);
  if (protectedPath) menuTimeout = setTimeout(() => selectGroup(group), 290);
  else selectGroup(group);
});
commands.addEventListener('close', () => {
  clearTimeout(menuTimeout);
  previousPoint = undefined;
});
results.addEventListener('pointerenter', () => clearTimeout(menuTimeout));
results.addEventListener('click', event => {
  if (event.target.closest('a')) commands.close();
});
document.addEventListener('click', event => {
  if (event.target.closest('[data-commands]')) showMenu();
  if (event.target.closest('[data-close]')) event.target.closest('dialog')?.close();
});
document.addEventListener('keydown', event => {
  if (event.isComposing || event.repeat) return;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    showMenu();
    return;
  }
  if (commands.open) {
    const links = Array.from(results.querySelectorAll('a'));
    if (event.key === 'Enter' && event.target === search) links[0]?.click();
    if (links.length && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
      event.preventDefault();
      const direction = event.key === 'ArrowDown' ? 1 : -1;
      const active = links.indexOf(document.activeElement);
      const next = active < 0 && direction < 0 ? links.length - 1 : (active + direction + links.length) % links.length;
      links[next].focus();
    }
  }
  if (event.altKey && shortcuts[event.key - 1] && !document.querySelector('dialog[open]:not(#commands)')) {
    event.preventDefault();
    commands.close();
    location.hash = shortcuts[event.key - 1];
  }
});

for (const sheet of document.querySelectorAll('dialog')) {
  const handle = document.createElement('div');
  handle.className = 'grabber';
  handle.setAttribute('aria-hidden', 'true');
  sheet.prepend(handle);
  let start;
  let offset = 0;
  handle.addEventListener('pointerdown', event => {
    if (!event.isPrimary) return;
    handle.setPointerCapture(event.pointerId);
    start = event.clientY;
    sheet.getAnimations().forEach(animation => animation.cancel());
  });
  handle.addEventListener('pointermove', event => {
    if (!handle.hasPointerCapture(event.pointerId)) return;
    offset = Math.max(0, event.clientY - start);
    sheet.style.transform = `translateY(${offset}px)`;
  });
  handle.addEventListener('lostpointercapture', event => {
    if (start === undefined) return;
    if (offset > Math.min(90, sheet.offsetHeight * .33)) sheet.close();
    else if (!motion.matches) sheet.animate([{ transform: sheet.style.transform }, { transform: 'none' }], { duration: 160, easing: 'ease-out' });
    sheet.style.transform = '';
    start = undefined;
    offset = 0;
  });
}

// Keep browser history in control of navigation. Let a short swipe cancel the preview.
export function enableBackPreview(main) {
  let gesture;
  const hint = document.createElement('div');
  hint.className = 'back-preview';
  hint.hidden = true;
  document.body.append(hint);
  main.addEventListener('pointerdown', event => {
    if (event.pointerType !== 'touch' || !event.isPrimary || event.clientX > 35 || event.target.closest('input,textarea,button,a,select')) return;
    const back = main.querySelector('.back, .conversation-head > a');
    if (!back) return;
    gesture = { x: event.clientX, y: event.clientY, id: event.pointerId, back };
    hint.textContent = '← ' + destinations[back.hash.slice(1)][0];
  });
  main.addEventListener('pointermove', event => {
    if (gesture?.id !== event.pointerId) return;
    const x = event.clientX - gesture.x;
    if (Math.abs(event.clientY - gesture.y) > 30 || x < -4) return cancel();
    if (x <= 8) return;
    main.setPointerCapture(event.pointerId);
    hint.hidden = false;
    if (!motion.matches) main.style.transform = `translateX(${Math.min(120, x * .55)}px)`;
  });
  function cancel() {
    if (!gesture) return;
    gesture = undefined;
    hint.hidden = true;
    main.style.transform = '';
  }
  main.addEventListener('pointercancel', cancel);
  window.addEventListener('hashchange', cancel);
  main.addEventListener('pointerup', event => {
    if (gesture?.id !== event.pointerId) return;
    const { x, back } = gesture;
    if (!hint.hidden && event.clientX - x > 84) back.click();
    cancel();
  });
}

let transition;
export function navigate(change) {
  transition?.skipTransition();
  if (!document.startViewTransition || motion.matches) return change();
  transition = document.startViewTransition(change);
}

