import { icon, commandButton, enableBackPreview, navigate } from './interactions.js';
import { encode, decode } from './blurhash.js';

const pages = {
  home: 'Home',
  progress: 'Progress',
  assessment: 'Assessment',
  settings: 'Settings',
};
const icons = { home: 'House', progress: 'ChartNoAxesColumn', assessment: 'ClipboardList', settings: 'Settings' };
const tools = {
  chat: ['Sparkles', 'Dr. Sana', 'Chat with your wellness assistant', 'mint'],
  symptom: ['Stethoscope', 'Symptom Checker', 'Record where and how you feel', 'blue'],
  photo: ['ScanLine', 'Injury Scanner', 'Capture or upload a photo', 'peach'],
  medicines: ['Pill', 'Medicines', 'Manage your daily routine', 'lavender'],
  meal: ['Salad', 'Diet Plan', 'Plan meals and log what you eat', 'yellow'],
  recovery: ['HeartPulse', 'Recovery', 'Log how things are changing', 'blue'],
  activity: ['Activity', 'Activity', 'Track movement and exercise', 'mint'],
};
const categories = { water: 'Water', meal: 'Meal', activity: 'Activity', recovery: 'Recovery', symptom: 'Symptom' };
const dailyHabits = ['water', 'meal', 'activity', 'sleep'];
const quickActions = ['chat', 'symptom', 'photo', 'meal'];
const main = document.querySelector('#main');
const nav = document.querySelector('#navigation');
const notice = document.querySelector('#notice');
const conversations = { chat: [], symptom: [] };
let state = { name: '', entries: [], medicines: [], aiEnabled: false, activityDays: [], mealPlan: [], recovery: null, measurements: [] };
let account;
let createAccount = false;
let recoveryMode = location.hash.startsWith('#reset=') ? 'reset' : '';
let recoveryToken = recoveryMode ? location.hash.slice(7) : '';
if (recoveryMode) history.replaceState(null, '', location.pathname);
let switchingAccount = false;
const accountEvents = 'BroadcastChannel' in window ? new BroadcastChannel('sanacare-account-v2') : null;
let ready = false;
let failed = false;
let noticeTimer;
let previewUrl;
const pendingReplies = new Set();
let chartDays = 7;
let chartMetric = 'activity';
let chartDate;
let dismissedMedicine;
const metricNames = {
  weight: ['Weight', 'kg'], sleep: ['Sleep', 'h'], mood: ['Mood', '/100'],
  pulse: ['Heart rate', 'bpm'], body_fat: ['Body fat', '%'], height: ['Height', 'cm'],
  chest: ['Chest', 'cm'], waist: ['Waist', 'cm'], hip: ['Hip', 'cm'],
};
try { document.documentElement.classList.toggle('dark', localStorage.getItem('sanacare-theme') === 'dark'); } catch {}

const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);

function localDay(date = new Date()) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}

function route() {
  const value = location.hash.slice(1);
  return Object.hasOwn(pages, value) || Object.hasOwn(tools, value) || value === 'plan' ? value : 'home';
}

async function api(path, method = 'GET', body) {
  const headers = body === undefined ? {} : { 'Content-Type': 'application/json' };
  if (account) headers['X-SanaCare-Session'] = account.tabKey;
  const retryable = method !== 'GET' && !['/assistant', '/login', '/register', '/logout'].includes(path);
  if (retryable) headers['Idempotency-Key'] = crypto.randomUUID();
  const options = { method, headers, body: JSON.stringify(body) };
  let response;
  try {
    response = await fetch('/api' + path, options);
  } catch (error) {
    if (!retryable) throw error;
    response = await fetch('/api' + path, options);
  }
  const data = await response.json();
  if (response.status === 401 && account) reloadAccount();
  if (!response.ok) throw new Error(data.error || 'Try that again in a moment.');
  return data;
}

function reloadAccount(notifyOtherTabs = false) {
  if (switchingAccount) return;
  switchingAccount = true;
  document.querySelector('.shell').hidden = true;
  document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close());
  notice.classList.remove('visible');
  if (notifyOtherTabs) accountEvents?.postMessage('session-changed');
  location.reload();
}

accountEvents?.addEventListener('message', () => reloadAccount());
window.addEventListener('pageshow', event => {
  if (event.persisted) reloadAccount();
});

let readVersion = 0;
let writing = false;
let lastRefresh = 0;
let pendingRefresh = false;
const prerendered = new Map();

async function refresh() {
  const version = ++readVersion;
  const date = localDay();
  const data = await api('/dashboard?day=' + date);
  if (version !== readVersion || date !== localDay()) return false;
  lastRefresh = Date.now();
  const changed = JSON.stringify(state) !== JSON.stringify(data);
  state = data;
  if (changed) prerendered.clear();
  return changed;
}

// Only keep personal records in memory. Show the latest snapshot during refresh.
async function revalidate() {
  if (!ready || writing || document.hidden || Date.now() - lastRefresh < 12000) return;
  try {
    const changed = await refresh();
    if ((changed || pendingRefresh) && !writing && ['home', 'progress'].includes(route())) {
      const active = document.activeElement;
      if (!main.contains(active) || active === main || active.matches('h1')) render();
      else pendingRefresh = true;
    }
  } catch {
    notify('Connection lost. Showing the last saved view.');
  }
}

window.addEventListener('focus', revalidate);
document.addEventListener('visibilitychange', revalidate);
setInterval(revalidate, 60000);

function notify(text, undo) {
  clearTimeout(noticeTimer);
  notice.replaceChildren(document.createTextNode(text));
  if (undo) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Undo';
    button.onclick = async () => {
      if (writing) return;
      button.disabled = true;
      try { await undo(); } catch (error) { notify(error.message); }
    };
    notice.append(button);
  }
  notice.classList.add('visible');
  noticeTimer = setTimeout(() => notice.classList.remove('visible'), undo ? 9000 : 4200);
}

function header(title, description, back = true) {
  return `<header class="page-head">${back ? '<a class="back" href="#home">← Dashboard</a>' : ''}
    <div class="page-title"><h1>${title}</h1>${commandButton()}</div>${description ? `<p>${description}</p>` : ''}</header>`;
}

function brand(label = true) {
  return `<span class="brand"><img src="/logo-transparent.png" alt="" width="32" height="32">${label ? '<span>SanaCare</span>' : ''}</span>`;
}

function authScreen() {
  if (recoveryMode) return `<section class="panel auth-panel">${brand()}<h1>${recoveryMode === 'reset' ? 'Choose a new password' : 'Recover your account'}</h1>
    <form data-form="password-recovery" class="stack">
      ${recoveryMode === 'reset' ? '<label>New password<input type="password" name="password" minlength="8" maxlength="128" autocomplete="new-password" required></label>' : '<label>Email<input type="email" name="email" maxlength="254" autocomplete="email" required></label>'}
      <p class="auth-error" role="alert" hidden></p><button class="primary">${recoveryMode === 'reset' ? 'Update password' : 'Send recovery email'}</button>
    </form><button type="button" class="text-button" data-recovery-back>Back to sign in</button></section>`;
  const heading = createAccount ? 'Create an account' : 'Sign in';
  return `<section class="panel auth-panel">
    ${brand()}<h1>${heading}</h1>
    <p>${createAccount ? 'Create a private profile for your logs, measurements and medicine schedule.' : 'Open your personal health journal and daily plan.'}</p>
    <form data-form="auth" class="stack">
      <label>Email<input type="email" name="email" autocomplete="username" maxlength="254" required></label>
      <label>Password<input type="password" name="password" autocomplete="${createAccount ? 'new-password' : 'current-password'}"
        maxlength="256" ${createAccount ? 'minlength="8" aria-describedby="password-tip"' : ''} required></label>
      ${createAccount ? '<p id="password-tip" class="hint">Use 8 to 128 characters.</p>' : ''}
      <p class="auth-error" role="alert" hidden></p>
      <button class="primary" type="submit">${heading}</button>
    </form>
    <button class="text-button" type="button" data-auth-toggle>${createAccount ? 'I already have an account' : 'Create an account'}</button>
    ${createAccount ? '' : '<button class="text-button" type="button" data-forgot-password>Forgot password?</button>'}
  </section>`;
}

function adjustDailyCount(day, kind, delta) {
  const count = state.dailyCounts.find(item => item.day === day && item.kind === kind);
  if (count) count.total += delta;
  else if (delta > 0) state.dailyCounts.push({ day, kind, total: delta });
}

function previousDay(date) {
  const previous = new Date(date + 'T12:00:00');
  previous.setDate(previous.getDate() - 1);
  return localDay(previous);
}

function wellnessStats() {
  const days = new Set(state.activityDays.map(item => item.day));
  let streak = 0;
  let date = days.has(localDay()) ? localDay() : previousDay(localDay());
  while (days.has(date)) {
    streak++;
    date = previousDay(date);
  }
  return { streak };
}

function measurement(field) {
  return state.measurements.find(item => item[field] !== null)?.[field] ?? null;
}

function metricStrip(field) {
  const [label, unit] = metricNames[field];
  const glyph = { weight: 'Scale', sleep: 'Moon', mood: 'Smile' }[field];
  const value = measurement(field);
  const samples = Math.min(5, state.measurements.filter(item => item[field] !== null).length);
  return `<a class="metric-strip metric-${field}" href="#assessment">
    <span>${icon(glyph)}${label}</span><strong>${value ?? '—'}${value !== null ? ` <small>${unit}</small>` : ''}</strong>
    <small>${value === null ? 'Add first entry' : 'Latest entry'}</small></a>`;
}

function habitsToday() {
  const day = localDay();
  const habits = new Set(state.dailyCounts.filter(item => item.day === day && item.total > 0).map(item => item.kind));
  if (state.measurements.some(item => item.day === day && item.sleep !== null)) habits.add('sleep');
  return habits;
}

const habitTasks = [
  ['activity', 'Log your movement', '#activity'],
  ['meal', 'Log a meal', '#meal'],
  ['water', 'Log a glass of water', ''],
  ['sleep', 'Record your sleep', '#assessment'],
];

function habitChecklist() {
  const habits = habitsToday();
  return `<ul class="task-list">${habitTasks.map(([id, label, path]) => `<li>
    <span class="task-check ${habits.has(id) ? 'complete' : ''}" aria-hidden="true">${habits.has(id) ? '✓' : ''}</span>
    ${path ? `<a href="${path}">${label}</a>` : `<button type="button" data-water>${label}</button>`}
  </li>`).join('')}</ul>`;
}

const chartMetrics = {
  activity: { label: 'Activity', unit: 'sessions', single: 'session', color: 'series-0' },
  sleep: { label: 'Sleep', unit: 'hours', single: 'hour', color: 'series-1' },
  water: { label: 'Water', unit: 'glasses', single: 'glass', color: 'series-2' },
  meal: { label: 'Meals', unit: 'logged meals', single: 'logged meal', color: 'series-3' },
};

function dailySeries(days, metric = 'activity') {
  const totals = new Map(state.dailyCounts.filter(record => record.kind === metric).map(record => [record.day, record.total]));
  return Array.from({ length: days }, (_, index) => {
    const date = new Date();
    date.setDate(date.getDate() - days + 1 + index);
    const key = localDay(date);
    return {
      day: key,
      label: days === 7 ? new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(date) : String(date.getDate()),
      fullDate: new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(date),
      value: metric === 'sleep' ? state.measurements.find(item => item.day === key)?.sleep ?? null : totals.get(key) ?? 0,
    };
  });
}

function activityChart() {
  const metric = chartMetrics[chartMetric];
  const days = dailySeries(chartDays, chartMetric);
  const selected = days.find(day => day.day === chartDate) ?? days.at(-1);
  const max = chartMetric === 'sleep' ? 24 : Math.max(2, 2 * Math.ceil(Math.max(...days.map(day => day.value)) / 2));
  const unitValue = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
  const reading = day => day.value === null ? 'No sleep logged' :
    `${unitValue.format(day.value)} ${day.value === 1 ? metric.single : metric.unit}`;
  const series = days.map((day, index) => `<button type="button" class="chart-point ${metric.color}" data-chart-date="${day.day}"
    data-reading="${escape(day.fullDate + ' · ' + reading(day))}" aria-label="${escape(day.fullDate + ': ' + reading(day))}"
    aria-pressed="${day === selected}">
      <span class="chart-column"><progress class="chart-bar" value="${day.value ?? 0}" max="${max}" aria-hidden="true"></progress></span>
      <span class="chart-day" aria-hidden="true">${chartDays === 7 || index % 2 ? escape(day.label) : '&nbsp;'}</span>
    </button>`).join('');
  return `<section class="panel activity-card">
    <div class="section-head"><h2>Trends</h2></div>
    <div class="chart-controls">
      <label>Metric<select data-chart-metric>${Object.entries(chartMetrics).map(([id, item]) => `<option value="${id}" ${id === chartMetric ? 'selected' : ''}>${item.label}</option>`).join('')}</select></label>
      <label>Period<select data-chart-days><option value="7" ${chartDays === 7 ? 'selected' : ''}>7 days</option><option value="14" ${chartDays === 14 ? 'selected' : ''}>14 days</option></select></label>
    </div>
    ${days.every(day => !day.value) ? `<p class="hint">Log your first ${escape(metric.label.toLowerCase())} entry to start this chart.</p>` : ''}
    <div class="chart-unit">${metric.unit}</div>
    <div class="trend-chart" role="group" aria-label="${metric.label} in ${metric.unit}">
      <div class="chart-scale" aria-hidden="true"><span>${max}</span><span>${max / 2}</span><span>0</span></div>
      <div class="trend-points">${series}</div>
    </div>
    <p class="chart-reading" id="chart-reading" aria-live="polite">${escape(selected.fullDate + ' · ' + reading(selected))}</p>
    <details class="chart-values"><summary>View daily values</summary>
      <table><thead><tr><th scope="col">Date</th><th scope="col">${metric.label}</th></tr></thead>
      <tbody>${days.map(day => `<tr><th scope="row">${escape(day.fullDate)}</th><td>${reading(day)}</td></tr>`).join('')}</tbody></table>
    </details>
  </section>`;
}

function recoverySummary(plan) {
  if (!plan) return `<div class="recovery-empty">
    <span class="tile-icon blue" aria-hidden="true">↗</span>
    <div><strong>Start a recovery plan</strong><p>Set a date and track your next step.</p></div>
  </div><a class="card-link" href="#recovery">Set up recovery →</a>`;

  const start = Date.parse(plan.start_day);
  const target = Date.parse(plan.target_day);
  const today = Date.parse(localDay());
  const total = Math.round((target - start) / 86_400_000) + 1;
  const elapsed = Math.max(0, Math.min(total, Math.round((today - start) / 86_400_000) + 1));
  return `<strong class="recovery-title">${escape(plan.title)}</strong>
    <div class="recovery-meta"><span>${elapsed ? `Day ${elapsed} of ${total}` : 'Starts ' + escape(plan.start_day)}</span><span>Plan timeline</span></div>
    <progress value="${elapsed}" max="${total}" aria-label="Plan days elapsed"></progress>
    ${plan.next_step ? `<p class="next-step">Next <strong>${escape(plan.next_step)}</strong></p>` : ''}
    <a class="card-link" href="#recovery">View recovery plan →</a>`;
}

function medicineList(manage = false) {
  if (!state.medicines.length) return `<div class="recovery-empty">
    <span class="tile-icon lavender" aria-hidden="true">✚</span>
    <div><strong>No medicines scheduled</strong><p>${manage ? 'Add your first medicine below.' : 'Add a medicine to start your daily checklist.'}</p></div>
  </div>`;
  return `<ul class="item-list">${state.medicines.map(medicine => `<li>
    <label class="check"><input data-dose="${medicine.id}" type="checkbox" ${medicine.taken ? 'checked' : ''}>
    <span>${escape(medicine.label)}<small>${escape(medicine.reminder_time)} daily</small></span></label>
    ${manage ? `<button class="text-button" data-delete="medicines/${medicine.id}" aria-label="Remove ${escape(medicine.label)}">Remove</button>` : ''}
  </li>`).join('')}</ul>`;
}

function entryList(entries) {
  if (!entries.length) return '<p class="empty">Nothing logged here yet.</p>';
  return `<ul class="item-list">${entries.map(entry => `<li>
    <div class="entry-text"><strong>${escape(entry.label)}</strong><small>${escape(categories[entry.kind])} · ${escape(entry.day)}</small>
    ${entry.detail ? `<p>${escape(entry.detail)}</p>` : ''}</div>
    <button class="text-button" data-delete="entries/${entry.id}" aria-label="Remove ${escape(entry.label)}">Remove</button>
  </li>`).join('')}</ul>`;
}

function home() {
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const habits = habitsToday();
  const done = dailyHabits.filter(kind => habits.has(kind)).length;
  const { streak } = wellnessStats();
  const next = state.medicines.find(medicine => !medicine.taken && dismissedMedicine !== medicine.id);
  const suggestions = [
    ['sleep', 'Moon', 'Record last night’s sleep.', '#assessment'],
    ['meal', 'Salad', 'Plan or log your next meal.', '#meal'],
    ['activity', 'Footprints', 'Log your movement for today.', '#activity'],
  ].filter(([kind]) => !habits.has(kind));
  return `<div class="recorded-home"><header class="masthead"><div>${brand()}<h1>${greeting}${state.name ? ', ' + escape(state.name) : ''} <span aria-hidden="true">👋</span></h1>
    <p>Your daily health summary</p></div><div class="head-actions">${commandButton()}<a href="#settings" class="avatar" aria-label="Settings">${icon("UserRound")}</a></div></header>
    <div class="dashboard">
      ${next ? `<section class="panel reminder-card"><span class="tile-icon peach" aria-hidden="true">💊</span>
        <div><h2>Medicine Reminder</h2><p>${escape(next.label)} at ${escape(next.reminder_time)}</p></div>
        <button class="text-button dismiss" data-dismiss-medicine="${next.id}" aria-label="Dismiss reminder">×</button>
        <div class="reminder-actions"><a class="secondary" href="#medicines">View All</a><button class="primary" data-mark-medicine="${next.id}">Mark as Done</button></div></section>` : ''}
      <section class="score-hero"><h2>Daily Habits</h2><strong>${done} of 4</strong>
        <p>Daily habits logged</p><span class="streak-pill">${icon("Flame")} ${streak}-day streak</span>
        <div class="score-art" aria-hidden="true">${icon("Activity")}</div><a href="#assessment" style="color:white;text-decoration:underline">Log today’s measurements</a></section>
      <section class="metric-tiles" aria-label="Health summary">${['weight', 'sleep', 'mood'].map(metricStrip).join('')}</section>
      ${activityChart()}
      <section class="panel today-plan"><h2>Today's Health Plan</h2>${habitChecklist()}</section>
      
      <section class="quick-actions"><h2>Quick actions</h2><div class="tiles">
        ${quickActions.map(id => {
          const [glyph, name, description, color] = tools[id];
          return `<a class="tile" href="#${id}">
            <span class="tile-icon ${color}" aria-hidden="true">${icon(glyph)}</span><span><strong>${name}</strong><small>${description}</small></span><span class="arrow" aria-hidden="true">↗</span>
          </a>`;
        }).join('')}
      </div></section>
      <section class="home-links"><a href="#medicines">${icon("Pill")} Medicines</a><a href="#recovery">${icon("HeartPulse")} Recovery</a><button data-emergency type="button">${icon("CircleAlert")} Emergency help</button></section>
    </div></div>`;
}

function aiChoice(photo = false) {
  if (!state.aiEnabled) return '<p class="hint">Local guide is active. Add an OpenAI API key in the server settings to enable AI replies.</p>';
  return `<label class="check consent"><input type="checkbox" name="sendToAI"> <span>Use OpenAI and send ${photo ? 'this photo and your note' : 'the text in this form'} to the AI service.</span></label>`;
}

function chatMessages(mode) {
  const hello = mode === 'chat'
    ? 'Hello! I’m Sana, your wellness assistant. How can I help you today?'
    : 'Hello! Tell me what you’ve noticed, when it started, and what has changed.';
  return [{ role: 'assistant', content: hello }, ...conversations[mode]].map(({ role, content, source, time }) =>
    `<div class="bubble-row ${role}">${role === 'assistant' ? `<span class="chat-avatar" aria-hidden="true">${mode === 'chat' ? '👩‍⚕️' : '🩺'}</span>` : ''}
    <div class="message ${role}">${source === "Emergency guidance" ? '<strong role="alert">Urgent · Get help now</strong>' : ''}<p${/^[“‘"]/.test(content) ? ' class="quoted"' : ''}>${escape(content)}</p>
      ${source || time ? `<small>${escape([source, time].filter(Boolean).join(' · '))}</small>` : ''}</div></div>`).join('');
}

function conversationHeader(title, icon, subtitle, back = 'home') {
  return `<header class="conversation-head">
    <a href="#${back}" aria-label="Back">←</a>${icon ? `<span class="chat-avatar" aria-hidden="true">${icon}</span>` : ''}
    <div><h1>${title}</h1>${subtitle ? `<p>${subtitle}</p>` : ''}</div>
  </header>`;
}

function chatScreen(mode) {
  const isChat = mode === 'chat';
  const status = state.aiEnabled ? 'AI available' : 'Local guide';
  const tools = isChat ? `<div class="chat-topics"><p>Ask Dr. Sana about</p><div class="topic-row">
    <a class="chip" href="#symptom">🩺 Symptom Check</a>
    <a class="chip" href="#meal">🥗 Diet Coach</a>
    <button type="button" form="chat-composer" class="chip" data-prompt="Help me prepare questions for my clinician about Ayurveda.">🌿 Ayurvedic Coach</button>
    <a class="chip" href="#medicines">💊 Medicine Tracker</a>
    <a class="chip" href="#photo">📷 Injury Scanner</a>
  </div></div>` : '';
  const extra = isChat ? '' : `<details><summary>Add symptom details</summary>
    <div class="form-columns">
      <label>Body area<select name="area"><option value="">Choose an area</option><option>Head or face</option><option>Chest</option><option>Abdomen</option><option>Back</option><option>Arms or hands</option><option>Legs or feet</option><option>Skin</option><option>Whole body</option><option>Other</option></select></label>
      <label>When it began<input name="duration" maxlength="100" placeholder="For example, yesterday"></label>
    </div>
    <label>Reported intensity <output id="intensity-value">5 / 10</output><input type="range" name="intensity" min="1" max="10" value="5"></label>
    <label class="check consent"><input type="checkbox" name="includeIntensity"><span>Include this intensity in my note.</span></label>
    <button type="submit" class="secondary" value="save">Save to journal</button>
  </details>`;
  return `<section class="conversation-screen">
    ${conversationHeader(isChat ? (state.aiEnabled ? 'Sana Assistant' : 'Sana Guide') : 'Symptom Checker', isChat ? '👩‍⚕️' : '', '● ' + status, isChat ? 'home' : 'chat')}
    ${tools}<div class="chat-scroll"><div id="messages" aria-live="polite">${chatMessages(mode)}</div>
      <p id="typing" class="hint" role="status">${pendingReplies.has(mode) ? 'Preparing a reply…' : ''}</p></div>
    <form id="chat-composer" data-form="${mode}" class="composer">
      <div class="composer-row">
        ${isChat ? '<a href="#photo" aria-label="Attach an injury photo">' + icon('Paperclip') + '</a>' : ''}
        <textarea name="message" aria-label="${isChat ? 'Your message' : 'What have you noticed?'}" required maxlength="${isChat ? 1500 : 1100}" rows="1" placeholder="${isChat ? 'Type your message…' : 'Describe your symptoms…'}"></textarea>
        <button class="primary send-button" value="send" aria-label="Send message" ${pendingReplies.has(mode) ? 'disabled' : ''}>${icon('Send')}</button>
      </div>
      ${extra}${state.aiEnabled ? aiChoice() : ''}
    </form></section>`;
}

function photo() {
  return `<section class="conversation-screen injury-screen">
    ${conversationHeader('Injury Scanner', '', 'Photo review', 'chat')}
    <form data-form="photo" class="stack injury-form">
      <div class="image-well"><canvas id="blur" width="32" height="24" hidden aria-hidden="true"></canvas><img id="preview" alt="Preview of your selected image" hidden>
      <div id="photo-placeholder"><span aria-hidden="true">${icon('Camera')}</span>Upload or take a photo of the injury</div></div>
      <div class="photo-choices">
        <label class="secondary file-button">${icon("Camera")} Camera<input type="file" name="camera" accept="image/jpeg,image/png,image/webp" capture="environment"></label>
        <label class="secondary file-button">${icon("Image")} Gallery<input type="file" name="image" accept="image/jpeg,image/png,image/webp"></label>
      </div>
      <button class="primary analyze-button" disabled>Describe photo</button>
      <label>Add a note<textarea name="message" maxlength="1500" rows="3" placeholder="What happened, and when?"></textarea></label>
      ${aiChoice(true)}<p class="hint">A photo alone cannot establish how serious an injury is.</p>
      </form><div id="result" aria-live="polite"></div></section>`;
}

function medicines() {
  return header('Medicines', 'Create your daily schedule and mark what you’ve taken.') +
    `<section class="panel workspace"><h2>Daily schedule</h2>${medicineList(true)}
      <form data-form="medicine" class="stack separated"><label>Medicine name<input name="label" required maxlength="120" autocomplete="off"></label>
      <label>Time<input type="time" name="time" required></label><button class="primary">Add to schedule</button></form></section>`;
}

function journal(kind) {
  const [, title, description] = tools[kind];
  const placeholder = { meal: 'Lunch', activity: 'Walk', recovery: 'Recovery check-in' }[kind];
  return header(title, description + '.') +
    `<section class="panel workspace"><form data-form="entry" data-kind="${kind}" class="stack">
    <label>Title<input name="label" maxlength="120" placeholder="${placeholder}" required></label>
    <label>Notes<textarea name="detail" maxlength="1500" rows="3"></textarea></label>
    <button class="primary">Save entry</button></form></section>
    <section class="panel workspace"><h2>Recent entries</h2>${entryList(state.entries.filter(item => item.kind === kind).slice(0, 20))}</section>`;
}

function mealPlanner() {
  return header('Diet Plan', 'Plan your meals for today and log what you eat.') +
    `<section class="panel workspace">
      <div class="section-head"><h2>Today’s meals</h2><a href="#plan">Daily habits →</a></div>
      ${state.mealPlan.length ? `<ul class="item-list">${state.mealPlan.map(item => `<li>
        <div class="entry-text"><strong>${escape(item.label)}</strong><small>${escape(item.detail)}</small></div>
        <div class="button-row">${item.logged ? '<span class="logged-status">✓ Logged</span>' : `<button class="secondary" data-log-meal="${item.id}">Log meal</button>`}
        <button class="text-button" data-delete="entries/${item.id}" aria-label="Remove ${escape(item.label)}">Remove</button></div></li>`).join('')}</ul>`
        : '<p class="empty">Your meal plan is empty.</p>'}
      <form data-form="meal-plan" class="stack separated">
        <div class="form-columns"><label>Meal<select name="slot"><option>Breakfast</option><option>Lunch</option><option>Dinner</option><option>Snack</option></select></label>
        <label>What are you planning?<input name="label" maxlength="120" required placeholder="Meal name"></label></div>
        <button class="primary">Add to meal plan</button>
      </form>
    </section>
    <section class="panel workspace">
      <h2>Food journal</h2>
      <form data-form="entry" data-kind="meal" class="stack">
      <label>Title<input name="label" maxlength="120" required placeholder="What did you eat?"></label>
      <label>Notes<textarea name="detail" maxlength="1500" rows="2"></textarea></label>
      <button class="primary">Save entry</button></form>
      <div class="separated">${entryList(state.entries.filter(item => item.kind === 'meal').slice(0, 20))}</div>
    </section>`;
}

function recovery() {
  const plan = state.recovery;
  return header('Recovery', 'Set your own timeline and keep notes on how things change.') +
    `<section class="panel workspace"><h2>Recovery plan</h2>${plan ? recoverySummary(plan) : ''}
      <form data-form="recovery-plan" class="stack ${plan ? 'separated' : ''}">
        <label>Plan name<input name="title" maxlength="120" value="${escape(plan?.title)}" placeholder="Name your recovery plan" required></label>
        <div class="form-columns"><label>Start date<input name="start" type="date" value="${escape(plan?.start_day || localDay())}" required></label>
        <label>Target date<input name="target" type="date" value="${escape(plan?.target_day || localDay())}" required></label></div>
        <label>Next step<input name="step" maxlength="200" value="${escape(plan?.next_step)}" placeholder="For example, next follow-up visit"></label>
        <div class="button-row"><button class="primary">Save recovery plan</button>
          ${plan ? '<button class="text-button" type="button" data-clear-recovery>Clear plan</button>' : ''}</div>
      </form></section>
    <section class="panel workspace"><h2>Recovery journal</h2>
      <form data-form="entry" data-kind="recovery" class="stack">
        <label>Title<input name="label" maxlength="120" required></label>
        <label>Notes<textarea name="detail" maxlength="1500" rows="3"></textarea></label>
        <button class="primary">Save entry</button>
      </form>
      <div class="separated">${entryList(state.entries.filter(item => item.kind === 'recovery').slice(0, 20))}</div>
    </section>`;
}

function progress() {
  const days = dailySeries(7);
  const logged = new Set(state.activityDays.map(item => item.day));
  const active = days.filter(item => logged.has(item.day)).length;
  const start = days[0].day;
  const week = state.measurements.filter(item => item.day >= start);
  const average = field => {
    const values = week.map(item => item[field]).filter(value => value !== null);
    return values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length * 10) / 10 : '—';
  };
  const { streak } = wellnessStats();
  const goals = [['weight', icon('Scale')], ['sleep', icon('Moon')], ['mood', icon('Smile')]];
  return header('Progress', '', false) +
    `<div class="progress-hero progress-${active}"><strong>${Math.round(active / 7 * 100)}%</strong><span>Active days this week</span></div>
    <div class="goal-tiles">${goals.map(([field, icon]) => {
      const count = week.filter(item => item[field] !== null).length;
      return `<a class="panel goal-tile" href="#assessment"><span class="goal-ring progress-${count}" aria-hidden="true">${icon}</span><strong>${count}/7</strong><small>${metricNames[field][0]} logged</small></a>`;
    }).join('')}</div>
    <h2 class="group-title">Milestones</h2><div class="milestones"><span>${icon("Flame")} ${streak}-day streak</span><span>✓ ${active} active ${active === 1 ? 'day' : 'days'} this week</span></div>
    <h2 class="group-title">This Week</h2><section class="panel"><dl class="stats-list">
      <div><dt>Average Weight</dt><dd>${average('weight')} kg</dd></div>
      <div><dt>Sleep Average</dt><dd>${average('sleep')} hrs</dd></div>
      <div><dt>Mood Score</dt><dd>${average('mood')} / 100</dd></div>
      <div><dt>Active Days</dt><dd>${active} / 7 days</dd></div>
    </dl></section>
    <h2 class="group-title">Achievements</h2><div class="goal-tiles achievements">
      ${[[1, '🏅', 'First log'], [3, '⚡', 'Three days'], [7, '🏆', 'First week'], [30, '🎖️', '30 days']].map(([count, icon, name]) => `<div class="panel goal-tile ${logged.size < count ? 'locked' : ''}"><span aria-hidden="true">${logged.size >= count ? icon : '🔒'}</span><small>${name}</small></div>`).join('')}
    </div><h2 class="group-title">Journal</h2><section class="panel">${entryList(state.entries.filter(item => item.kind !== 'meal_plan').slice(0, 40))}</section>`;
}

function assessment() {
  const weight = measurement('weight');
  const height = measurement('height');
  const bmi = weight && height ? (weight / (height / 100) ** 2).toFixed(1) : '—';
  const today = state.measurements.find(item => item.day === localDay());
  const vitals = [
    ['BMI', bmi, ''], ['Weight', weight, 'kg'],
    ['Heart Rate', measurement('pulse'), 'bpm'], ['Body Fat', measurement('body_fat'), '%'],
  ];
  const perDay = dailyHabits.filter(kind => habitsToday().has(kind)).length;
  return header('Health Assessment', '', false) +
    `<section class="score-hero assessment-score"><h2>Daily Habits</h2><strong>${perDay} of 4</strong><p>Daily habits logged</p></section>
    <section class="panel assessment-card"><h2>Vitals Dashboard</h2><div class="vitals-grid">
      ${vitals.map(([label, value, unit]) => `<div><small>${label}</small><strong>${value ?? '—'}${value !== null && unit ? ' ' + unit : ''}</strong></div>`).join('')}
    </div></section>
    <section class="panel assessment-card"><h2>Body Measurements</h2><dl class="stats-list">
      ${['chest', 'waist', 'hip'].map(field => `<div><dt>${metricNames[field][0]}</dt><dd>${measurement(field) ?? '—'} cm</dd></div>`).join('')}
    </dl></section>
    <section class="panel assessment-card"><h2>Log today’s measurements</h2>
      <form data-form="measurements" class="stack"><div class="form-columns">
        ${Object.entries(metricNames).map(([key, [label, unit]]) => `<label>${label} (${unit})<input type="number" name="${key}" min="0" step="any" value="${today?.[key] ?? ''}" data-original="${today?.[key] ?? ''}" inputmode="decimal"></label>`).join('')}
      </div><button class="primary">Save measurements</button></form>
    </section>`;
}

function settings() {
  return header('Settings', '', false) +
    `<section class="panel settings-profile"><span class="profile-avatar" aria-hidden="true">${icon("UserRound")}</span><div><h2>${escape(state.name || 'Your profile')}</h2>
      <p>${measurement('height') !== null ? measurement('height') + ' cm' : ''}${measurement('height') !== null && measurement('weight') !== null ? ' · ' : ''}${measurement('weight') !== null ? measurement('weight') + ' kg' : ''}</p></div></section>
      <h2 class="group-title">Account</h2><section class="panel settings-group">
      <p class="account-email"><strong>Signed in as</strong> ${escape(account.email)}</p>
      <details><summary>${icon("UserRound")} Personal Details</summary><form data-form="profile" class="stack"><label>Display name<input name="name" maxlength="50" value="${escape(state.name)}" autocomplete="given-name"></label>
      <button class="primary">Save settings</button></form></details>
      <button data-info="privacy" type="button">${icon("ShieldCheck")} Security &amp; Privacy <span>›</span></button>
      <button data-info="assistant" type="button">${icon("Sparkles")} Assistant connection <span>›</span></button>
      <button data-logout type="button">Sign out</button>
      </section><h2 class="group-title">Preferences</h2><section class="panel settings-group">
        <label>${icon("Moon")} Dark Mode <input type="checkbox" role="switch" data-theme ${document.documentElement.classList.contains('dark') ? 'checked' : ''}></label>
      </section><h2 class="group-title">Support</h2><section class="panel settings-group">
      <button data-info="help" type="button">${icon("CircleHelp")} Help Center <span>›</span></button>
      <button class="emergency-link" type="button" data-emergency aria-label="SOS emergency help">${icon("CircleAlert")} Emergency help <span>›</span></button>
      </section>`;
}

function plan() {
  return header('Today’s plan', '') +
    `<section class="panel workspace"><h2>Daily habits</h2>${habitChecklist()}</section>
      <section class="panel workspace"><div class="section-head"><h2>Medicines</h2><a href="#medicines">Manage →</a></div>${medicineList()}</section>`;
}

const renderers = { home, chat: () => chatScreen('chat'), symptom: () => chatScreen('symptom'), progress, assessment, settings, photo, medicines, plan, meal: mealPlanner, recovery };

function markup(page) {
  return Object.hasOwn(renderers, page) ? renderers[page]() : journal(page);
}

function preRenderTabs() {
  if (writing || !ready) return;
  for (const name of ['progress', 'assessment']) {
    if (name !== route() && !prerendered.has(name)) prerendered.set(name, markup(name));
  }
}

function render() {
  if (switchingAccount) return;
  pendingRefresh = false;
  const page = route();
  document.body.classList.toggle('auth-page', !account);
  if (!account || recoveryMode) {
    nav.replaceChildren();
    if (failed) {
      main.innerHTML = '<section class="panel auth-panel"><h1>SanaCare couldn’t load</h1><p>Check that the SanaCare server is running.</p><button class="primary" data-retry>Try again</button></section>';
    } else if (account === null) {
      document.title = 'Sign in | SanaCare';
      main.innerHTML = authScreen();
    } else {
      main.innerHTML = '<div class="loading" role="status" aria-label="Loading SanaCare"><span></span><span></span><span></span></div>';
    }
    return;
  }
  document.body.classList.toggle('conversation-page', ['chat', 'symptom', 'photo'].includes(page));
  const selected = ({ chat: 'home', symptom: 'home', photo: 'home', activity: 'progress', meal: 'home', recovery: 'home', plan: 'home' })[page] || page;
  nav.innerHTML = Object.entries(pages).map(([id, label]) =>
    `<a href="#${id}" ${id === selected ? 'aria-current="page"' : ''}>${icon(icons[id])}${label}</a>`
  ).join('');
  if (failed) {
    main.innerHTML = header('SanaCare couldn’t load', 'Check that the SanaCare server is still running.', false) +
      '<button class="primary" data-retry>Try again</button>';
    return;
  }
  if (!ready) {
    main.innerHTML = '<div class="loading" role="status" aria-label="Loading SanaCare"><span></span><span></span><span></span></div>';
    return;
  }
  // Render likely next tabs during idle time. Form controls are always created fresh.
  main.innerHTML = prerendered.get(page) ?? markup(page);
  prerendered.delete(page);
  if ('requestIdleCallback' in window) requestIdleCallback(preRenderTabs);
  if (page === 'chat' || page === 'symptom') scrollConversation();
  document.title = `${pages[page] || tools[page]?.[1] || 'Today’s plan'} | SanaCare`;
}

async function initialize() {
  failed = false;
  render();
  try {
    const current = (await api('/session')).account;
    if (account && current?.tabKey !== account.tabKey) return reloadAccount();
    account = current;
    if (account) {
      await refresh();
      ready = true;
    }
  } catch {
    failed = true;
  }
  render();
}

function addEntry(kind, label, detail = '') {
  return api('/entries', 'POST', { day: localDay(), kind, label, detail });
}

// Leave other unfinished forms alone when changing a list or checking a dose.
function repaintLists() {
  if (['photo', 'chat', 'symptom'].includes(route())) return;
  const drafts = [];
  for (const form of main.querySelectorAll('form[data-form]')) {
    if (form.querySelector('button:disabled')) continue;
    for (const field of form.elements) {
      if (!field.name || field.value === field.defaultValue || field.type === 'file') continue;
      drafts.push([form.dataset.form, field.name, field.value]);
    }
  }
  render();
  for (const [type, name, value] of drafts) {
    const field = main.querySelector(`form[data-form="${type}"]`)?.elements.namedItem(name);
    if (field) field.value = value;
  }
}

// One local write at a time keeps a failed optimistic update from undoing another change.
async function update(action, message, optimistic, undoAction) {
  if (writing) throw new Error('Finishing the previous change. Try again in a moment.');
  writing = true;
  readVersion++;
  prerendered.clear();
  const page = route();
  const previous = state;
  const focus = document.activeElement;
  const changedFocus = focus?.dataset.dose ? `[data-dose="${focus.dataset.dose}"]` : focus?.hasAttribute('data-water') ? '[data-water]' : '';
  try {
    if (optimistic) {
      state = structuredClone(previous);
      optimistic();
      repaintLists();
    }
    let result;
    try {
      result = await action();
    } catch (error) {
      state = previous;
      if (optimistic && route() === page) repaintLists();
      throw error;
    }
    try {
      await refresh();
    } catch {
      lastRefresh = 0;
      notify('Saved. Reconnecting to refresh the dashboard.');
      return;
    }
    if (route() === page && page === 'symptom' && main.querySelector('button:disabled[value=save]')) render();
    else if (route() === page || ['home', 'progress'].includes(route())) repaintLists();
    if (route() === page && changedFocus) main.querySelector(changedFocus)?.focus({ preventScroll: true });
    let undo;
    if (result.undo) undo = () => update(() => api('/undo', 'POST', { token: result.undo }), 'Item restored.');
    else if (undoAction) undo = () => undoAction(result);
    notify(message, undo);
  } finally {
    writing = false;
  }
}

function setDose(id, taken, date = localDay(), undoable = true) {
  const save = () => api(`/medicines/${id}/taken`, 'PUT', { taken, day: date });
  return update(save, taken ? 'Medicine marked as done.' : 'Check-off removed.', () => {
    const medicine = state.medicines.find(item => item.id === Number(id));
    if (medicine && date === localDay()) medicine.taken = Number(taken);
  }, undoable ? () => setDose(id, !taken, date, false) : null);
}

document.addEventListener('click', async event => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.hasAttribute('data-forgot-password')) { recoveryMode = 'forgot'; render(); return; }
  if (button.hasAttribute('data-recovery-back')) { recoveryMode = ''; recoveryToken = ''; render(); return; }
  if (button.hasAttribute('data-auth-toggle')) {
    const email = main.querySelector('input[name="email"]')?.value ?? '';
    createAccount = !createAccount;
    render();
    const input = main.querySelector('input[name="email"]');
    input.value = email;
    input.focus();
    return;
  }
  if (button.hasAttribute('data-chart-date')) {
    chartDate = button.dataset.chartDate;
    for (const day of main.querySelectorAll('[data-chart-date]')) day.setAttribute('aria-pressed', String(day === button));
    main.querySelector('#chart-reading').textContent = button.dataset.reading;
    return;
  }
  if (button.hasAttribute('data-emergency')) document.querySelector('#emergency').showModal();
  if (button.dataset.dismissMedicine) {
    dismissedMedicine = Number(button.dataset.dismissMedicine);
    render();
  }
  if (button.dataset.info) {
    const information = {
      privacy: ['Security & Privacy', 'Your journal, schedule, and measurements are stored in a local SQLite database on this computer. Chat messages and injury photos are sent to OpenAI only when you choose to use AI.'],
      assistant: ['Assistant connection', state.aiEnabled ? 'OpenAI configuration is available. Choose “Use OpenAI” in the assistant to send a request.' : 'Local guide is active. Set OPENAI_API_KEY in .env and restart SanaCare to enable AI replies.'],
      help: ['Help Center', 'Use Assessment to add measurements, Progress to view your journal, and Dr. Sana to organize questions. Open the project README for startup and API instructions.'],
    };
    const [title, description] = information[button.dataset.info];
    document.querySelector('#information-title').textContent = title;
    document.querySelector('#information-text').textContent = description;
    document.querySelector('#information').showModal();
  }
  if (button.hasAttribute('data-retry')) await initialize();
  if (button.dataset.prompt) {
    const field = button.form.elements.message;
    field.value = button.dataset.prompt;
    field.focus();
  }
  try {
    if (button.hasAttribute('data-logout')) {
      button.disabled = true;
      await api('/logout', 'POST');
      reloadAccount(true);
    }
    if (button.hasAttribute('data-water')) {
      button.disabled = true;
      await update(() => addEntry('water', 'Glass of water'), 'Water logged.', () => {
        const day = localDay();
        state.entries.unshift({ kind: 'water', label: 'Glass of water', day });
        adjustDailyCount(day, 'water', 1);
      }, result => update(() => api('/entries/' + result.id, 'DELETE'), 'Water log removed.'));
    }
    if (button.dataset.markMedicine) {
      button.disabled = true;
      await setDose(button.dataset.markMedicine, true);
    }
    if (button.dataset.delete) {
      button.disabled = true;
      const [type, id] = button.dataset.delete.split('/');
      await update(() => api('/' + button.dataset.delete, 'DELETE'), 'Item removed.', () => {
        if (type === 'entries') {
          const removed = state.entries.find(item => item.id === Number(id));
          if (removed) adjustDailyCount(removed.day, removed.kind, -1);
          state.mealPlan = state.mealPlan.filter(item => item.id !== Number(id));
        }
        state[type] = state[type].filter(item => item.id !== Number(id));
      });
    }
    if (button.dataset.logMeal) {
      const item = state.mealPlan.find(meal => meal.id === Number(button.dataset.logMeal));
      if (item) {
        button.disabled = true;
        await update(() => api(`/meal-plan/${item.id}/log`, 'POST'), 'Meal logged.');
      }
    }
    if (button.hasAttribute('data-clear-recovery')) {
      button.disabled = true;
      await update(() => api('/recovery', 'DELETE'), 'Recovery plan cleared.');
    }
  } catch (error) {
    button.disabled = false;
    notify(error.message);
  }
});

document.addEventListener('input', event => {
  if (event.target.name === 'intensity') {
    document.querySelector('#intensity-value').value = `${event.target.value} / 10`;
    event.target.form.elements.includeIntensity.checked = true;
  }
});

document.addEventListener('change', async event => {
  const input = event.target;
  if (input.matches('[data-chart-days], [data-chart-metric]')) {
    const changePeriod = input.hasAttribute('data-chart-days');
    if (changePeriod) chartDays = Number(input.value);
    else chartMetric = input.value;
    main.querySelector('.activity-card').outerHTML = activityChart();
    main.querySelector(changePeriod ? '[data-chart-days]' : '[data-chart-metric]').focus();
  }
  if (input.hasAttribute('data-theme')) {
    document.documentElement.classList.toggle('dark', input.checked);
    try { localStorage.setItem('sanacare-theme', input.checked ? 'dark' : 'light'); } catch {}
  }
  if (input.dataset.dose) {
    input.disabled = true;
    try {
      await setDose(input.dataset.dose, input.checked);
    } catch (error) {
      input.checked = !input.checked;
      notify(error.message);
    } finally {
      input.disabled = false;
    }
  }
  if (input.type === 'file') {
    const file = input.files[0];
    if (!file) return;
    const other = input.name === 'image' ? input.form.elements.camera : input.form.elements.image;
    other.value = '';
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = undefined;
    document.querySelector('#blur').hidden = true;
    const preview = document.querySelector('#preview');
    const placeholder = document.querySelector('#photo-placeholder');
    const analyze = input.form.querySelector('.analyze-button');
    const result = document.querySelector('#result');
    if (result) result.textContent = '';
    preview.hidden = true;
    placeholder.hidden = false;
    analyze.disabled = true;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 5_000_000) {
      input.value = '';
      notify('Choose a JPEG, PNG, or WebP image up to 5 MB.');
      return;
    }
    previewUrl = URL.createObjectURL(file);
    const source = previewUrl;
    const blur = document.querySelector('#blur');
    blur.hidden = true;
    placeholder.hidden = true;
    try {
      const small = await createImageBitmap(file, { resizeWidth: 32, resizeHeight: 24 });
      if (previewUrl !== source) return small.close();
      const canvas = blur.getContext('2d');
      canvas.drawImage(small, 0, 0);
      small.close();
      const pixels = canvas.getImageData(0, 0, 32, 24);
      const hash = encode(pixels.data, 32, 24, 4, 3);
      canvas.putImageData(new ImageData(decode(hash, 32, 24), 32, 24), 0, 0);
      blur.hidden = false;
    } catch {
      // A browser without bitmap resizing can still load the original file.
    }
    if (previewUrl !== source) return;
    preview.src = previewUrl;
    try {
      await preview.decode();
    } catch {
      if (previewUrl !== source) return;
      blur.hidden = true;
      placeholder.hidden = false;
      input.value = '';
      notify('The selected image could not be opened.');
      return;
    }
    if (previewUrl !== source) return;
    blur.hidden = true;
    preview.hidden = false;
    analyze.disabled = false;
  }
});

function readImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('SanaCare could not read this image.'));
    reader.readAsDataURL(file);
  });
}

async function runAssistant(form, values, mode) {
  const message = mode === 'symptom' ? symptomText(values) : String(values.message || '').trim();
  const sendToAI = values.sendToAI === 'on';
  if (mode !== 'photo') {
    if (pendingReplies.has(mode)) return;
    pendingReplies.add(mode);
    const conversation = conversations[mode];
    const time = () => new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(new Date());
    const history = conversation.filter(item => item.share).slice(-8)
      .map(({ role, content }) => ({ role, content: content.slice(0, 3500) }));
    conversation.push({ role: 'user', content: message, share: sendToAI, time: time() });
    document.querySelector('#messages').innerHTML = chatMessages(mode);
    document.querySelector('#typing').textContent = 'Preparing a reply…';
    scrollConversation();
    try {
      const reply = await api('/assistant', 'POST', { mode, message, sendToAI, history: sendToAI ? history : [] });
      conversation.push({ role: 'assistant', content: reply.text, source: reply.source, share: reply.source === 'OpenAI', time: time() });
      if (form.isConnected) form.elements.message.value = '';
    } catch (error) {
      conversation.pop();
      throw error;
    } finally {
      pendingReplies.delete(mode);
      if (route() === mode) {
        document.querySelector('#messages').innerHTML = chatMessages(mode);
        document.querySelector('.send-button').disabled = false;
        document.querySelector('#typing').textContent = '';
        scrollConversation();
      }
    }
    return;
  }
  const result = form.nextElementSibling;
  const file = values.camera?.size ? values.camera : values.image;
  if (!file?.size) throw new Error('Choose a photo to continue.');
  const image = sendToAI ? await readImage(file) : undefined;
  const reply = await api('/assistant', 'POST', { mode, message, sendToAI, image });
  result.innerHTML = `<div class="message"><small>${escape(reply.source)}</small><p>${escape(reply.text)}</p></div>`;
}

function scrollConversation() {
  const area = document.querySelector('.chat-scroll');
  if (area) area.scrollTop = area.scrollHeight;
}

function symptomText(values) {
  return [
    String(values.message || '').trim(),
    values.area && `Body area: ${values.area}`,
    values.duration && `Started: ${values.duration}`,
    values.includeIntensity && `Reported intensity: ${values.intensity} / 10`,
  ].filter(Boolean).join('\n');
}

document.addEventListener('submit', async event => {
  const form = event.target;
  const type = form.dataset.form;
  if (!type) return;
  event.preventDefault();
  const buttons = [...form.querySelectorAll('button')];
  buttons.forEach(button => button.disabled = true);
  const values = Object.fromEntries(new FormData(form));
  if (type === 'password-recovery') {
    const errorBox = form.querySelector('.auth-error');
    try {
      const result = recoveryMode === 'reset'
        ? await api('/reset-password', 'POST', { token: recoveryToken, password: values.password })
        : await api('/forgot-password', 'POST', { email: values.email });
      const changedPassword = recoveryMode === 'reset';
      recoveryMode = ''; recoveryToken = '';
      if (changedPassword && account) { reloadAccount(true); return; }
      render(); notify(result.message);
    } catch (error) { errorBox.textContent = error.message; errorBox.hidden = false; }
    finally { buttons.forEach(button => button.disabled = false); }
    return;
  }
  if (type === 'auth') {
    const errorBox = form.querySelector('.auth-error');
    errorBox.hidden = true;
    form.querySelector('input[name="password"]').value = '';
    try {
      await api(createAccount ? '/register' : '/login', 'POST', values);
      reloadAccount(true);
    } catch (error) {
      errorBox.textContent = error.message;
      errorBox.hidden = false;
      form.querySelector('input[name="password"]').focus();
    } finally {
      buttons.forEach(button => button.disabled = false);
    }
    return;
  }
  try {
    if (type === 'profile') await update(() => api('/profile', 'PATCH', { name: values.name }), 'Settings saved.');
    if (type === 'measurements') {
      const measurements = Object.fromEntries(Object.keys(metricNames).filter(field => form.elements[field].value !== form.elements[field].dataset.original).map(field => [field, values[field] === '' ? null : Number(values[field])]));
      await update(() => api('/measurements', 'PUT', { ...measurements, day: localDay() }), 'Measurements saved.');
    }
    if (type === 'medicine') await update(() => api('/medicines', 'POST', { label: values.label, time: values.time }), 'Medicine added.');
    if (type === 'recovery-plan') await update(() => api('/recovery', 'PUT', values), 'Recovery plan saved.');
    if (type === 'meal-plan') await update(() => addEntry('meal_plan', values.label, values.slot), 'Meal added to your plan.');
    if (type === 'entry') await update(() => addEntry(form.dataset.kind, values.label, values.detail), 'Entry saved.');
    if (type === 'symptom' && event.submitter?.value === 'save') {
      await update(() => addEntry('symptom', 'Symptom note', symptomText(values)), 'Symptom note saved.');
    } else if (['chat', 'symptom', 'photo'].includes(type)) {
      await runAssistant(form, values, type);
    }
  } catch (error) {
    notify(error.message);
  } finally {
    buttons.forEach(button => button.disabled = false);
  }
});

window.addEventListener('hashchange', () => {
  if (location.hash.startsWith('#reset=')) {
    recoveryMode = 'reset';
    recoveryToken = location.hash.slice(7);
    history.replaceState(null, '', location.pathname);
    render();
    return;
  }
  if (!account || switchingAccount) return;
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = undefined;
  navigate(() => {
    render();
    window.scrollTo(0, 0);
    const heading = main.querySelector('h1') || main;
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  });
  revalidate();
});
enableBackPreview(main);
initialize();
