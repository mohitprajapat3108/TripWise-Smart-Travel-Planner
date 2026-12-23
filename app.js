// ---------- Constants and helpers ----------
const CATS = ['Sightseeing','Food','Shopping','Adventure','Transport','Hotel','Other'];
const GROUPS = {Sightseeing:'Activities',Food:'Food',Shopping:'Shopping',Adventure:'Activities',Transport:'Transportation',Hotel:'Accommodation',Other:'Other'};
const CUR = ['INR','USD','EUR','GBP','JPY','AUD','CAD','CHF','CNY','SGD','THB'];
const COUNTRY_CUR = {IN:'INR',US:'USD',GB:'GBP',JP:'JPY',AU:'AUD',CA:'CAD',CH:'CHF',CN:'CNY',SG:'SGD',TH:'THB',FR:'EUR',DE:'EUR',IT:'EUR',ES:'EUR',NL:'EUR',PT:'EUR',GR:'EUR',AT:'EUR',BE:'EUR',IE:'EUR'};
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2,6);
const options = (list, sel) => list.map(x => `<option ${x===sel?'selected':''}>${x}</option>`).join('');
const clock = tz => new Date().toLocaleTimeString('en-IN',{timeZone:tz,hour:'2-digit',minute:'2-digit'});
const money = (n, c) => `${c} ${Number(n).toLocaleString('en-IN',{maximumFractionDigits:2})}`;
const label = code => code===0?'Clear sky':code<=3?'Partly cloudy':code<=48?'Fog':code<=67?'Rain':code<=77?'Snow':code<=82?'Rain showers':code<=86?'Snow showers':'Thunderstorm';
const tone = code => code<=1?'clear':code>=51?'rain':'';

// ---------- Storage (handles corrupted data) ----------
function load(){
  try{
    const d = JSON.parse(localStorage.getItem('tripwise')) || {};
    const trips = Array.isArray(d.trips) ? d.trips.filter(t => t && t.id && t.dest && Array.isArray(t.activities)) : [];
    return {trips, activeId:d.activeId || null, theme:d.theme || 'light'};
  }catch{ return {trips:[], activeId:null, theme:'light'}; }
}

// ---------- Central state ----------
const state = {...load(), view:'dashboard', dest:null, weather:{}, fx:{amount:'',from:'INR',to:'EUR'}, compare:[{},{}], filter:{date:'',cat:''}};
const active = () => state.trips.find(t => t.id === state.activeId);

function save(){
  try{ localStorage.setItem('tripwise', JSON.stringify({trips:state.trips, activeId:state.activeId, theme:state.theme})); }
  catch{ toast('Could not save. Browser storage is full or blocked.'); }
}
function toast(msg){ $('#toast').textContent = msg; setTimeout(() => $('#toast').textContent = '', 3000); }

// ---------- API layer ----------
async function getJSON(url, signal){
  const res = await fetch(url, {signal});
  if(!res.ok) throw new Error(`Request failed (${res.status})`);
  return res.json();
}
const geocode = async (q, signal) => (await getJSON(`https://geocoding-api.open-meteo.com/v1/search?count=6&name=${encodeURIComponent(q)}`, signal)).results || [];
const forecast = (d, signal) => getJSON(`https://api.open-meteo.com/v1/forecast?latitude=${d.latitude}&longitude=${d.longitude}&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m,precipitation_probability&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset&timezone=auto&forecast_days=7`, signal);
const rate = async (from, to) => {
  if(from === to) return {rate:1, date:'same currency'};
  const d = await getJSON(`https://api.frankfurter.dev/v1/latest?base=${from}&symbols=${to}`);
  return {rate:d.rates[to], date:d.date};
};

// ---------- Search: debounce + cancellation ----------
let timer, searchCtl, weatherCtl, found = [];
async function search(){
  const q = $('#search').value.trim(), box = $('#results');
  clearTimeout(timer); searchCtl?.abort();
  if(q.length < 2){ box.innerHTML = q ? '<p>Type at least two characters.</p>' : ''; return; }
  searchCtl = new AbortController();
  box.innerHTML = '<p>Searching destinations…</p>';
  try{
    found = await geocode(q, searchCtl.signal);
    box.innerHTML = found.map((c,i) => `<button type="button" data-action="pick" data-index="${i}">${esc([c.name,c.admin1,c.country].filter(Boolean).join(', '))}</button>`).join('') || '<p>No destinations found.</p>';
  }catch(e){
    if(e.name !== 'AbortError') box.innerHTML = '<p class="error">No response from the destination service. <button type="button" data-action="retrySearch">Retry</button></p>';
  }
}

// ---------- Weather ----------
async function loadWeather(){
  if(!state.dest) return;
  weatherCtl?.abort(); weatherCtl = new AbortController();
  state.weather = {loading:true}; render();
  try{ state.weather = {data: await forecast(state.dest, weatherCtl.signal)}; }
  catch(e){ if(e.name === 'AbortError') return; state.weather = {error:true}; }
  render();
}
function select(dest){
  state.dest = dest; state.view = 'dashboard';
  state.fx.to = COUNTRY_CUR[dest.country_code] || 'USD';
  delete state.fx.result;
  loadWeather();
}

// ---------- Currency ----------
async function convert(){
  const {from, to} = state.fx, amount = Number(state.fx.amount);
  delete state.fx.result;
  state.fx.error = !(amount > 0) ? 'Enter an amount greater than zero.' : from === to ? 'Choose two different currencies.' : '';
  if(state.fx.error) return render();
  state.fx.loading = true; render();
  try{
    const r = await rate(from, to);
    state.fx.result = `${money(amount,from)} = ${money(amount*r.rate,to)}. Rate: ${r.rate}. Updated: ${r.date}`;
  }catch{ state.fx.error = 'Currency conversion failed. Press Convert to retry.'; }
  state.fx.loading = false; render();
}

// ---------- Comparison ----------
async function compareOne(i, q){
  state.compare[i] = {q, loading:true}; render();
  try{
    const [city] = await geocode(q);
    if(!city) state.compare[i] = {q, error:'No destination found.'};
    else{
      const cur = COUNTRY_CUR[city.country_code] || 'USD';
      const [w, r] = await Promise.all([forecast(city), rate('INR', cur).catch(() => null)]);
      state.compare[i] = {q, city, w, cur, r};
    }
  }catch{ state.compare[i] = {q, error:'Could not load this destination.'}; }
  render();
}

// ---------- Views ----------
function destinationView(){
  const d = state.dest, w = state.weather;
  if(!d) return '<section><h2>Where to next?</h2><p>Search for a city above to begin.</p></section>';
  let html = `<section><h1>${esc(d.name)}, ${esc(d.country)}</h1><p>${esc(d.admin1 || '')}. Local time <span data-tz="${esc(d.timezone)}">${clock(d.timezone)}</span> (${esc(d.timezone)}). Coordinates ${d.latitude}, ${d.longitude}. Population ${d.population?.toLocaleString() || 'not available'}.</p><button class="primary" data-action="newTrip">Save as new trip</button></section>`;
  if(w.loading) return html + '<section>Loading weather information…</section>';
  if(w.error) return html + '<section class="error">Weather information could not be loaded. <button data-action="refresh">Retry</button></section>';
  if(!w.data) return html;
  const c = w.data.current, day = w.data.daily;
  return html + `<section class="${tone(c.weather_code)}"><h2>Current weather</h2><div class="temp">${c.temperature_2m}°C</div><p>${label(c.weather_code)}. Wind ${c.wind_speed_10m} km/h. Humidity ${c.relative_humidity_2m}%. Rain chance ${c.precipitation_probability}%.</p><p>Sunrise ${day.sunrise[0].slice(11)}, sunset ${day.sunset[0].slice(11)}</p></section>
  <section><h2>7-day forecast</h2><div class="forecast">${day.time.map((t,i) => `<div class="item ${tone(day.weather_code[i])}"><b>${new Date(t+'T00:00').toLocaleDateString('en-IN',{weekday:'long'})}</b><p>${day.temperature_2m_max[i]}° / ${day.temperature_2m_min[i]}°</p><p>${label(day.weather_code[i])}</p><p>Rain ${day.precipitation_probability_max[i]}%</p></div>`).join('')}</div><small>Weather data by Open-Meteo.com</small></section>`;
}
function currencyView(){
  const f = state.fx;
  return `<section><h2>Currency converter</h2><form id="fxForm" class="row" novalidate><input name="amount" type="number" placeholder="Amount" value="${esc(f.amount)}" aria-label="Amount"><select name="from" aria-label="From">${options(CUR,f.from)}</select><select name="to" aria-label="To">${options(CUR,f.to)}</select><button ${f.loading?'disabled':''}>${f.loading?'Calculating…':'Convert'}</button></form><p class="error">${f.error || ''}</p><p>${f.result || ''}</p></section>`;
}
function tripView(){
  const t = active();
  if(!t) return '<section><h2>Itinerary</h2><p>You have no active trip. Search for a city and save it as a trip, or open a saved one.</p></section>';
  const spent = t.activities.reduce((s,a) => s + a.cost, 0), pct = Math.round(spent / t.budget * 100);
  const days = Math.round((new Date(t.end) - new Date(t.start)) / 864e5) + 1;
  const byCat = t.activities.reduce((o,a) => (o[GROUPS[a.cat]] = (o[GROUPS[a.cat]] || 0) + a.cost, o), {});
  const list = t.activities.filter(a => (!state.filter.date || a.date === state.filter.date) && (!state.filter.cat || a.cat === state.filter.cat)).sort((a,b) => (a.date+a.from).localeCompare(b.date+b.from));
  const dates = [...new Set(list.map(a => a.date))];
  return `<section><h2>Budget for ${esc(t.name)}</h2><p>Total ${money(t.budget,t.currency)}. Spent ${money(spent,t.currency)}. Remaining ${money(t.budget-spent,t.currency)}. Daily average ${money(spent/days,t.currency)}.</p><progress max="100" value="${Math.min(pct,100)}"></progress><p class="${pct>100?'error':''}">${pct}% used</p><p>${Object.entries(byCat).map(([k,v]) => `${k}: ${money(v,t.currency)}`).join('<br>')}</p></section>
  <section><h2>Itinerary (${t.activities.length} activities)</h2><div class="row"><button class="primary" data-action="addActivity">Add activity</button><input type="date" data-filter="date" value="${state.filter.date}" aria-label="Filter by date"><select data-filter="cat" aria-label="Filter by category"><option value="">All categories</option>${options(CATS,state.filter.cat)}</select><button data-action="clearFilter">Clear filters</button></div>
  ${dates.map(d => { const items = list.filter(a => a.date === d); return `<h3>${d}: ${money(items.reduce((s,a) => s+a.cost,0),t.currency)}</h3><div class="grid">${items.map(a => `<article class="item" data-id="${a.id}"><b>${a.from} to ${a.to}: ${esc(a.title)}</b><p>${esc(a.location)} (${a.cat}), ${money(a.cost,t.currency)}</p><details><summary>Details</summary>${esc(a.notes) || 'No notes.'}</details><button data-action="editActivity">Edit</button> <button data-action="deleteActivity">Delete</button></article>`).join('')}</div>`; }).join('') || '<p>No activities to show.</p>'}</section>`;
}
const views = {
  dashboard: () => destinationView() + currencyView() + tripView(),
  itinerary: tripView,
  saved: () => `<section><h2>Saved trips</h2><div class="grid">${state.trips.map(t => `<article class="item" data-id="${t.id}"><h3>${esc(t.name)}</h3><p>${esc(t.dest.name)}, ${t.start} to ${t.end}</p><p>${esc(t.notes)}</p><small>Created ${t.created}</small><br><button data-action="openTrip">Open</button> <button data-action="editTrip">Edit</button> <button data-action="copyTrip">Duplicate</button> <button data-action="deleteTrip">Delete</button></article>`).join('') || '<p>You have not created any trips yet.</p>'}</div></section>`,
  compare: () => `<section><h2>Compare destinations</h2><form id="compareForm" class="row"><input name="a" placeholder="First city" value="${esc(state.compare[0].q)}" required minlength="2"><input name="b" placeholder="Second city" value="${esc(state.compare[1].q)}" required minlength="2"><button>Compare</button></form></section><div class="grid">${state.compare.map((x,i) => {
    if(x.loading) return '<section>Loading…</section>';
    if(x.error) return `<section class="error">${x.error} <button data-action="retryCompare" data-index="${i}">Retry</button></section>`;
    if(!x.city) return '<section>No destination chosen yet.</section>';
    const c = x.w.current, d = x.w.daily, avg = a => (a.reduce((s,n) => s+n,0)/a.length).toFixed(1);
    return `<section><h3>${esc(x.city.name)}, ${esc(x.city.country)}</h3><p>Now: ${c.temperature_2m}°C, ${label(c.weather_code)}</p><p>Rain chance: ${c.precipitation_probability}%</p><p>7-day average: high ${avg(d.temperature_2m_max)}°, low ${avg(d.temperature_2m_min)}°</p><p>${esc(x.city.timezone)}, <span data-tz="${esc(x.city.timezone)}">${clock(x.city.timezone)}</span></p><p>${x.city.latitude}, ${x.city.longitude}</p><p>${x.r ? `INR 1,000 = ${money(1000*x.r.rate,x.cur)}` : 'Exchange rate unavailable.'}</p></section>`;
  }).join('')}</div>`,
  settings: () => '<section><h2>Settings</h2><button data-action="theme">Switch light or dark theme</button> <button data-action="clearAll">Delete all trips</button></section>'
};
function render(){
  document.documentElement.dataset.theme = state.theme;
  $('#main').innerHTML = views[state.view]();
  $('#selected').textContent = state.dest?.name || '';
  $('#busy').hidden = !(state.weather.loading || state.fx.loading || state.compare.some(c => c.loading));
  document.querySelectorAll('[data-view]').forEach(b => b.classList.toggle('active', b.dataset.view === state.view));
}

// ---------- Forms in the modal ----------
const field = (name, text, type, value) => `<label>${text}<input name="${name}" type="${type}" value="${esc(value)}" ${type==='number'?'min="0" step="any"':''}></label>`;
function openForm(kind, item = {}){
  const body = kind === 'trip'
    ? field('name','Trip name','text',item.name) + field('start','Start date','date',item.start) + field('end','End date','date',item.end) + field('budget','Budget','number',item.budget) + `<label>Currency<select name="currency">${options(CUR,item.currency || 'INR')}</select></label>` + field('notes','Notes','text',item.notes)
    : field('title','Title','text',item.title) + field('date','Date','date',item.date || active().start) + field('from','Start time','time',item.from) + field('to','End time','time',item.to) + field('location','Location','text',item.location) + `<label>Category<select name="cat">${options(CATS,item.cat)}</select></label>` + field('cost','Estimated cost','number',item.cost ?? 0) + field('notes','Notes','text',item.notes);
  $('#modal').innerHTML = `<form id="${kind}Form" data-id="${item.id || ''}" novalidate>${body}<p class="error" id="formError"></p><button class="primary">Save ${kind}</button> <button type="button" data-action="close">Cancel</button></form>`;
  $('#modal').showModal();
}
function submitTrip(data, id){
  const old = state.trips.find(t => t.id === id);
  const error = !data.name.trim() ? 'Trip name is required.' : !data.start || !data.end ? 'Both dates are required.' : data.end < data.start ? 'End date cannot be before start date.' : !(data.budget > 0) ? 'Budget must be greater than zero.' : old?.activities.some(a => a.date < data.start || a.date > data.end) ? 'Some activities fall outside these dates. Move or delete them first.' : '';
  if(error) return $('#formError').textContent = error;
  data.budget = Number(data.budget);
  if(old) Object.assign(old, data);
  else{
    const trip = {...data, id:uid(), dest:state.dest, activities:[], created:new Date().toLocaleDateString('en-IN')};
    state.trips.push(trip); state.activeId = trip.id;
  }
  finish('Trip saved.');
}
function submitActivity(data, id){
  const t = active(), cost = Number(data.cost);
  const error = !data.title.trim() ? 'Title is required.' : !data.date || data.date < t.start || data.date > t.end ? `Pick a date from ${t.start} to ${t.end}.` : !data.from || !data.to ? 'Start and end times are required.' : data.to <= data.from ? 'End time must be after start time.' : !data.location.trim() ? 'Location is required.' : data.cost === '' || cost < 0 ? 'Enter a cost of zero or more.' : '';
  if(error) return $('#formError').textContent = error;
  const clash = t.activities.find(a => a.id !== id && a.date === data.date && data.from < a.to && data.to > a.from);
  if(clash && !confirm(`This overlaps with "${clash.title}" (${clash.from} to ${clash.to}). Save anyway?`)) return;
  const activity = {...data, cost, id:id || uid()};
  t.activities = [...t.activities.filter(a => a.id !== id), activity];
  finish('Activity saved.');
}
function finish(msg){ save(); $('#modal').close(); render(); toast(msg); }

// ---------- Events (delegated) ----------
const actions = {
  pick: el => { $('#results').innerHTML = ''; $('#search').value = ''; select(found[el.dataset.index]); },
  retrySearch: () => search(),
  focus: () => $('#search').focus(),
  refresh: () => { loadWeather(); if(state.fx.amount) convert(); },
  theme: () => { state.theme = state.theme === 'dark' ? 'light' : 'dark'; save(); render(); },
  newTrip: () => openForm('trip', {name:`Trip to ${state.dest.name}`}),
  addActivity: () => openForm('activity'),
  editActivity: (el, id) => openForm('activity', active().activities.find(a => a.id === id)),
  deleteActivity: (el, id) => { if(confirm('Delete this activity?')){ active().activities = active().activities.filter(a => a.id !== id); finish('Activity deleted.'); } },
  openTrip: (el, id) => { state.activeId = id; state.filter = {date:'',cat:''}; save(); select(active().dest); },
  editTrip: (el, id) => openForm('trip', state.trips.find(t => t.id === id)),
  copyTrip: (el, id) => { const t = structuredClone(state.trips.find(t => t.id === id)); t.id = uid(); t.name += ' (copy)'; state.trips.push(t); finish('Trip duplicated.'); },
  deleteTrip: (el, id) => { if(confirm('Delete this trip?')){ state.trips = state.trips.filter(t => t.id !== id); finish('Trip deleted.'); } },
  clearFilter: () => { state.filter = {date:'',cat:''}; render(); },
  clearAll: () => { if(confirm('Delete all trips?')){ state.trips = []; finish('All trips deleted.'); } },
  retryCompare: el => compareOne(Number(el.dataset.index), state.compare[el.dataset.index].q),
  close: () => $('#modal').close()
};
document.addEventListener('click', e => {
  const el = e.target.closest('[data-action], [data-view]');
  if(!el) return;
  if(el.dataset.view){ state.view = el.dataset.view; return render(); }
  actions[el.dataset.action](el, el.closest('[data-id]')?.dataset.id);
});
document.addEventListener('submit', e => {
  e.preventDefault();
  const form = e.target, data = Object.fromEntries(new FormData(form));
  if(form.id === 'searchForm') search();
  if(form.id === 'fxForm') convert();
  if(form.id === 'compareForm'){
    if(data.a.trim().length < 2 || data.b.trim().length < 2) return toast('Enter two city names.');
    compareOne(0, data.a.trim()); compareOne(1, data.b.trim());
  }
  if(form.id === 'tripForm') submitTrip(data, form.dataset.id);
  if(form.id === 'activityForm') submitActivity(data, form.dataset.id);
});
document.addEventListener('input', e => {
  if(e.target.id === 'search'){ clearTimeout(timer); searchCtl?.abort(); timer = setTimeout(search, 400); }
  if(e.target.closest('#fxForm')) state.fx[e.target.name] = e.target.value;
});
document.addEventListener('change', e => {
  const key = e.target.dataset.filter;
  if(key){ state.filter[key] = e.target.value; render(); }
});
document.addEventListener('keydown', e => { if(e.key === 'Escape') $('#results').innerHTML = ''; });
setInterval(() => document.querySelectorAll('[data-tz]').forEach(el => el.textContent = clock(el.dataset.tz)), 30000);

// ---------- Start ----------
render();
if(active()){ state.dest = active().dest; loadWeather(); }
