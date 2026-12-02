const main = document.querySelector('#content');
const categoryLabels = {land: 'Terrain', agricultural_land: 'Terrain agricole', guesthouse: 'Maison d’hôtes'};
const statusLabels = {draft:'Brouillon', pending:'En modération', published:'Publiée', refused:'Refusée', withdrawn:'Retirée'};
const choices = {unknown:'Inconnue', yes:'Oui', no:'Non'};
const searchSortLabels = {default:'Plus récentes',price_asc:'Prix croissant',price_desc:'Prix décroissant'};
const tokens = {person:'dev-particulier', pro:'dev-pro', admin:'dev-admin'};
let session;
let signInReturn = '';
function currentOrganization() {
  return session?.mode === 'demo' ? 'org_demo' : session?.account?.organizationId;
}
const prices = new Intl.NumberFormat('fr-TN', {style:'currency', currency:'TND', maximumFractionDigits:3});
let returnToListing;
const returnReasons = {
  SMS_PROOF_EXPIRED:'La vérification SMS a expiré pendant la modération. Vérifie le téléphone puis soumets à nouveau l’annonce.',
  PHONE_CHANGED:'Le numéro a changé. Vérifie-le puis soumets à nouveau l’annonce.',
};
const queueFilters = {status:'pending', category:'', sort:'oldest', q:''};
const submissionDate = new Intl.DateTimeFormat('fr-TN',{dateStyle:'medium',timeStyle:'short',timeZone:'Africa/Tunis'});
let screen = 0;
let communes;
let enrollment;
let submitterRole = 'person';
let journalState = '';

function escape(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[char]));
}
function options(labels, selected = '', blank) {
  return (blank ? `<option value="">${escape(blank)}</option>` : '') + Object.entries(labels).map(([key,label]) =>
    `<option value="${escape(key)}" ${key === selected ? 'selected' : ''}>${escape(label)}</option>`).join('');
}
function route(path, query = {}) {
  const values = new URLSearchParams(Object.entries(query).filter(([, value]) => value !== '' && value != null));
  return values.size ? `${path}?${values}` : path;
}
function randomEventId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
}
async function api(path, {role, method = 'GET', body, etag} = {}) {
  const headers = {Accept:'application/json'};
  if (role && session?.mode === 'demo') headers.Authorization = `Bearer ${tokens[role]}`;
  if (etag) headers['If-Match'] = etag;
  if (method === 'POST') headers['Idempotency-Key'] = randomEventId();
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let response;
  try {
    response = await fetch('/v1' + path, {method, headers, body: body === undefined ? undefined : JSON.stringify(body)});
  } catch {
    throw new Error('Connexion au serveur impossible. Vérifie ta connexion puis réessaie.');
  }
  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error('Le serveur a renvoyé une réponse illisible. Réessaie dans un instant.');
  }
  if (!response.ok) {
    const error = new Error(data.error?.message || 'La demande a échoué.');
    error.code = data.error?.fields?.photo ?? data.error?.code;
    error.status = response.status;
    error.retryAfter = response.headers.get('Retry-After');
    throw error;
  }
  return {data, etag:response.headers.get('ETag')};
}
function feedback(error) {
  const messages = {
    PHOTO_INVALID: 'Choisis une image JPEG ou PNG de 2 Mio maximum.',
    CHALLENGE_SUPERSEDED:'Ce code a été remplacé. Saisis le plus récent.',
    SMS_CODE_EXPIRED:'Ce code a expiré. Demande un nouveau code.',
    SMS_CODE_INVALID:'Le code saisi est incorrect.',
    SMS_CODE_USED:'Ce code a déjà été utilisé. Demande un nouveau code.',
    SMS_ATTEMPTS_EXHAUSTED:'Nombre d’essais atteint. Demande un nouveau code.',
    SMS_RATE_LIMIT:'Trop de demandes de code. Réessaie après le délai indiqué.',
    SMS_SERVICE_UNAVAILABLE:'Le service de vérification est indisponible. Réessaie plus tard.',
    UNAUTHENTICATED:'Connecte-toi pour accéder à cet espace.',
    FORBIDDEN:'Ce compte n’a pas accès à cet espace.',
    PHONE_VERIFICATION_REQUIRED:'Vérifie le téléphone avant de continuer.',
    STALE_VERSION:'Cette annonce a changé. Recharge sa fiche avant de continuer.'
  };
  if (error.retryAfter && /^\d+$/.test(error.retryAfter)) {
    return `${messages[error.code] || error.message} Délai restant : ${error.retryAfter} s.`;
  }
  return messages[error.code] || error.message;
}
function action(form, handler) {
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const status = form.querySelector('[role="alert"]');
    const buttons = [...form.querySelectorAll('button')];
    if (status) status.textContent = '';
    buttons.forEach(button => button.disabled = true);
    try { await handler(new FormData(form), event.submitter); }
    catch (error) { if (status) {status.textContent = feedback(error); status.focus();} }
    finally { buttons.forEach(button => button.disabled = false); }
  });
}
function notice() {
  return '<p class="error" role="alert" tabindex="-1"></p>';
}
function setView(html, focus = true) {
  main.innerHTML = html;
  if (focus) main.querySelector('h1')?.focus();
}
function hero(title, copy = '') {
  return `<section class="hero"><h1 tabindex="-1">${escape(title)}</h1>${copy ? `<p>${escape(copy)}</p>` : ''}</section>`;
}
async function communeList() {
  if (!communes) communes = (await api('/communes?limit=100')).data.items;
  return Object.fromEntries(communes.map(item => [item.id, `${item.name} · ${item.governorate}`]));
}
function image(item, detail = false) {
  const url = item.photos?.[0];
  if (typeof url !== 'string' || !/^https?:\/\/|^\/(?!\/)/i.test(url)) return '';
  return `<img ${detail ? 'class="photo"' : ''} src="${escape(url)}" alt="">`;
}
async function showPrivatePhoto(item, role) {
  const target = main.querySelector('[data-private-photo]');
  const url = item.photos?.[0];
  if (!target || !url) return;
  try {
    const headers = session?.mode === 'demo' ? {Authorization:`Bearer ${tokens[role]}`} : {};
    const response = await fetch(url, {headers});
    if (!response.ok) throw new Error();
    const source = URL.createObjectURL(await response.blob());
    const photo = document.createElement('img');
    photo.className = 'photo';
    photo.alt = 'Photo de couverture';
    photo.onload = () => URL.revokeObjectURL(source);
    photo.onerror = () => {
      URL.revokeObjectURL(source);
      target.textContent = 'Photo indisponible.';
    };
    photo.src = source;
    target.replaceChildren(photo);
  } catch {
    target.textContent = 'Photo indisponible.';
  }
}
function encodePhoto(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = () => reject(new Error('Impossible de lire la photo.'));
    reader.readAsDataURL(file);
  });
}
function locationText(item) {
  return item.commune?.name || 'Commune à renseigner';
}
function price(item) {
  return item.priceMillimes == null ? '' : prices.format(item.priceMillimes / 1000);
}
function details(item) {
  const values = item.attributes || {};
  if (item.category === 'guesthouse') return [values.rooms != null && `${values.rooms} chambres`, values.guestCapacity != null && `${values.guestCapacity} personnes`, values.amenities?.join(', ')].filter(Boolean).join(' · ');
  return [values.areaM2 != null && `${values.areaM2} m²`, values.usage || values.farmingType, values.buildability && `Constructibilité : ${choices[values.buildability]}`, values.irrigation && `Irrigation : ${choices[values.irrigation]}`].filter(Boolean).join(' · ');
}
function searchFilters(query, labels) {
  const values = new URLSearchParams();
  const commune = query.get('communeId');
  const category = query.get('category');
  const sort = query.get('sort');
  if (commune && Object.hasOwn(labels,commune)) values.set('communeId',commune);
  if (category && Object.hasOwn(categoryLabels,category)) values.set('category',category);
  if (['price_asc','price_desc'].includes(sort)) values.set('sort',sort);

  for (const key of ['max','minAreaM2']) {
    const raw = query.get(key);
    const value = Number(raw);
    if (raw?.trim() && Number.isFinite(value) && value >= 0
      && (key !== 'max' || Number.isSafeInteger(Math.round(value * 1000)))) {
      values.set(key,String(value));
    }
  }
  if (category === 'agricultural_land') {
    const irrigation = query.get('irrigation');
    if (irrigation && Object.hasOwn(choices,irrigation)) values.set('irrigation',irrigation);
  }
  if (category === 'guesthouse') {
    const capacity = Number(query.get('minGuestCapacity'));
    if (Number.isSafeInteger(capacity) && capacity > 0) values.set('minGuestCapacity',String(capacity));
  }
  return values;
}
function bindSavedSearches(labels, appliedFilters) {
  const panel = main.querySelector('#saved-searches');
  const list = panel.querySelector('ul');
  const empty = panel.querySelector('[data-empty]');
  const status = main.querySelector('#saved-search-status');
  const key = 'tunisie-immobilier.saved-searches';

  function read() {
    try {
      const entries = JSON.parse(localStorage.getItem(key) ?? '[]');
      if (!Array.isArray(entries)) return [];
      return [...new Set(entries.filter(entry => typeof entry === 'string').map(entry =>
        searchFilters(new URLSearchParams(entry),labels).toString()))];
    } catch { return []; }
  }

  function render(entries) {
    empty.hidden = entries.length > 0;
    list.innerHTML = entries.map((entry,index) => {
      const filters = new URLSearchParams(entry);
      const maximum = filters.get('max');
      const surface = filters.get('minAreaM2');
      const capacity = filters.get('minGuestCapacity');
      const irrigation = choices[filters.get('irrigation')];
      const summary = [
        categoryLabels[filters.get('category')],
        labels[filters.get('communeId')],
        maximum !== null && `Jusqu’à ${price({priceMillimes:Number(maximum)*1000})}`,
        surface !== null && `${surface} m² minimum`,
        capacity !== null && `${capacity} personnes minimum`,
        irrigation && `Irrigation ${irrigation.toLowerCase()}`,
        searchSortLabels[filters.get('sort')],
      ].filter(Boolean).join(' · ') || 'Toutes les annonces';
      const href = entry ? '#recherche?' + entry : '#recherche';
      return `<li><div class="row"><a href="${escape(href)}">${escape(summary)}</a>
        <button type="button" class="secondary" data-remove="${index}" aria-label="Supprimer la recherche ${escape(summary)}">Supprimer</button></div></li>`;
    }).join('');
    list.querySelectorAll('[data-remove]').forEach((button,index) => {
      button.onclick = () => {
        if (write(read().filter(entry => entry !== entries[index]),'Recherche supprimée.')) {
          (list.querySelectorAll('button')[index] ?? panel.querySelector('summary')).focus();
        }
      };
    });
  }

  function write(entries, message) {
    try {
      localStorage.setItem(key,JSON.stringify(entries));
      render(entries);
      status.textContent = message;
      return true;
    } catch {
      status.textContent = 'Ce navigateur ne permet pas de modifier les recherches enregistrées.';
      return false;
    }
  }

  main.querySelector('#save-search').onclick = () => {
    const entry = appliedFilters().toString();
    const entries = read();
    panel.open = true;
    if (entries.includes(entry)) status.textContent = 'Cette recherche est déjà enregistrée.';
    else write([entry,...entries],'Recherche enregistrée.');
  };
  render(read());
}
function listingCard(item, searchId, filters) {
  const path = `#fiche/${encodeURIComponent(item.id)}${searchId ? "/" + searchId : ""}`;
  const href = route(path,Object.fromEntries(filters));
  return `<article class="card">${image(item)}<p class="pill">${escape(categoryLabels[item.category])}</p><h2>${escape(item.title)}</h2><p><strong>${escape(price(item))}</strong> · ${escape(locationText(item))}</p><p class="muted">${escape(details(item))}</p><a class="button secondary" data-listing-id="${escape(item.id)}" href="${escape(href)}" aria-label="Voir la fiche de ${escape(item.title)}">Voir la fiche</a></article>`;
}
async function search(query) {
  const scope = screen;
  const labels = await communeList();
  if (scope !== screen) return;
  let searchState = searchFilters(query,labels);
  setView(`${hero('Trouvez votre bien en Tunisie', 'Terrains, terrains agricoles et maisons d’hôtes.')}
    <form class="panel" id="search"><div class="grid">
      <label>Commune<select name="communeId">${options(labels, searchState.get('communeId'), 'Toutes les communes')}</select></label>
      <label>Catégorie<select name="category">${options(categoryLabels, searchState.get('category'), 'Toutes les catégories')}</select></label>
      <label>Prix maximum en DT<input name="max" type="number" min="0" step=".001" value="${escape(searchState.get('max'))}"></label>
      <label>Surface minimale en m²<input name="minAreaM2" type="number" min="0" step="any" value="${escape(searchState.get('minAreaM2'))}"></label>
      <label data-filter="agricultural_land">Irrigation<select name="irrigation">${options(choices, searchState.get('irrigation'), 'Indifférente')}</select></label>
      <label data-filter="guesthouse">Capacité minimale<input name="minGuestCapacity" type="number" min="1" value="${escape(searchState.get('minGuestCapacity'))}"></label>
      <label>Tri<select name="sort">${options(searchSortLabels, searchState.get('sort'))}</select></label>
    </div>${notice()}<div class="row"><button>Rechercher</button><button type="button" class="secondary" id="reset">Effacer les filtres</button></div></form>
    <details class="panel" id="saved-searches"><summary>Recherches enregistrées</summary>
      <p data-empty>Aucune recherche enregistrée dans ce navigateur.</p><ul></ul>
    </details>
    <div class="row"><h2 id="search-results-title" tabindex="-1">Résultats de recherche</h2>
      <button type="button" class="secondary" id="save-search">Enregistrer cette recherche</button></div>
    <p id="saved-search-status" role="status"></p>
    <p id="result-count" role="status"></p><div id="results" class="grid"></div>
    <p id="search-error" class="error" role="alert"></p>
    <p><button class="secondary" id="retry-search" hidden>Réessayer la recherche</button>
    <button class="secondary" id="more" hidden>Charger les suivantes</button></p>`);
  bindSavedSearches(labels, () => searchState);
  const form = main.querySelector('#search');
  const more = main.querySelector('#more');
  const results = main.querySelector('#results');
  const resultTitle = main.querySelector('#search-results-title');
  const resultCount = main.querySelector('#result-count');
  const errorMessage = main.querySelector('#search-error');
  const retry = main.querySelector('#retry-search');
  const focusOnReturn = returnToListing;
  returnToListing = undefined;
  let retryAppend = false;
  let cursor;
  let searchId;
  let request = 0;
  function showFilters() {
    form.querySelectorAll('[data-filter]').forEach(label => {
      label.hidden = label.dataset.filter !== form.elements.category.value;
      label.querySelector('input,select').disabled = label.hidden;
    });
  }
  async function load(append = false) {
    const latest = ++request;
    const params = Object.fromEntries(searchState);
    const {max, sort, ...filters} = params;
    const measuredId = searchId;
    const previousFocus = document.activeElement;
    more.hidden = true;
    retry.hidden = true;
    errorMessage.textContent = '';
    if (!append) {
      cursor = null;
      results.replaceChildren();
    }
    resultCount.textContent = 'Chargement des annonces…';
    try {
      const {data} = await api(route('/listings', {...filters, searchId:measuredId, platform:measuredId ? 'web' : '', sort:sort === 'default' ? '' : sort, maxPriceMillimes:max ? Math.round(Number(max)*1000) : '', cursor:append ? cursor : ''}));
      if (latest !== request || scope !== screen) return;
      cursor = data.nextCursor;
      const html = data.items.map(item => listingCard(item, measuredId, searchState)).join('');
      if (append) results.insertAdjacentHTML('beforeend', html);
      else results.innerHTML = html || '<p>Aucune annonce ne correspond aux filtres.</p>';
      const count = results.querySelectorAll('article').length;
      resultCount.textContent = `${count} annonce${count === 1 ? '' : 's'} affichée${count === 1 ? '' : 's'}`;
      more.hidden = !cursor;
      if (focusOnReturn && latest === 1 && document.activeElement === previousFocus) {
        const card = [...results.querySelectorAll('[data-listing-id]')].find(link => link.dataset.listingId === focusOnReturn);
        (card ?? resultTitle).focus();
      } else if (document.activeElement === document.body && (previousFocus === retry || previousFocus === more)) {
        resultTitle.focus();
      }
    } catch (error) {
      if (latest !== request || scope !== screen) return;
      resultCount.textContent = '';
      errorMessage.textContent = feedback(error);
      retryAppend = append;
      retry.textContent = append ? 'Réessayer de charger la suite' : 'Réessayer la recherche';
      retry.hidden = false;
      if ([previousFocus,document.body].includes(document.activeElement)) retry.focus();
    }
  }
  form.elements.category.onchange = showFilters;
  showFilters();
  action(form, async data => {
    searchState = searchFilters(new URLSearchParams(data),labels);
    const link = route('#recherche',Object.fromEntries(searchState));
    if (location.hash !== link) history.pushState(null,'',link);
    searchId = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2,'0')).join('');
    await load();
  });
  main.querySelector('#reset').onclick = () => {
    for (const name of ['communeId','category','max','minAreaM2','irrigation','minGuestCapacity']) form.elements[name].value = '';
    form.elements.sort.value = 'default';
    showFilters();
    form.requestSubmit();
  };
  more.onclick = () => load(true);
  retry.onclick = () => load(retryAppend);
  await load();
}
function listingPresentation(item, photo) {
  const place = escape(locationText(item));
  const map = item.map;
  const hasMap = map?.precision === 'commune' && Number.isFinite(map.latitude) && Number.isFinite(map.longitude);
  const external = hasMap ? route('https://www.openstreetmap.org/', {mlat:map.latitude, mlon:map.longitude})
    + `#map=13/${map.latitude}/${map.longitude}` : '';
  return `<p class="pill">${escape(categoryLabels[item.category])}</p><p><strong>${escape(price(item))}</strong> · ${place}</p>${photo}
    <h2>Caractéristiques</h2><p>${escape(details(item))}</p><p>${escape(item.description)}</p>
    <h2>Localisation</h2><p>${place}${item.commune ? ' · Localisation approximative à la commune' : ''}</p>
    <div class="map" data-listing-map>${hasMap ? `<div data-map-embed></div>
      <div class="row"><button type="button" data-load-map aria-expanded="false">Afficher la carte</button>
      <a href="${escape(external)}" target="_blank" rel="noopener noreferrer">Ouvrir la carte dans OpenStreetMap (nouvel onglet)</a></div>`
      : '<p>Carte indisponible pour cette commune.</p>'}</div>`;
}
function bindListingMap(map) {
  const container = main.querySelector('[data-listing-map]');
  const button = container?.querySelector('[data-load-map]');
  if (!button) return;
  const embed = container.querySelector('[data-map-embed]');
  button.onclick = () => {
    const expanded = button.getAttribute('aria-expanded') === 'true';
    button.setAttribute('aria-expanded',String(!expanded));
    button.textContent = expanded ? 'Afficher la carte' : 'Masquer la carte';
    if (expanded) {
      embed.replaceChildren();
      return;
    }
    const {latitude: lat, longitude: lon} = map;
    const bbox = [lon-.035,lat-.025,lon+.035,lat+.025].join(',');
    const source = route('https://www.openstreetmap.org/export/embed.html', {bbox, layer:'mapnik', marker:`${lat},${lon}`});
    embed.innerHTML = `<iframe title="Carte de la commune" referrerpolicy="no-referrer" src="${escape(source)}"></iframe>`;
  };
}
const favoritesKey = 'tunisie-immobilier.favorites';

function readFavorites() {
  try {
    const entries = JSON.parse(localStorage.getItem(favoritesKey) ?? '[]');
    if (!Array.isArray(entries)) return [];
    return entries.filter(entry => typeof entry?.id === 'string' && entry.id && typeof entry.title === 'string');
  } catch { return []; }
}

function showFavorites() {
  setView(`<section class="panel">
    <h1 tabindex="-1">Annonces favorites</h1>
    <p id="favorites-status" role="status"></p><ul id="favorites-list"></ul>
    <p><a href="#recherche">Rechercher des annonces</a></p>
  </section>`);
  const heading = main.querySelector('h1');
  const list = main.querySelector('#favorites-list');
  const status = main.querySelector('#favorites-status');
  function render(entries) {
    list.innerHTML = entries.map(({id,title}) => `<li><div class="row"><a href="#fiche/${encodeURIComponent(id)}?from=favorites">${escape(title)}</a>
      <button type="button" class="secondary" aria-label="Retirer des favoris : ${escape(title)}">Retirer</button></div></li>`).join('');
    list.hidden = entries.length === 0;
    status.textContent = entries.length ? '' : 'Aucune annonce favorite dans ce navigateur.';
    list.querySelectorAll('button').forEach((button,index) => {
      button.onclick = () => {
        const updated = readFavorites().filter(entry => entry.id !== entries[index].id);
        try {
          localStorage.setItem(favoritesKey,JSON.stringify(updated));
        } catch {
          status.textContent = 'Ce navigateur ne permet pas de modifier les favoris.';
          return;
        }
        render(updated);
        if (updated.length) status.textContent = 'Annonce retirée des favoris.';
        (list.querySelectorAll('button')[index] ?? heading).focus();
      };
    });
  }
  render(readFavorites());
}

async function publicDetail(id, searchId, query) {
  const scope = screen;
  const fromFavorites = query.get('from') === 'favorites';
  const returnLink = fromFavorites ? '#favoris' : route('#recherche',Object.fromEntries(query));
  const returnLabel = fromFavorites ? 'Retour aux favoris' : 'Retour aux résultats';
  let item;
  try {
    ({data:item} = await api(route(`/listings/${encodeURIComponent(id)}`,{searchId,webViewId:randomEventId()})));
  } catch (error) {
    if (error.status !== 404) throw error;
    if (scope === screen) setView(`<section class="panel"><h1 tabindex="-1">Annonce indisponible</h1>
      <p>Cette annonce n’est plus accessible publiquement.</p>
      <p><a href="${escape(returnLink)}">← ${returnLabel}</a></p></section>`);
    return;
  }
  if (scope !== screen) return;
  setView(`<article class="panel"><p><a id="return-to-results" href="${escape(returnLink)}">← ${returnLabel}</a></p>
    <h1 tabindex="-1">${escape(item.title)}</h1>
    <p><button type="button" id="favorite-toggle" class="secondary"></button></p><p id="favorite-status" role="status"></p>
    ${listingPresentation(item,image(item,true))}</article>`);
  bindListingMap(item.map);
  if (!fromFavorites) {
    main.querySelector('#return-to-results').addEventListener('click', () => { returnToListing = id; });
  }
  const favorite = main.querySelector('#favorite-toggle');
  const status = main.querySelector('#favorite-status');
  function updateButton(saved) {
    favorite.textContent = saved ? 'Retirer des favoris' : 'Ajouter aux favoris';
  }
  updateButton(readFavorites().some(entry => entry.id === item.id));
  favorite.onclick = () => {
    const entries = readFavorites();
    const saved = entries.some(entry => entry.id === item.id);
    const updated = saved ? entries.filter(entry => entry.id !== item.id) : [{id:item.id,title:item.title},...entries];
    try {
      localStorage.setItem(favoritesKey,JSON.stringify(updated));
    } catch {
      status.textContent = 'Ce navigateur ne permet pas de modifier les favoris.';
      return;
    }
    updateButton(!saved);
    status.textContent = saved ? 'Annonce retirée des favoris.' : 'Annonce ajoutée aux favoris.';
  };
}
function field(name, label, value = '', type = 'text', rules = '') {
  return `<label>${label}<input name="${name}" type="${type}" value="${escape(value)}" ${rules}></label>`;
}
function pick(name, label, labels, selected, blank) {
  return `<label>${label}<select name="${name}" required>${options(labels, selected, blank)}</select></label>`;
}
function dataFields(item, labels) {
  const values = item.attributes || {};
  const area = field('areaM2','Surface en m²',values.areaM2,'number','min="0.01" step=".01" required');
  const land = area + field('usage','Usage',values.usage,'text','required') + pick('buildability','Constructibilité',choices,values.buildability);
  const agricultural = field('area','Surface',values.areaM2,'number','min="0.01" step=".01" required') + pick('unit','Unité de surface',{m2:'m²',ha:'ha'}, 'm2') + field('farmingType','Type d’exploitation',values.farmingType,'text','required') + pick('irrigation','Irrigation',choices,values.irrigation);
  const guesthouse = field('rooms','Chambres',values.rooms,'number','min="1" required') + field('guestCapacity','Capacité d’accueil',values.guestCapacity,'number','min="1" required') + field('amenities','Équipements séparés par des virgules',values.amenities?.join(', '));
  return `<div class="grid">${field('title','Titre',item.title,'text','required')}${field('price','Prix en DT',item.priceMillimes == null ? '' : item.priceMillimes / 1000,'number','min="0.001" step=".001" required')}${pick('communeId','Commune',labels,item.commune?.id,'Choisir une commune')}${({land, agricultural_land:agricultural, guesthouse})[item.category]}</div><label>Description<textarea name="description" required>${escape(item.description)}</textarea></label>`;
}
function businessData(data, category) {
  const attributes = {
    land: () => ({areaM2:Number(data.get('areaM2')), usage:data.get('usage').trim(), buildability:data.get('buildability')}),
    agricultural_land: () => ({[data.get('unit') === 'ha' ? 'areaHectares' : 'areaM2']:Number(data.get('area')), farmingType:data.get('farmingType').trim(), irrigation:data.get('irrigation')}),
    guesthouse: () => ({rooms:Number(data.get('rooms')), guestCapacity:Number(data.get('guestCapacity')), amenities:[...new Set(data.get('amenities').split(',').map(value => value.trim()).filter(Boolean))]})
  };
  return {title:data.get('title').trim(), description:data.get('description').trim(), priceMillimes:Math.round(Number(data.get('price'))*1000), communeId:data.get('communeId'), attributes:attributes[category]()};
}
function ownerRole(kind) {
  return kind === 'pro' ? 'pro' : 'person';
}
function ownerHome(role) {
  return role === 'pro' ? '#espace-pro' : '#mes-annonces';
}
async function ownerRecord(id, role) {
  return api(`/me/listings/${encodeURIComponent(id)}`, {role});
}
function depositPanel(title, body) {
  setView(`<section class="panel"><h1 tabindex="-1">${escape(title)}</h1>${body}</section>`);
}
async function startDeposit() {
  const roles = currentOrganization() ? pick('role','Déposer en tant que',{person:'Particulier',pro:'Professionnel'}, submitterRole) : '';
  depositPanel('Déposer une annonce', `<form id="deposit">${roles}${pick('category','Catégorie',categoryLabels,'land')}${notice()}<button>Continuer</button></form>`);
  action(main.querySelector('form'), async data => {
    const role = ownerRole(data.get('role'));
    const body = {category:data.get('category')};
    if (role === 'pro') body.organizationId = currentOrganization();
    const record = await api('/me/listings',{role, method:'POST', body});
    enrollment = {id:record.data.id, role};
    location.hash = `#modifier/${role}/${encodeURIComponent(record.data.id)}`;
  });
}
async function editDeposit(role, id, modifyPhone = false) {
  const scope = screen;
  const [record, labels] = await Promise.all([ownerRecord(id, role), communeList()]);
  if (scope !== screen) return;
  const item = record.data;
  if (modifyPhone || ['published','pending'].includes(item.status)) {
    phoneStep(record, role);
    return;
  }
  depositPanel('Informations de l’annonce', `<p class="pill">${escape(categoryLabels[item.category])}</p><form>${dataFields(item, labels)}<label>Photo de couverture (JPEG ou PNG, 2 Mio maximum)<input name="photo" type="file" accept="image/jpeg,image/png"></label>${item.photos?.length ? '<div data-private-photo></div><label><input type="checkbox" name="removePhoto"> Supprimer la photo actuelle</label>' : ''}${notice()}<button>Continuer</button></form>`);
  void showPrivatePhoto(item, role);
  action(main.querySelector('form'), async data => {
    const body = businessData(data, item.category);
    const file = data.get('photo');
    if (file?.name) {
      if (file.size > 2 * 1024 * 1024) throw new Error('Choisis une image de 2 Mio maximum.');
      body.photo = await encodePhoto(file);
    } else if (data.has('removePhoto')) body.photo = null;
    const updated = await api(`/me/listings/${encodeURIComponent(id)}`, {method:'PATCH', role, etag:record.etag, body});
    if (scope === screen) phoneStep(updated,role);
  });
}
function phoneStep(record, role, phone = '') {
  const scope = screen;
  const id = encodeURIComponent(record.data.id);
  const base = `/me/listings/${id}`;
  const willWithdraw = ['published','pending'].includes(record.data.status);
  depositPanel('Vérifier le téléphone', `${willWithdraw ? '<p>Enregistrer un nouveau numéro retire temporairement l’annonce. Vérifie-le, puis soumets à nouveau l’annonce.</p>' : ''}
    ${record.data.phone?.masked ? `<p>Numéro enregistré : ${escape(record.data.phone.masked)}</p>` : ''}
    <form>${field('phone','Téléphone (+216)',phone,'tel','inputmode="numeric" pattern="[0-9]{8}" placeholder="8 chiffres" required')}${notice()}<button>Recevoir le code</button></form>
    ${record.data.phone?.verified && !willWithdraw ? '<p><button class="secondary" id="keep-phone">Continuer avec le numéro vérifié</button></p>' : ''}`);
  const keep = main.querySelector('#keep-phone');
  if (keep) keep.onclick = () => previewStep(record, role);
  action(main.querySelector('form'), async data => {
    const number = data.get('phone');
    const updated = await api(`${base}/phone`, {method:'PUT', role, etag:record.etag, body:{phone:`+216${number}`}});
    if (scope !== screen) return;
    if (updated.data.status === record.data.status && willWithdraw) {
      phoneStep(updated,role);
      main.querySelector('[role="alert"]').textContent = 'Ce numéro est déjà associé à l’annonce.';
      return;
    }
    try { await sendChallenge(updated,role); }
    catch (error) {
      if (scope !== screen) return;
      phoneStep(updated,role,number);
      const status = main.querySelector('[role="alert"]');
      status.textContent = feedback(error);
      status.focus();
    }
  });
}
async function sendChallenge(record, role) {
  const scope = screen;
  const base = `/me/listings/${encodeURIComponent(record.data.id)}`;
  const {data:challenge} = await api(`${base}/sms-challenges`,{method:'POST', role, etag:record.etag});
  const current = await ownerRecord(record.data.id,role);
  if (scope === screen) codeStep(current,challenge,role);
}
function codeStep(record, challenge, role) {
  const scope = screen;
  const base = `/me/listings/${encodeURIComponent(record.data.id)}`;
  depositPanel('Vérifier le code SMS', `<p>Numéro : ${escape(challenge.maskedPhone)}</p><p class="muted">Démonstration · code 123456</p>
  <form>${field('code','Code SMS','','text','inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" required')}${notice()}<div class="row"><button>Vérifier</button><button type="button" class="secondary" id="resend">Renvoyer le code</button><button type="button" class="secondary" id="edit-phone">Modifier le numéro</button></div></form>`);
  const form = main.querySelector('form');
  const resend = main.querySelector('#resend');
  resend.onclick = async () => {
    const status = form.querySelector('[role="alert"]');
    const seconds = Math.ceil((new Date(challenge.resendAt).getTime() - Date.now())/1000);
    if (seconds > 0) { status.textContent = `Tu peux demander un nouveau code dans ${seconds} s.`; return; }
    resend.disabled = true;
    try { await sendChallenge(await ownerRecord(record.data.id,role),role); }
    catch (error) { status.textContent = feedback(error); }
    finally { resend.disabled = false; }
  };
  main.querySelector('#edit-phone').onclick = () => phoneStep(record,role);
  action(form, async data => {
    const current = await ownerRecord(record.data.id,role);
    const verified = await api(`${base}/sms-challenges/${encodeURIComponent(challenge.challengeId)}/verify`, {method:'POST', role, etag:current.etag, body:{code:data.get('code')}});
    if (scope === screen) previewStep(verified.etag ? verified : await ownerRecord(record.data.id,role), role);
  });
}
function previewStep(record, role) {
  const scope = screen;
  const item = record.data;
  depositPanel('Aperçu de l’annonce', `<h2>${escape(item.title)}</h2><p>${escape(categoryLabels[item.category])} · ${escape(locationText(item))} · ${escape(price(item))}</p><p>${escape(details(item))}</p><p>${escape(item.description)}</p><div data-private-photo></div><p class="pill">Numéro vérifié</p><form>${notice()}<button>Soumettre à la modération</button></form>`);
  void showPrivatePhoto(item, role);
  action(main.querySelector('form'), async () => {
    await api(`/me/listings/${encodeURIComponent(item.id)}/submit`, {method:'POST', role, etag:record.etag});
    if (scope !== screen) return;
    enrollment = null;
    depositPanel('Annonce en modération', `<p>Tu peux suivre la décision depuis ton espace.</p><a class="button" href="${ownerHome(role)}">Consulter mes annonces</a>`);
  });
}
async function ownerList(role) {
  const scope = screen;
  const title = role === 'pro' ? 'Espace professionnel' : 'Mes annonces';
  const organizationLabel = session.mode === 'demo' ? 'Organisation de démonstration' : 'Organisation ' + currentOrganization();
  setView(`${hero(title, role === 'pro' ? organizationLabel : '')}<form class="panel"><div class="row"><a class="button" id="new-listing" href="#deposer">Nouvelle annonce</a><label>État<select name="status">${options(statusLabels,'','Tous les états')}</select></label></div>${notice()}</form><div id="owners"></div><button id="owner-more" class="secondary" hidden>Charger les suivantes</button>`);
  const form = main.querySelector('form');
  const more = main.querySelector('#owner-more');
  let cursor;
  let request = 0;
  async function load(append = false) {
    const latest = ++request;
    const {data} = await api(route('/me/listings',{organizationId:role === 'pro' ? currentOrganization() : '', status:form.elements.status.value, cursor:append ? cursor : ''}),{role});
    if (scope !== screen || latest !== request) return;
    cursor = data.nextCursor;
    more.hidden = !cursor;
    const html = data.items.map(item => {
      const writable = ['draft','refused','withdrawn'].includes(item.status);
      const active = ['pending','published'].includes(item.status);
      const id = encodeURIComponent(item.id);
      return `<article class="panel"><p class="pill">${escape(statusLabels[item.status])}</p><h2>${escape(item.title || 'Annonce sans titre')}</h2>${item.status === 'refused' && item.lastRefusalReason ? `<p>Motif du refus : ${escape(item.lastRefusalReason)}</p>` : ''}${item.returnReason ? `<p>${escape(Object.hasOwn(returnReasons,item.returnReason) ? returnReasons[item.returnReason] : item.returnReason)}</p>` : ''}
        <div class="row"><a class="button secondary" href="#historique/${role}/${id}">Voir l’historique</a>${writable ? `<a class="button" href="#modifier/${role}/${id}">${item.status === 'refused' ? 'Corriger cette annonce' : 'Reprendre le dépôt'}</a>` : ''}
        ${active ? `<a class="button secondary" href="#telephone/${role}/${id}">Modifier le téléphone</a><form data-withdraw="${id}">${notice()}<button class="secondary">Retirer</button></form>` : ''}</div></article>`;
    }).join('');
    const results = main.querySelector('#owners');
    if (append) results.insertAdjacentHTML('beforeend',html);
    else results.innerHTML = html || '<p>Aucune annonce dans cet état.</p>';
    results.querySelectorAll('form[data-withdraw]:not([data-bound])').forEach(itemForm => {
      itemForm.dataset.bound = 'true';
      action(itemForm, async () => {
        if (!window.confirm('Retirer cette annonce ?')) return;
        const id = decodeURIComponent(itemForm.dataset.withdraw);
        const current = await ownerRecord(id,role);
        await api(`/me/listings/${encodeURIComponent(id)}/withdraw`,{method:'POST', role, etag:current.etag});
        await load();
      });
    });
  }
  function showError(error) { form.querySelector('[role="alert"]').textContent = feedback(error); }
  form.elements.status.onchange = () => load().catch(showError);
  more.onclick = () => load(true).catch(showError);
  main.querySelector('#new-listing').onclick = () => {submitterRole = role; enrollment = null;};
  await load();
}
function moderationDuration(milliseconds) {
  if (milliseconds == null) return '—';
  if (milliseconds < 60000) return '< 1 min';
  const minutes = Math.round(milliseconds / 60000);
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours} h ${minutes % 60} min` : `${minutes} min`;
}
function downloadMetrics(data, platform, category) {
  const decisions = data.approved + data.refused;
  const rows = [
    ['Début de période (UTC)', data.from],
    ['Date du relevé (UTC)', data.asOf],
    ['Période (jours)', data.days],
    ['Plateforme (recherche uniquement)', platform || 'Toutes'],
    ['Catégorie (recherche uniquement)', category || 'Toutes'],
    [],
    ['Section', 'Indicateur', 'Valeur', 'Unité', 'Numérateur', 'Dénominateur'],
    ['Modération', 'En attente actuellement', data.pending, 'annonces'],
    ['Modération', 'Approuvées', data.approved, 'annonces'],
    ['Modération', 'Refusées', data.refused, 'annonces'],
    ['Modération', 'Taux d’approbation', decisions ? Math.round(data.approved * 100 / decisions) : '', '%', data.approved, decisions],
    ['Modération', 'Délai médian', data.medianMs, 'ms'],
    ['Modération', '90 % traitées en', data.p90Ms, 'ms'],
    ['Modération', 'Décisions avec délai mesurable', data.delaySamples, 'décisions'],
    ['Recherche et fiches', 'Recherches abouties', data.search.searches, 'recherches'],
    ['Recherche et fiches', 'Consultations de fiches web (toutes catégories)', data.webListingViews, 'consultations'],
  ];
  for (const [section, label, completed, eligible] of [
    ['Dépôt et SMS', 'Brouillons soumis sous 7 jours', data.deposit.drafts.completed, data.deposit.drafts.eligible],
    ['Dépôt et SMS', 'Dépôts vérifiés sous 24 h', data.deposit.sms.completed, data.deposit.sms.eligible],
    ['Recherche et fiches', 'Sans résultat', data.search.withoutResults, data.search.searches],
    ['Recherche et fiches', 'Avec une fiche ouverte sous 30 min', data.search.withDetail, data.search.searches],
  ]) {
    rows.push([section, label, eligible ? Math.round(completed * 100 / eligible) : '', '%', completed, eligible]);
  }
  const csv = rows.map(row => row.map(value => '"' + String(value ?? '').replaceAll('"','""') + '"').join(';')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['\uFEFF',csv,'\r\n'],{type:'text/csv;charset=utf-8'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = `tunisie-immobilier-indicateurs-${data.asOf.slice(0,10)}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url),1000);
}
async function moderation() {
  const scope = screen;
  setView(`${hero('Modération')}<p><a class="button secondary" href="#journal-moderation">Voir le journal de modération</a></p><section class="panel" aria-labelledby="metrics-title"><h2 id="metrics-title">Suivi de la modération</h2><label>Période<select id="metrics-period"><option value="7">7 derniers jours</option><option value="30">30 derniers jours</option></select></label><p><button class="secondary" type="button" id="export-metrics" disabled>Exporter en CSV</button></p><div id="metrics" aria-live="polite"></div></section><form class="panel" aria-labelledby="queue-title"><h2 id="queue-title">File de modération</h2><div class="grid"><label>État<select name="status">${options(statusLabels,queueFilters.status,'Tous les états')}</select></label>
    <label>Catégorie de l’annonce<select name="category">${options(categoryLabels,queueFilters.category,'Toutes les catégories')}</select></label>
    <label>Date de soumission<select name="sort">${options({oldest:'Les plus anciennes d’abord',newest:'Les plus récentes d’abord'},queueFilters.sort)}</select></label>
    <label>Titre ou identifiant<input type="search" name="q" maxlength="160" value="${escape(queueFilters.q)}"></label></div>
    <div class="row"><button type="submit">Rechercher dans la file</button><button class="secondary" type="button" id="clear-queue-search">Effacer la recherche</button></div>${notice()}</form><div id="queue"></div><button class="secondary" id="admin-more" hidden>Charger les suivantes</button>`);
  const form = main.querySelector('form');
  const more = main.querySelector('#admin-more');
  const period = main.querySelector('#metrics-period');
  const metrics = main.querySelector('#metrics');
  const exportButton = main.querySelector('#export-metrics');
  let metricsRequest = 0;
  let metricsPlatform = '';
  let metricsCategory = '';
  async function loadMetrics() {
    const latest = ++metricsRequest;
    exportButton.disabled = true;
    metrics.textContent = 'Chargement des indicateurs…';
    try {
      const {data} = await api(route('/admin/moderation-metrics',{days:period.value, platform:metricsPlatform, category:metricsCategory}),{role:'admin'});
      if (scope !== screen || latest !== metricsRequest) return;
      exportButton.onclick = () => downloadMetrics(data, metricsPlatform, metricsCategory);
      exportButton.disabled = false;
      const decisions = data.approved + data.refused;
      const approvalRate = decisions ? Math.round(data.approved * 100 / decisions) + ' %' : '—';
      const figures = [
        ['En attente actuellement', data.pending],
        ['Approuvées', data.approved],
        ['Refusées', data.refused],
        ['Taux d’approbation', approvalRate],
        ['Délai médian', moderationDuration(data.medianMs)],
        ['90 % traitées en', moderationDuration(data.p90Ms)],
      ];
      function conversion({completed, eligible}) {
        if (!eligible) return '—';
        return `${completed} / ${eligible} (${Math.round(completed * 100 / eligible)} %)`;
      }
      metrics.innerHTML = `<dl class="grid">${figures.map(([label, value]) => `<div><dt>${label}</dt><dd>${escape(value)}</dd></div>`).join('')}</dl><p class="muted">${data.delaySamples} décision(s) avec délai mesurable.</p>
        <h3>Dépôt et SMS</h3>
        <dl class="grid">
          <div><dt>Brouillons soumis sous 7 jours</dt><dd>${escape(conversion(data.deposit.drafts))}</dd></div>
          <div><dt>Dépôts vérifiés sous 24 h</dt><dd>${escape(conversion(data.deposit.sms))}</dd></div>
        </dl><p class="muted">Les taux incluent les dépôts qui ont atteint leur délai d’observation.</p>
        <h3>Recherche et fiches</h3>
        <dl><div><dt>Consultations de fiches web</dt><dd>${data.webListingViews}</dd></div></dl>
        <p class="muted">Toutes les catégories, sur la période sélectionnée.</p>
        <div class="grid"><label>Plateforme de recherche<select id="search-platform">${options({web:'Web',android:'Android',ios:'iOS',unknown:'Non renseignée'},metricsPlatform,'Toutes les plateformes')}</select></label>
        <label>Catégorie recherchée<select id="search-category">${options({...categoryLabels,unfiltered:'Sans filtre de catégorie',unknown:'Non renseignée'},metricsCategory,'Toutes les recherches')}</select></label></div>
        <dl class="grid">
          <div><dt>Recherches abouties</dt><dd>${data.search.searches}</dd></div>
          <div><dt>Sans résultat</dt><dd>${conversion({completed:data.search.withoutResults,eligible:data.search.searches})}</dd></div>
          <div><dt>Avec une fiche ouverte sous 30 min</dt><dd>${conversion({completed:data.search.withDetail,eligible:data.search.searches})}</dd></div>
        </dl><p class="muted">Recherches lancées depuis le formulaire web ou le bouton Rechercher sur Android et iOS.</p>`;
      for (const [id, update] of [
        ['search-platform', value => { metricsPlatform = value; }],
        ['search-category', value => { metricsCategory = value; }],
      ]) {
        const filter = metrics.querySelector('#' + id);
        filter.onchange = async () => {
          update(filter.value);
          await loadMetrics();
          if (scope === screen) metrics.querySelector('#' + id)?.focus();
        };
      }
    } catch (error) {
      if (scope === screen && latest === metricsRequest) metrics.textContent = feedback(error);
    }
  }
  period.onchange = loadMetrics;
  void loadMetrics();
  let cursor;
  let request = 0;
  const queue = main.querySelector('#queue');
  const errorMessage = form.querySelector('[role="alert"]');
  async function load(append = false) {
    const latest = ++request;
    errorMessage.textContent = '';
    if (!append) {
      cursor = null;
      more.hidden = true;
      queue.innerHTML = '<p role="status">Chargement de la file…</p>';
    }
    more.disabled = true;
    try {
      const {data} = await api(route('/admin/listings',{...queueFilters, cursor:append ? cursor : ''}),{role:'admin'});
      if (scope !== screen || latest !== request) return;
      cursor = data.nextCursor;
      more.hidden = !cursor;
      const html = data.items.map(item => `<article class="panel"><p class="pill">${escape(statusLabels[item.status])}</p><h2>${escape(item.title || 'Annonce sans titre')}</h2><p>${escape(categoryLabels[item.category])} · ${escape(locationText(item))}</p>
        ${item.submittedAt ? `<p>Soumise le <time datetime="${escape(item.submittedAt)}">${escape(submissionDate.format(new Date(item.submittedAt)))}</time></p>` : ''}
        <a class="button secondary" href="#examen/${encodeURIComponent(item.id)}">Examiner</a></article>`).join('');
      if (append) queue.insertAdjacentHTML('beforeend',html);
      else queue.innerHTML = html || '<p>Aucune annonce dans cette file.</p>';
    } catch (error) {
      if (scope !== screen || latest !== request) return;
      if (!append) queue.replaceChildren();
      errorMessage.textContent = feedback(error);
    } finally {
      if (latest === request) more.disabled = false;
    }
  }
  form.onchange = event => {
    if (event.target.name === 'q') return;
    queueFilters[event.target.name] = event.target.value;
    void load();
  };
  form.onsubmit = event => {
    event.preventDefault();
    queueFilters.q = form.elements.q.value.trim();
    void load();
  };
  form.querySelector('#clear-queue-search').onclick = () => {
    form.elements.q.value = '';
    form.elements.q.focus();
    form.requestSubmit();
  };
  more.onclick = () => load(true);
  await load();
}

function transitionSummary(entry) {
  return `<time datetime="${escape(entry.occurredAt)}">${escape(submissionDate.format(new Date(entry.occurredAt)))}</time>${entry.actorId ? ` · ${escape(entry.actorId)}` : ''} · ${escape(statusLabels[entry.oldStatus])} → ${escape(statusLabels[entry.newStatus])}${entry.reason ? ` · ${escape(Object.hasOwn(returnReasons,entry.reason) ? returnReasons[entry.reason] : entry.reason)}` : ''}`;
}
function moderationHistory(items) {
  return items.map(entry => `<li>${transitionSummary(entry)}</li>`).join('');
}
async function moderationJournal() {
  const scope = screen;
  setView(`<section class="panel"><p><a href="#moderation">← Retour à la modération</a></p>
    <h1 tabindex="-1">Journal de modération</h1>
    <label>État après l’action<select id="journal-state">${options(statusLabels,journalState,'Tous les états')}</select></label>
    <p id="journal-status" role="status"></p><ol id="journal-entries"></ol>
    <button class="secondary" id="journal-more" hidden>Afficher les actions précédentes</button></section>`);
  const filter = main.querySelector('#journal-state');
  const entries = main.querySelector('#journal-entries');
  const status = main.querySelector('#journal-status');
  const more = main.querySelector('#journal-more');
  let before;
  let request = 0;
  async function load(append = false) {
    const latest = ++request;
    if (!append) {
      entries.replaceChildren();
      more.hidden = true;
    }
    more.disabled = true;
    status.textContent = 'Chargement du journal…';
    try {
      const {data} = await api(route('/admin/moderation-journal',{state:journalState,before:append ? before : null}),{role:'admin'});
      if (scope !== screen || latest !== request) return;
      entries.insertAdjacentHTML('beforeend',data.items.map(entry => `<li>
        <a href="#examen/${encodeURIComponent(entry.listingId)}/journal">${escape(entry.currentTitle || entry.listingId)}</a>
        <p>${transitionSummary(entry)}</p></li>`).join(''));
      before = data.nextBefore;
      more.hidden = before === null;
      status.textContent = entries.childElementCount ? '' : 'Aucune action pour cet état.';
    } catch (error) {
      if (scope === screen && latest === request) status.textContent = feedback(error);
    } finally {
      if (latest === request) more.disabled = false;
    }
  }
  filter.onchange = () => {
    journalState = filter.value;
    void load();
  };
  more.onclick = () => load(true);
  await load();
}
function listingHistoryPanel(history) {
  return `<section class="panel"><h2>Historique</h2>${history.items.length ? `<ol id="review-history">${moderationHistory(history.items)}</ol>` : '<p>Aucune transition enregistrée.</p>'}
    <button class="secondary" id="older-history" ${history.nextCursor ? '' : 'hidden'}>Afficher les actions précédentes</button><p id="history-status" role="status"></p></section>`;
}
function bindListingHistory(history, base, role) {
  const scope = screen;
  const older = main.querySelector('#older-history');
  const historyList = main.querySelector('#review-history');
  const historyStatus = main.querySelector('#history-status');
  let cursor = history.nextCursor;
  older.onclick = async () => {
    older.disabled = true;
    historyStatus.textContent = '';
    try {
      const {data} = await api(route(`${base}/transitions`,{cursor}),{role});
      if (scope !== screen) return;
      historyList.insertAdjacentHTML('beforeend',moderationHistory(data.items));
      cursor = data.nextCursor;
      older.hidden = !cursor;
      historyStatus.textContent = `${data.items.length} action(s) supplémentaire(s).`;
    } catch (error) {
      historyStatus.textContent = feedback(error);
    } finally { older.disabled = false; }
  };
}
async function ownerHistory(role, id) {
  const scope = screen;
  const base = `/me/listings/${encodeURIComponent(id)}`;
  const [{data:item}, {data:history}] = await Promise.all([ownerRecord(id,role),api(`${base}/transitions`,{role})]);
  if (scope !== screen) return;
  setView(`<article class="panel"><p><a href="${ownerHome(role)}">← Retour à mes annonces</a></p>
    <h1 tabindex="-1">${escape(item.title || 'Annonce sans titre')}</h1><p class="pill">${escape(statusLabels[item.status])}</p></article>
    ${listingHistoryPanel(history)}`);
  bindListingHistory(history,base,role);
}
async function moderate(id, message = '', fromJournal = false) {
  const scope = screen;
  const base = `/admin/listings/${encodeURIComponent(id)}`;
  const role = 'admin';
  const [{data:item, etag}, {data:history}] = await Promise.all([api(base,{role}),api(`${base}/transitions`,{role})]);
  if (scope !== screen) return;
  const actions = item.status === 'pending' ? '<button value="approve">Approuver</button><button class="secondary" value="refuse">Refuser</button>' : item.status === 'published' ? '<button class="secondary" value="withdraw">Retirer</button>' : '';
  setView(`<article class="panel"><p>${fromJournal ? '<a href="#journal-moderation">← Retour au journal</a>' : '<a href="#moderation">← Retour à la file</a>'}</p><p class="pill">${escape(statusLabels[item.status])}</p><h1 tabindex="-1">${escape(item.title || 'Annonce sans titre')}</h1><p class="muted">Identifiant de l’annonce <code>${escape(item.id)}</code></p>
    ${message ? `<p role="status">${escape(message)}</p><button class="secondary" id="next-review">Ouvrir le prochain dossier</button><p id="next-review-status" role="status"></p>` : ''}
    ${listingPresentation(item,'<div data-private-photo></div>')}
    ${item.submittedAt ? `<p>Soumise le <time datetime="${escape(item.submittedAt)}">${escape(submissionDate.format(new Date(item.submittedAt)))}</time></p>` : ''}
    <p>Vérification SMS : ${item.phone?.verified ? 'confirmée' : 'absente ou expirée'}</p>
    ${actions ? `<form><label>Motif de refus ou de retrait<textarea name="reason" maxlength="500"></textarea></label>${notice()}<div class="row">${actions}</div></form>` : ''}</article>
    ${listingHistoryPanel(history)}`);
  void showPrivatePhoto(item, role);
  bindListingMap(item.map);
  bindListingHistory(history, base, role);
  const next = main.querySelector('#next-review');
  if (next) next.onclick = async () => {
    const status = main.querySelector('#next-review-status');
    next.disabled = true;
    status.textContent = '';
    try {
      const {data} = await api(route('/admin/listings',{category:queueFilters.category,sort:queueFilters.sort,status:'pending',limit:2}),{role});
      if (scope !== screen) return;
      const candidate = data.items.find(entry => entry.id !== id);
      if (candidate) location.hash = '#examen/' + encodeURIComponent(candidate.id);
      else status.textContent = 'Aucun autre dossier en attente pour cette catégorie.';
    } catch (error) {
      status.textContent = feedback(error);
    } finally { next.disabled = false; }
  };
  const form = main.querySelector('form');
  if (form) action(form, async (data, button) => {
    const decision = button?.value;
    if (!decision) return;
    const reason = data.get('reason').trim();
    if (decision !== 'approve' && !reason) throw new Error('Indique le motif de la décision.');
    let outcome = {approve:'Annonce publiée.',refuse:'Refus enregistré.',withdraw:'Annonce retirée de la recherche publique.'}[decision];
    try {
      await api(`${base}/decisions`,{method:'POST',role,etag,body:decision === 'approve' ? {decision} : {decision,reason}});
    } catch (error) {
      if (!['STALE_VERSION','INVALID_TRANSITION','PHONE_VERIFICATION_REQUIRED'].includes(error.code)) throw error;
      outcome = 'Le dossier a changé depuis son ouverture. Son état et son historique ont été actualisés.';
    }
    if (scope === screen) await moderate(id,outcome,fromJournal);
  });
}
function syncAccountNavigation() {
  const demo = session?.mode === 'demo';
  const signedIn = Boolean(session?.account);
  const links = {
    deposer:demo || signedIn,
    'mes-annonces':demo || signedIn,
    'espace-pro':Boolean(currentOrganization()),
    moderation:demo || Boolean(session?.account?.admin),
    compte:session?.mode === 'accounts',
  };
  for (const [page,visible] of Object.entries(links)) {
    document.querySelector(`nav a[href="#${page}"]`).hidden = !visible;
  }
}
function showAccount() {
  if (session.mode === 'demo') {
    depositPanel('Compte', '<p>Cette instance utilise les comptes de démonstration.</p>');
    return;
  }
  if (session.account) {
    depositPanel('Mon compte', `<p>${escape(session.account.email)}</p><form>${notice()}<button>Se déconnecter</button></form>`);
    action(main.querySelector('form'), async () => {
      await api('/auth/logout',{method:'POST'});
      session = null;
      enrollment = null;
      submitterRole = 'person';
      signInReturn = '';
      location.hash = '#recherche';
    });
    return;
  }
  depositPanel('Connexion', `<form>
    <label>Adresse courriel<input name="email" type="email" maxlength="254" autocomplete="username" required></label>
    <label>Mot de passe<input name="password" type="password" maxlength="128" autocomplete="current-password" required></label>
    ${notice()}<button>Se connecter</button></form>`);
  action(main.querySelector('form'), async data => {
    await api('/auth/login',{method:'POST',body:{email:data.get('email'),password:data.get('password')}});
    session = null;
    const destination = signInReturn || '#mes-annonces';
    signInReturn = '';
    location.hash = destination;
  });
}
async function navigate() {
  const scope = ++screen;
  const fragment = location.hash.slice(1);
  const separator = fragment.indexOf('?');
  const routeName = separator < 0 ? fragment : fragment.slice(0,separator);
  const query = new URLSearchParams(separator < 0 ? '' : fragment.slice(separator + 1));
  const path = routeName.split('/').map(segment => {
    try { return decodeURIComponent(segment); } catch { return segment; }
  });
  const [page, role, id] = path;
  const home = ({fiche:query.get('from') === 'favorites' ? 'favoris' : 'recherche',modifier:role === 'pro' ? 'espace-pro' : 'mes-annonces',telephone:role === 'pro' ? 'espace-pro' : 'mes-annonces',historique:role === 'pro' ? 'espace-pro' : 'mes-annonces',examen:'moderation','journal-moderation':'moderation'})[page] || page || 'recherche';
  for (const link of document.querySelectorAll('nav a')) {
    if (link.hash === `#${home}`) link.setAttribute('aria-current','page');
    else link.removeAttribute('aria-current');
  }
  setView('<p role="status">Chargement…</p>',false);
  try {
    const restricted = ['deposer','mes-annonces','espace-pro','moderation','compte'].includes(home);
    if (!session || restricted) {
      try {
        const {data} = await api('/auth/session');
        if (scope !== screen) return;
        session = data;
      } catch (error) {
        if (restricted) throw error;
      }
    }
    if (scope !== screen) return;
    syncAccountNavigation();
    if (restricted && home !== 'compte' && session?.mode === 'accounts') {
      if (!session.account) {
        signInReturn = location.hash;
        location.hash = '#compte';
        return;
      }
      if ((home === 'moderation' && !session.account.admin) || (home === 'espace-pro' && !session.account.organizationId)) {
        depositPanel('Accès réservé', '<p>Ce compte n’a pas accès à cet espace.</p><p><a href="#compte">Mon compte</a></p>');
        return;
      }
    }
    if (page === 'compte') showAccount();
    else if (page === 'fiche') await publicDetail(role, id, query);
    else if (page === 'favoris') showFavorites();
    else if (page === 'deposer') {
      if (enrollment) await editDeposit(enrollment.role,enrollment.id);
      else await startDeposit();
    }
    else if (page === 'modifier' || page === 'telephone') await editDeposit(ownerRole(role), id, page === 'telephone');
    else if (page === 'mes-annonces' || page === 'espace-pro') await ownerList(page === 'espace-pro' ? 'pro' : 'person');
    else if (page === 'historique') await ownerHistory(ownerRole(role), id);
    else if (page === 'moderation') await moderation();
    else if (page === 'journal-moderation') await moderationJournal();
    else if (page === 'examen') await moderate(role,'',id === 'journal');
    else await search(query);
  } catch (error) {
    if (scope !== screen) return;
    setView(`<section class="panel"><h1 tabindex="-1">Page indisponible</h1><p role="alert">${escape(feedback(error))}</p><button id="retry">Réessayer</button></section>`);
    main.querySelector('#retry').onclick = navigate;
  }
}
document.querySelector('.skip').onclick = event => {
  event.preventDefault();
  main.focus();
};
window.addEventListener('hashchange', navigate);
navigate();
