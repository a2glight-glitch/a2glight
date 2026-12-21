'use strict';
/* Gestion Stock multi-activités — version 2 (PWA hors ligne)
 * Filiales (ex. Gros / Détail), stock et coût moyen par filiale, articles stockables et non stockables,
 * bons de commande, réceptions avec frais d'approche, transferts avec conversion, dépenses, résultat.
 * Tout est enregistré sur le téléphone puis envoyé au serveur dès que le réseau revient.
 */

const CFG = window.APP_CONFIG || {};

// ---------- Outils ----------
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const argent = (n) => new Intl.NumberFormat('fr-FR').format(Math.round(Number(n) || 0)) + ' ' + (CFG.DEVISE || 'FCFA');
const qte = (n) => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(Number(n) || 0);
const nombre = (v) => { const n = Number(String(v).replace(/\s/g, '').replace(',', '.')); return isFinite(n) ? n : 0; };
const arr = (x) => Math.round((Number(x) || 0) * 100) / 100;
const heure = (iso) => iso ? new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '—';
const dateCourte = (iso) => iso ? new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
const jourCourt = (iso) => iso ? new Date(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' }) : '';
const normaliser = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const uuid = () => (crypto.randomUUID ? crypto.randomUUID()
  : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 3) | 8).toString(16); }));
const nouvelId = (p) => p + uuid().replace(/-/g, '').slice(0, 10).toUpperCase();
let compteurSeq = 0;
const seq = () => Date.now() * 1000 + (compteurSeq++ % 1000);
const ymd = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const aujourdhui = () => ymd(new Date());
const debutMois = () => { const d = new Date(); return ymd(new Date(d.getFullYear(), d.getMonth(), 1)); };
const compact = (n) => new Intl.NumberFormat('fr-FR', { notation: 'compact', maximumFractionDigits: 1 }).format(Math.round(Number(n) || 0));

const NATURES_FRAIS = { TRANSPORT: 'Transport', MANUTENTION: 'Manutention', DOUANE: 'Douane', AUTRE: 'Autre' };
const CATEGORIES = { SALAIRE: 'Salaire', TRANSPORT: 'Transport (général)', LOYER: 'Loyer', ELECTRICITE_EAU: 'Électricité / eau', CARBURANT: 'Carburant', TELEPHONE: 'Téléphone / internet', ENTRETIEN: 'Entretien / réparation', TAXES: 'Taxes / impôts', AUTRE: 'Autre', ACHAT_NON_STOCKE: 'Achats non stockés', FRAIS_APPROCHE: 'Frais d\'approche non répartis', PERTE_CAISSE: 'Pertes de caisse validées' };
const TYPES_FILIALE = { GAZ: 'Gaz', GROS: 'Gros', DETAIL: 'Détail', AUTRE: 'Autre activité', MOBILE_MONEY: 'Mobile money', TIERS: 'Comptes tiers' };
const STATUTS_CAISSE = { A_VALIDER: 'À valider', VALIDE: 'Validé', INVESTIGATION: 'En enquête', EXPLIQUE: 'Écart expliqué', RETENUE: 'Retenue sur salaire', PERTE: 'Perte du groupe', COMPENSE: 'Excédent compensé', EXCEDENT: 'Excédent du groupe' };
const FINALES = ['PERTE', 'EXCEDENT', 'RETENUE', 'COMPENSE'];
const STATUTS_POINT = { A_VALIDER: 'À valider', OK: 'OK', INVESTIGATION: 'En investigation', EXPLIQUE: 'Expliqué', RETENUE: 'Retenue sur salaire', PERTE: 'Perte validée', COMPENSE: 'Excédent compensé', EXCEDENT: 'Excédent validé' };
const TYPES_FOND = { APPORT: 'Apport', RETRAIT: 'Retrait', PERTE: 'Perte validée', EXCEDENT: 'Excédent validé', MARGE_CREDIT: 'Marge sur crédit', DEPENSE: 'Dépense payée par les comptes', RETENUE: 'Manquant retenu sur salaire', COMPENSATION: 'Excédent compensé' };
// Couleurs des activités (ordre fixe des filiales, validé pour le daltonisme) — la couleur suit la filiale, jamais son rang
const COULEURS_SERIES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];

// ---------- Base locale (IndexedDB) ----------
const idb = {
  _db: null,
  ouvrir() {
    if (this._db) return Promise.resolve(this._db);
    return new Promise((ok, ko) => {
      const r = indexedDB.open('gestion-stock-v2', 1);
      r.onupgradeneeded = () => { const db = r.result; db.createObjectStore('kv'); db.createObjectStore('file', { keyPath: 'guid' }); };
      r.onsuccess = () => { this._db = r.result; ok(r.result); };
      r.onerror = () => ko(r.error);
    });
  },
  async tx(store, mode, fn) {
    const db = await this.ouvrir();
    return new Promise((ok, ko) => {
      const t = db.transaction(store, mode);
      const req = fn(t.objectStore(store));
      t.oncomplete = () => ok(req ? req.result : undefined);
      t.onerror = () => ko(t.error);
      t.onabort = () => ko(t.error);
    });
  },
  get(store, cle) { return this.tx(store, 'readonly', (s) => s.get(cle)); },
  put(store, val, cle) { return this.tx(store, 'readwrite', (s) => (cle === undefined ? s.put(val) : s.put(val, cle))); },
  del(store, cle) { return this.tx(store, 'readwrite', (s) => s.delete(cle)); },
  tout(store) { return this.tx(store, 'readonly', (s) => s.getAll()); }
};

// ---------- État ----------
const CLES_DONNEES = ['filiales', 'articles', 'stocks', 'clients', 'fournisseurs', 'commandes', 'receptions', 'depenses', 'livraisons',
  'comptesMM', 'fonds', 'points', 'achatsCredit', 'commissions', 'fondMouvements', 'tiers', 'tiersMouvements',
  'caisse', 'pointsCaisse', 'caisses', 'parametresCaisse', 'mesEcarts', 'parametresTiers', 'ordresTiers'];
const videPour = (k) => (k === 'fonds' || k === 'caisse' ? {} : k === 'parametresCaisse' ? { fond_caisse: 0, remise: 'TOTALE', paiement_mobile: [] } : k === 'mesEcarts' ? { solde_a_retenir: 0, ecarts: [], fiches: [] } : k === 'parametresTiers' ? { alerte_jours: 7, prevision_mois: 3 } : []);
const S = {
  session: null, file: [], derniereSynchro: null, synchroEnCours: false, erreurSynchro: '',
  filiales: [], articles: [], stocks: [], clients: [], fournisseurs: [], commandes: [], receptions: [], depenses: [], livraisons: [],
  comptesMM: [], fonds: {}, points: [], achatsCredit: [], commissions: [], fondMouvements: [], tiers: [], tiersMouvements: [], tiersChoisi: '', releve: null,
  caisse: {}, pointsCaisse: [], caisses: [], parametresCaisse: { fond_caisse: 0, remise: 'TOTALE', paiement_mobile: [] }, paiement: 'ESPECES',
  mesEcarts: { solde_a_retenir: 0, ecarts: [], fiches: [] }, regul: null, bulletin: null, parametresTiers: { alerte_jours: 7, prevision_mois: 3 }, tiersAction: null, ordresTiers: [], ordreForm: false, ordreEdit: '', notifies: [],
  ecarts: { periode: 'mois', data: null, chargement: false, erreur: '', ouvert: '', fiche: '' },
  filialeChoisie: '', vue: 'vente', sous: { stock: 'liste', achats: 'reception', caisse: 'ma' },
  panier: [], rec: null, cmd: null, trf: null, editPrix: null,
  utilisateurs: null, editionUtilisateur: null,
  tb: { periode: 'mois', debut: '', fin: '', filiale: '*', data: null, chargement: false, erreur: '' }
};

function viderSaisies() {
  S.panier = [];
  S.rec = { commande_id: '', lignes: [], frais: [] };
  S.cmd = { lignes: [] };
  S.trf = { dest: '', lignes: [] };
  S.editPrix = null;
}
viderSaisies();

async function chargerEtat() {
  S.session = (await idb.get('kv', 'session')) || null;
  for (const k of CLES_DONNEES) S[k] = (await idb.get('kv', k)) || videPour(k);
  S.derniereSynchro = (await idb.get('kv', 'derniereSynchro')) || null;
  S.notifies = (await idb.get('kv', 'notifies')) || [];
  S.filialeChoisie = (await idb.get('kv', 'filialeChoisie')) || '';
  const tb = await idb.get('kv', 'tableau');
  if (tb) Object.assign(S.tb, tb, { chargement: false, erreur: '' });
  S.file = await idb.tout('file');
}

async function sauverDonnees() {
  for (const k of CLES_DONNEES) await idb.put('kv', S[k], k);
  await idb.put('kv', S.derniereSynchro, 'derniereSynchro');
}

const enAttente = () => S.file.filter((o) => o.statut === 'EN_ATTENTE').sort((a, b) => a.seq - b.seq);
const enErreur = () => S.file.filter((o) => o.statut === 'ERREUR');
const user = () => (S.session && S.session.user) || {};
const role = () => user().role || '';
const gestion = () => role() === 'admin' || role() === 'gestionnaire';
const article = (id) => S.articles.find((a) => String(a.id) === String(id));
const client = (id) => S.clients.find((c) => String(c.id) === String(id));
const fournisseur = (id) => S.fournisseurs.find((c) => String(c.id) === String(id));
const filiale = (id) => S.filiales.find((f) => String(f.id) === String(id));
const stockable = (a) => a && a.type !== 'NON_STOCKABLE';
const estGaz = (a) => a && a.type === 'GAZ';
const typeFiliale = (id) => (S.filiales.find((x) => String(x.id) === String(id)) || {}).type || '';
const genreFiliale = (id) => ({ MOBILE_MONEY: 'mm', TIERS: 'tiers' }[typeFiliale(id)] || 'stock');
const tiersDe = (id) => S.tiers.find((t) => String(t.id) === String(id));
const compteMM = (id) => S.comptesMM.find((c) => String(c.id) === String(id));
const MODES_GAZ = { ECHANGE: 'Échange (vide rendue)', NEUVE: 'Bouteille neuve', RETOUR: 'Retour bouteille (remboursement)' };
// Montant d'une ligne de vente (gaz : échange = recharge, neuve = recharge + bouteille, retour = consigne remboursée)
const montantLigne = (l) => (l.mode === 'NEUVE' ? l.quantite * (l.prix + (l.prix_bouteille || 0))
  : l.mode === 'RETOUR' ? -l.quantite * (l.prix_bouteille || 0)
  : l.quantite * (l.prix + (l.mode === 'ECHANGE' && l.article_vide_id ? (l.supplement || 0) : 0)));
const totalPanier = () => S.panier.reduce((s, l) => s + montantLigne(l), 0);

// Filiales sur lesquelles l'utilisateur travaille (l'admin : toutes ; les autres : une ou plusieurs)
function mesFiliales() {
  const u = user();
  if (u.role === 'admin') return S.filiales.map((x) => x.id);
  const l = (u.filiales && u.filiales.length ? u.filiales : [u.filiale_id]).filter(Boolean);
  return l;
}

function filialeActive() {
  const u = user();
  const miennes = mesFiliales();
  if (S.filialeChoisie && miennes.includes(S.filialeChoisie)) return S.filialeChoisie;
  if (u.role === 'admin') return u.filiale_id || miennes[0] || '';
  return miennes[0] || '';
}
const nomFiliale = (id) => (filiale(id) || {}).nom || id || '—';
const stockDe = (articleId, f = filialeActive()) => S.stocks.find((s) => s.filiale_id === f && s.article_id === String(articleId));
function stockAssure(articleId, f) {
  let s = stockDe(articleId, f);
  if (!s && (role() === 'admin' || mesFiliales().includes(f))) {
    s = { filiale_id: f, article_id: String(articleId), quantite: 0, cump: gestion() ? 0 : null, prix_vente: 0, stock_min: 0, dernier_prix_achat: 0 };
    S.stocks.push(s);
  }
  return s;
}

// Même règle que le serveur : frais répartis sur les articles stockables selon leur valeur
function repartir(lignes, total) {
  const parts = lignes.map(() => 0);
  if (!(total > 0)) return parts;
  const idx = lignes.map((l, i) => (stockable(article(l.article_id)) ? i : -1)).filter((i) => i >= 0);
  if (!idx.length) return parts;
  const valeur = idx.reduce((s, i) => s + lignes[i].quantite * lignes[i].prix, 0);
  const quantite = idx.reduce((s, i) => s + lignes[i].quantite, 0);
  let reste = total;
  idx.forEach((i, n) => {
    if (n === idx.length - 1) { parts[i] = arr(reste); return; }
    parts[i] = arr(total * (valeur > 0 ? lignes[i].quantite * lignes[i].prix / valeur : lignes[i].quantite / quantite));
    reste -= parts[i];
  });
  return parts;
}

// ---------- Appels serveur ----------
async function api(donnees) {
  if (!CFG.API_URL || CFG.API_URL.indexOf('COLLEZ') === 0) throw new Error("L'adresse du serveur n'est pas réglée (fichier config.js)");
  const ctrl = new AbortController();
  const minuteur = setTimeout(() => ctrl.abort(), 45000);
  try {
    const r = await fetch(CFG.API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(donnees), redirect: 'follow', signal: ctrl.signal });
    if (!r.ok) throw new Error('Erreur serveur HTTP ' + r.status);
    return await r.json();
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('Le serveur ne répond pas');
    if (e instanceof TypeError) throw new Error('Pas de connexion');
    throw e;
  } finally { clearTimeout(minuteur); }
}

async function apiConnecte(donnees) {
  const r = await api(Object.assign({ token: S.session.token }, donnees));
  if (r.authError) { await sessionExpiree(); throw new Error(r.error); }
  if (!r.ok) throw new Error(r.error || 'Erreur');
  return r;
}
const messageReseau = (e) => (e.message === 'Pas de connexion' ? 'Cette action demande du réseau' : e.message);

// ---------- File d'attente ----------
async function mettreEnFile(type, data) {
  const op = { guid: uuid(), seq: seq(), type, data, date: new Date().toISOString(), statut: 'EN_ATTENTE', erreur: '', utilisateur: user().login };
  await idb.put('file', op);
  S.file.push(op);
  appliquerLocalement(op);
  await sauverDonnees();
  synchroniser();
  return op;
}

// Applique tout de suite l'opération sur les données du téléphone (estimation en attendant le serveur)
function appliquerLocalement(op) {
  const d = op.data;
  const f = d.filiale_id;
  switch (op.type) {
    case 'VENTE':
      d.lignes.forEach((l) => {
        const a = article(l.article_id);
        if (!stockable(a)) return;
        const s = stockAssure(l.article_id, f);
        if (!s) return;
        if (estGaz(a) && l.mode === 'RETOUR') { s.vides = (s.vides || 0) + l.quantite; return; }
        s.quantite -= l.quantite;
        if (estGaz(a) && l.mode !== 'NEUVE') {
          const sv = l.article_vide_id ? stockAssure(l.article_vide_id, f) : s; // échange entre marques : la vide est d'un autre type
          if (sv) sv.vides = (sv.vides || 0) + l.quantite;
        }
      });
      ajouterVenteCaisse(op);
      if (d.livrer && !S.livraisons.find((l) => l.id === 'L-' + d.id)) {
        const c = client(d.client_id) || {};
        S.livraisons.push({ id: 'L-' + d.id, filiale_id: f, vente_id: d.id, client_id: d.client_id, client_nom: c.nom || 'Client comptoir', telephone: c.telephone || '', adresse: d.adresse || c.adresse || '', statut: 'A_LIVRER', date_vente: op.date, total: d.total, local: true });
      }
      break;
    case 'RECEPTION': {
      const parts = repartir(d.lignes, (d.frais || []).reduce((s, x) => s + x.montant, 0));
      d.lignes.forEach((l, i) => {
        const s = stockAssure(l.article_id, f);
        if (!s) return;
        s.dernier_prix_achat = l.prix;
        if (!stockable(article(l.article_id))) return;
        if (estGaz(article(l.article_id))) s.vides = (s.vides || 0) - (l.vides_rendus ?? l.quantite);
        const cu = l.prix + parts[i] / l.quantite;
        if (s.cump !== null) { const base = Math.max(s.quantite, 0); s.cump = arr(base + l.quantite > 0 ? (base * s.cump + l.quantite * cu) / (base + l.quantite) : cu); }
        s.quantite += l.quantite;
      });
      const c = S.commandes.find((x) => x.id === d.commande_id);
      if (c) d.lignes.forEach((l) => { const lc = c.lignes.find((x) => x.article_id === l.article_id); if (lc) lc.quantite_recue += l.quantite; });
      if (!S.receptions.find((r) => r.id === d.id)) S.receptions.push({ id: d.id, filiale_id: f, date: op.date, fournisseur_nom: (fournisseur(d.fournisseur_id) || {}).nom || '', total_achat: d.total_achat, total_frais: d.total_frais, local: true });
      break;
    }
    case 'COMMANDE':
      if (!S.commandes.find((c) => c.id === d.id)) S.commandes.push({ id: d.id, filiale_id: f, date: op.date, fournisseur_id: d.fournisseur_id, fournisseur_nom: (fournisseur(d.fournisseur_id) || {}).nom || '', statut: 'OUVERTE', total: d.total, lignes: d.lignes.map((l) => ({ article_id: l.article_id, quantite: l.quantite, quantite_recue: 0, prix: l.prix })), local: true });
      break;
    case 'FRAIS': {
      const r = S.receptions.find((x) => x.id === d.reception_id);
      if (r) r.total_frais = (r.total_frais || 0) + d.montant;
      break;
    }
    case 'TRANSFERT':
      d.lignes.forEach((l) => {
        const src = stockAssure(l.article_id, f);
        if (src) src.quantite -= l.quantite;
        const a = article(l.article_id);
        const conv = l.article_dest_id && l.article_dest_id !== l.article_id;
        const dst = stockDe(conv ? l.article_dest_id : l.article_id, d.filiale_dest);
        if (dst) dst.quantite += l.quantite * (conv ? Number(a.facteur_detail) : 1);
      });
      break;
    case 'AJUSTEMENT': { const s = stockAssure(d.article_id, f); if (s) { if (d.cible === 'VIDES') s.vides = d.quantite_comptee; else s.quantite = d.quantite_comptee; } break; }
    case 'DEPENSE':
      if (!S.depenses.find((x) => x.id === d.id)) {
        S.depenses.push({ id: d.id, filiale_id: f, date: op.date, categorie: d.categorie, libelle: d.libelle, beneficiaire: d.beneficiaire, montant: d.montant, local: true });
        if (typeFiliale(f) === 'MOBILE_MONEY') S.fonds[f] = (S.fonds[f] || 0) - d.montant; // payée avec l'argent des comptes
        if (d.caisse && caisseDe(f) && !caisseDe(f).depenses.find((x) => x.id === d.id)) caisseDe(f).depenses.push({ id: d.id, date: op.date, libelle: d.libelle || CATEGORIES[d.categorie], montant: d.montant, local: true });
      }
      break;
    case 'POINT_CAISSE':
      if (!S.pointsCaisse.find((x) => x.id === d.id)) {
        const c = contenuCaisse(f);
        const auto = role() === 'admin';
        const ecart = arr(d.compte - c.attendu);
        const remis = calculRemis(d.compte, d.remis);
        S.pointsCaisse.push({ id: d.id, filiale_id: f, caissier: user().login, caissier_nom: user().nom, date: op.date, depuis: c.depuis, report: c.report, ventes_especes: c.especes, ventes_mobile: c.mobile,
          depenses: c.depenses, attendu: c.attendu, compte: d.compte, ecart, remis, garde: arr(d.compte - remis), nb_ventes: c.nb, commentaire: d.commentaire,
          statut: auto ? (ecart < -0.005 ? 'PERTE' : ecart > 0.005 ? 'EXCEDENT' : 'VALIDE') : 'A_VALIDER', local: true });
        S.caisse[f] = { report: arr(d.compte - remis), depuis: op.date, ventes: [], depenses: [] };
      }
      break;
    case 'POINT':
      if (!S.points.find((x) => x.id === d.id)) {
        const fond = S.fonds[f] || 0;
        const total = Object.values(d.soldes).reduce((t, v) => t + Number(v), 0);
        S.points.push({ id: d.id, filiale_id: f, date: op.date, soldes: d.soldes, total, fond_attendu: fond, ecart: arr(total - fond), attente_montant: d.attente_montant, attente_note: d.attente_note, commentaire: d.commentaire, statut: 'A_VALIDER', utilisateur: user().login, local: true });
      }
      break;
    case 'ACHAT_CREDIT':
      if (!S.achatsCredit.find((x) => x.id === d.id)) {
        const auto = role() === 'admin';
        S.achatsCredit.push({ id: d.id, filiale_id: f, date: op.date, compte_id: d.compte_id, montant_paye: d.montant_paye, credit_recu: d.credit_recu, marge: auto ? arr(d.credit_recu - d.montant_paye) : null, statut: auto ? 'VALIDE' : 'A_VALIDER', note: d.note, utilisateur: user().login, local: true });
        if (auto) S.fonds[f] = (S.fonds[f] || 0) + arr(d.credit_recu - d.montant_paye);
      }
      break;
    case 'TIERS_MVT':
      if (!S.tiersMouvements.find((x) => x.id === d.id)) {
        S.tiersMouvements.push({ id: d.id, tiers_id: d.tiers_id, filiale_id: (tiersDe(d.tiers_id) || {}).filiale_id, date: d.date || op.date, type: d.type, libelle: d.libelle, categorie: d.categorie, montant: d.montant,
          statut: d.attente ? 'ATTENTE' : 'CONFIRME', date_annonce: d.attente ? (d.date || op.date) : '', montant_annonce: d.attente ? d.montant : '', local: true });
        const t = tiersDe(d.tiers_id);
        if (t && !d.attente) t.solde = arr((t.solde || 0) + (d.type === 'DEPOT' ? 1 : -1) * d.montant);
      }
      break;
    case 'ORDRE_TIERS': {
      if (d.action === 'CREER') {
        if (!S.ordresTiers.find((o) => o.id === d.id)) S.ordresTiers.push({ id: d.id, tiers_id: d.tiers_id, filiale_id: (tiersDe(d.tiers_id) || {}).filiale_id, type: d.type, libelle: d.libelle, categorie: d.categorie, montant: d.montant, debut: d.debut, fin: d.fin || '', statut: 'ACTIF', derniere_echeance: '', local: true });
        break;
      }
      const o = S.ordresTiers.find((x) => x.id === d.ordre_id);
      if (!o) break;
      if (d.action === 'ARRETER') S.ordresTiers = S.ordresTiers.filter((x) => x !== o);
      else if (d.action === 'SUSPENDRE') o.statut = 'SUSPENDU';
      else if (d.action === 'REPRENDRE') o.statut = 'ACTIF';
      else if (d.action === 'MODIFIER') Object.assign(o, { montant: d.montant }, d.fin !== undefined ? { fin: d.fin } : {});
      o.local = true;
      break;
    }
    case 'TIERS_CONFIRMER': {
      const m = S.tiersMouvements.find((x) => x.id === d.mvt_id);
      if (!m || m.statut !== 'ATTENTE') break;
      if (d.action === 'ANNULER') { Object.assign(m, { statut: 'ANNULE', motif: d.motif, local: true }); break; }
      Object.assign(m, { statut: 'CONFIRME', date: d.date || op.date, montant: d.montant, motif: d.motif, local: true });
      const t = tiersDe(m.tiers_id);
      if (t) t.solde = arr((t.solde || 0) + signeTiers(m));
      break;
    }
    case 'CLIENT': { const c = client(d.id); if (c) Object.assign(c, d); else S.clients.push(Object.assign({}, d)); break; }
    case 'FOURNISSEUR': { const c = fournisseur(d.id); if (c) Object.assign(c, d); else S.fournisseurs.push(Object.assign({}, d)); break; }
    case 'LIVRAISON': { const l = S.livraisons.find((x) => x.id === d.id); if (l) l.statut = d.statut; break; }
  }
}

// ---------- Synchronisation ----------
async function synchroniser(manuel) {
  if (S.synchroEnCours || !S.session || S.session.expiree) return;
  if (!navigator.onLine && !manuel) { S.erreurSynchro = 'Hors ligne'; afficherStatut(); return; }
  S.synchroEnCours = true;
  afficherStatut();
  const filialesAvant = S.filiales.map((f) => f.id + ':' + f.nom).join('|');
  try {
    for (let tour = 0; tour < 20; tour++) {
      const attente = enAttente();
      const lot = attente.slice(0, 50);
      const r = await api({ action: 'sync', token: S.session.token, operations: lot.map((o) => ({ guid: o.guid, type: o.type, data: o.data, date: o.date })) });
      if (r.authError) { await sessionExpiree(); return; }
      if (!r.ok) throw new Error(r.error || 'Erreur serveur');
      for (const res of r.results || []) {
        const op = S.file.find((o) => o.guid === res.guid);
        if (!op) continue;
        if (res.ok) { await idb.del('file', op.guid); S.file = S.file.filter((o) => o.guid !== op.guid); }
        else { op.statut = 'ERREUR'; op.erreur = res.error || 'Refusé par le serveur'; await idb.put('file', op); }
      }
      if (r.data) for (const k of CLES_DONNEES) S[k] = r.data[k] || videPour(k);
      S.derniereSynchro = new Date().toISOString();
      if (attente.length <= lot.length) break;
    }
    enAttente().forEach(appliquerLocalement);
    await sauverDonnees();
    setTimeout(notifierTiers, 0);
    S.erreurSynchro = '';
    if (manuel) toast('Synchronisation terminée');
  } catch (e) {
    S.erreurSynchro = e.message;
    if (manuel) toast(e.message, true);
  } finally {
    S.synchroEnCours = false;
    // Une filiale ajoutée ou renommée : on redessine aussi la barre du haut (choix de la filiale)
    if (S.session && !S.session.expiree && S.filiales.map((f) => f.id + ':' + f.nom).join('|') !== filialesAvant) afficher();
    else { afficherStatut(); rafraichirVue(); }
    if (!S.erreurSynchro && S.session && !S.session.expiree && enAttente().length) setTimeout(() => synchroniser(), 500);
  }
}

async function sessionExpiree() {
  S.session.expiree = true;
  await idb.put('kv', S.session, 'session');
  afficher();
}

// ---------- Messages ----------
let toastMinuteur;
function toast(msg, erreur) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = erreur ? 'erreur' : '';
  t.style.display = 'block';
  clearTimeout(toastMinuteur);
  toastMinuteur = setTimeout(() => { t.style.display = 'none'; }, erreur ? 4500 : 2500);
}

// ---------- Squelette de l'écran ----------
// Onglets selon le rôle ET le genre de l'activité choisie (stock, mobile money, comptes tiers)
const VUES = {
  tableau: { nom: 'Tableau', roles: ['admin', 'gestionnaire'], genres: ['stock', 'mm', 'tiers'] },
  vente: { nom: 'Vente', roles: ['admin', 'gestionnaire', 'vendeur'], genres: ['stock'] },
  caisse: { nom: 'Caisse', roles: ['admin', 'gestionnaire', 'vendeur'], genres: ['stock'] },
  stock: { nom: 'Stock', roles: ['admin', 'gestionnaire', 'vendeur', 'livreur'], genres: ['stock'] },
  achats: { nom: 'Achats', roles: ['admin', 'gestionnaire'], genres: ['stock'] },
  point: { nom: 'Point', roles: ['admin', 'gestionnaire'], genres: ['mm'] },
  credit: { nom: 'Crédit', roles: ['admin', 'gestionnaire'], genres: ['mm'] },
  fond: { nom: 'Fond', roles: ['admin'], genres: ['mm'] },
  tiers: { nom: 'Comptes', roles: ['admin', 'gestionnaire'], genres: ['tiers'] },
  depenses: { nom: 'Dépenses', roles: ['admin', 'gestionnaire'], genres: ['stock', 'mm'] },
  livraisons: { nom: 'Livraisons', roles: ['admin', 'gestionnaire', 'vendeur', 'livreur'], genres: ['stock'] },
  plus: { nom: 'Plus', roles: ['admin', 'gestionnaire', 'vendeur', 'livreur'], genres: ['stock', 'mm', 'tiers'] }
};
// Icônes au trait (SVG), dessinées dans la couleur du texte
const ICONES = {
  tableau: '<path d="M3 20h18"/><path d="M6 20v-6"/><path d="M12 20V5"/><path d="M18 20v-10"/>',
  vente: '<circle cx="9" cy="20" r="1.4"/><circle cx="18" cy="20" r="1.4"/><path d="M2.5 3.5h2.8l2.4 11.5h11l2.1-8H6.3"/>',
  caisse: '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10.5h18"/><path d="M15.5 14.5h2.5"/>',
  stock: '<path d="M12 3 3.5 7v10L12 21l8.5-4V7z"/><path d="M3.5 7 12 11l8.5-4"/><path d="M12 11v10"/>',
  achats: '<path d="M2.5 6.5h11v9.5h-11z"/><path d="M13.5 9.5h4l3.5 3.5v3h-7.5"/><circle cx="6.5" cy="18" r="1.8"/><circle cx="17" cy="18" r="1.8"/>',
  point: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V2.5h6V4"/><path d="m9 13 2 2 4-4"/>',
  credit: '<rect x="7" y="2.5" width="10" height="19" rx="2"/><path d="M11 18h2"/>',
  fond: '<ellipse cx="12" cy="6" rx="7" ry="2.8"/><path d="M5 6v6c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8V6"/><path d="M5 12v6c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8v-6"/>',
  tiers: '<circle cx="12" cy="8" r="3.8"/><path d="M4.5 20.5c0-3.9 3.4-6 7.5-6s7.5 2.1 7.5 6"/>',
  depenses: '<path d="M6 2.5h12v19l-3-2-3 2-3-2-3 2z"/><path d="M9 7.5h6"/><path d="M9 11.5h6"/><path d="M9 15.5h3.5"/>',
  livraisons: '<path d="M12 21.5s7-6.4 7-11.8a7 7 0 1 0-14 0c0 5.4 7 11.8 7 11.8z"/><circle cx="12" cy="9.7" r="2.5"/>',
  plus: '<path d="M4 6.5h16"/><path d="M4 12h16"/><path d="M4 17.5h16"/>'
};
const icone = (v) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONES[v] || ''}</svg>`;
const MAX_ONGLETS = 4; // onglets dans la barre du bas, en plus de « Plus »
// Le tableau de bord du mobile money (résultat) est réservé à l'admin
const tableauVisible = () => role() === 'admin' || mesFiliales().some((f) => typeFiliale(f) !== 'MOBILE_MONEY');
const filialesTableau = () => mesFiliales().filter((f) => role() === 'admin' || typeFiliale(f) !== 'MOBILE_MONEY');

function afficher() {
  const app = $('#app');
  if (!S.session || S.session.expiree) { app.innerHTML = vueConnexion(); return; }
  const genre = genreFiliale(filialeActive());
  const permises = Object.keys(VUES).filter((v) => VUES[v].roles.includes(role()) && VUES[v].genres.includes(genre) && (v !== 'tableau' || tableauVisible()));
  if (!permises.includes(S.vue)) S.vue = permises[0];
  // Les 4 premiers écrans vont dans la barre du bas ; les autres sont dans « Plus »
  const ecrans = permises.filter((v) => v !== 'plus');
  const principales = ecrans.slice(0, MAX_ONGLETS);
  S.autresVues = ecrans.slice(MAX_ONGLETS);
  const ongletActif = principales.includes(S.vue) ? S.vue : 'plus';
  const f = filialeActive();
  const choix = mesFiliales();
  const barre = choix.length > 1
    ? `<label for="choix-filiale" style="color:inherit">Filiale :</label><select id="choix-filiale">${choix.map((id) => `<option value="${esc(id)}" ${id === f ? 'selected' : ''}>${esc(nomFiliale(id))}</option>`).join('')}</select>`
    : `Filiale : <b>${esc(nomFiliale(f))}</b>`;
  app.innerHTML = `
    <header><h1>${esc(CFG.NOM_APPLICATION || 'Gestion Stock')}</h1><button id="statut" data-action="synchro"></button></header>
    <div class="barre-filiale">${barre}<span style="margin-left:auto">${esc(user().nom || '')}</span></div>
    <main id="contenu"></main>
    <nav>${principales.concat('plus').map((v) => `<button data-vue="${v}" class="${v === ongletActif ? 'actif' : ''}" aria-label="${VUES[v].nom}">${icone(v)}<span>${VUES[v].nom}</span></button>`).join('')}</nav>`;
  afficherStatut();
  rafraichirVue(true);
  majPastilleTiers(alertesTiers().length);
}

function afficherStatut() {
  const b = $('#statut');
  if (!b) return;
  const n = enAttente().length;
  const e = enErreur().length;
  let classe = '';
  let texte;
  if (S.synchroEnCours) { classe = 'sync'; texte = 'Synchro…'; }
  else if (!navigator.onLine || S.erreurSynchro === 'Hors ligne' || S.erreurSynchro === 'Pas de connexion') { classe = 'off'; texte = 'Hors ligne'; }
  else if (S.erreurSynchro) { classe = 'off'; texte = 'Erreur synchro'; }
  else texte = 'Synchro ' + heure(S.derniereSynchro);
  if (n) texte += ` · ${n} en attente`;
  if (e) texte += ` · ${e} erreur${e > 1 ? 's' : ''}`;
  b.innerHTML = `<span class="pastille ${classe}"></span>${esc(texte)}`;
}

function rafraichirVue(complet) {
  const c = $('#contenu');
  if (!c) return;
  if (!complet && document.activeElement && c.contains(document.activeElement) && ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement.tagName)) { majListes(); return; }
  if (document.activeElement && c.contains(document.activeElement)) document.activeElement.blur();
  const rendus = { caisse: vueCaisse, point: vuePoint, credit: vueCredit, fond: vueFond, tiers: vueTiers, tableau: vueTableau, vente: vueVente, stock: vueStock, achats: vueAchats, depenses: vueDepenses, livraisons: vueLivraisons, plus: vuePlus };
  c.innerHTML = rendus[S.vue]();
  majListes();
}

function majListes() {
  if (S.vue === 'point') majResumePoint();
  if (S.vue === 'caisse') majResumeCaisse();
  if (S.vue === 'tableau') dessinerGraphe();
  if (S.vue === 'vente') { majRecherche('rech-vente', 'liste-vente', 'vente'); majPanier(); }
  if (S.vue === 'stock' && S.sous.stock === 'liste') majListeStock();
  if (S.vue === 'stock' && S.sous.stock === 'catalogue') majCatalogue();
  if (S.vue === 'stock' && S.sous.stock === 'transfert') { majRecherche('rech-trf', 'liste-trf', 'transfert'); majTransfert(); }
  if (S.vue === 'achats' && S.sous.achats === 'reception') { majRecherche('rech-rec', 'liste-rec', 'reception'); majReception(); }
  if (S.vue === 'achats' && S.sous.achats === 'commande') { majRecherche('rech-cmd', 'liste-cmd', 'commande'); majCommande(); }
}

const ongletsSous = (vue, liste) => `<div class="onglets">${liste.map(([k, nom]) => `<button data-sous="${vue}:${k}" class="${S.sous[vue] === k ? 'actif' : ''}">${nom}</button>`).join('')}</div>`;

// ---------- Connexion ----------
function vueConnexion() {
  const expiree = S.session && S.session.expiree;
  const n = enAttente().length;
  return `
    <main class="connexion">
      <h1>${esc(CFG.NOM_APPLICATION || 'Gestion Stock')}</h1>
      <div class="carte">
        ${expiree ? `<p class="alerte">Votre session a expiré. Reconnectez-vous${n ? ` pour envoyer les ${n} opération(s) en attente` : ''}.</p>` : ''}
        <form id="form-connexion">
          <label>Identifiant</label>
          <input name="login" autocomplete="username" autocapitalize="none" required value="${expiree ? esc(S.session.user.login) : ''}">
          <label>Mot de passe</label>
          <input name="password" type="password" autocomplete="current-password" required>
          <button class="primaire" type="submit">Se connecter</button>
        </form>
        <p class="note">La première connexion demande du réseau. Ensuite, l'application fonctionne même hors ligne.</p>
      </div>
    </main>`;
}

async function seConnecter(form) {
  const login = form.login.value.trim().toLowerCase();
  const bouton = form.querySelector('button');
  if (S.session && S.session.expiree && enAttente().length && login !== S.session.user.login) {
    toast(`Des opérations de « ${S.session.user.login} » sont en attente : reconnectez-vous avec ce compte.`, true);
    return;
  }
  bouton.disabled = true;
  try {
    const r = await api({ action: 'login', login, password: form.password.value });
    if (!r.ok) throw new Error(r.error);
    S.session = { token: r.token, expire: r.expire, user: r.user };
    await idb.put('kv', S.session, 'session');
    S.vue = r.user.role === 'livreur' ? 'livraisons' : r.user.role === 'admin' ? 'tableau' : 'vente';
    S.tb = { periode: 'mois', debut: '', fin: '', filiale: '*', data: null, chargement: false, erreur: '' };
    S.livFiltre = null;
    viderSaisies();
    afficher();
    await synchroniser(true);
    if (S.vue === 'tableau') chargerTableau();
  } catch (e) { toast(e.message, true); bouton.disabled = false; }
}

async function seDeconnecter() {
  if (enAttente().length) { toast('Des opérations ne sont pas encore envoyées. Synchronisez avant de vous déconnecter.', true); return; }
  try { await api({ action: 'logout', token: S.session.token }); } catch (e) { /* hors ligne */ }
  S.session = null;
  S.utilisateurs = null;
  S.tb.data = null;
  await idb.del('kv', 'tableau');
  viderSaisies();
  await idb.del('kv', 'session');
  afficher();
}

// ---------- Recherche d'articles (vente / réception / commande / transfert) ----------
function articlesPour(mode) {
  const f = filialeActive();
  if (mode === 'vente') return S.articles.filter((a) => stockDe(a.id, f));
  if (mode === 'transfert') return S.articles.filter((a) => stockable(a) && stockDe(a.id, f));
  return S.articles; // achats : tout le catalogue
}


// Assemble des morceaux de texte avec « · » seulement entre deux morceaux non vides
const joindre = (morceaux, sep = ' · ') => morceaux.filter((m) => m !== undefined && m !== null && String(m).trim() !== '').join(sep);

// Quantité + unité accordée : « 7 boîtes », « 23 bidons », « 1 sac » ; les abréviations (kg, l…) restent invariables
const UNITES_INVARIABLES = ['kg', 'g', 'mg', 't', 'l', 'cl', 'ml', 'dl', 'm', 'cm', 'mm', 'km', 'm2', 'm²', 'm3', 'm³', 'lot', 'pce', 'pcs', 'u', 'ut', 'fcfa'];
function pluriel(mot) {
  const m = String(mot);
  const b = m.toLowerCase();
  if (!m || UNITES_INVARIABLES.includes(b.replace(/\.$/, '')) || /[sxz]$/.test(b) || /\d/.test(m.slice(-1)) || m.length <= 2) return m;
  if (/(eau|au|eu)$/.test(b)) return m + 'x';
  if (/al$/.test(b) && b !== 'bal') return m.slice(0, -2) + 'aux';
  return m + 's';
}
function quantiteUnite(n, unite) {
  const u = String(unite || '').trim();
  if (!u) return qte(n);
  const mots = u.split(' ');
  if (Math.abs(Number(n)) > 1) mots[0] = pluriel(mots[0]); // « sac 25 kg » → « sacs 25 kg »
  return qte(n) + ' ' + esc(mots.join(' '));
}

function badgeStock(a, f = filialeActive()) {
  if (!stockable(a)) return '<span class="badge service">service</span>';
  const s = stockDe(a.id, f) || { quantite: 0, stock_min: 0 };
  const cls = s.quantite <= 0 ? 'rupture' : s.quantite <= s.stock_min ? 'bas' : '';
  if (estGaz(a)) return `<span style="text-align:right"><span class="badge ${cls}">${qte(s.quantite)} pleines</span><br><span class="mini">${qte(s.vides || 0)} vides</span></span>`;
  return `<span class="badge ${cls}">${quantiteUnite(s.quantite, a.unite)}</span>`;
}

function majRecherche(idRecherche, idListe, mode) {
  const zone = document.getElementById(idListe);
  const champ = document.getElementById(idRecherche);
  if (!zone || !champ) return;
  const t = normaliser(champ.value);
  const liste = articlesPour(mode)
    .filter((a) => !t || normaliser(a.designation + ' ' + a.reference).includes(t))
    .sort((a, b) => String(a.designation).localeCompare(String(b.designation), 'fr'))
    .slice(0, t ? 30 : 6);
  zone.innerHTML = liste.length ? liste.map((a) => {
    const s = stockDe(a.id) || {};
    const prix = mode === 'vente' ? (estGaz(a) ? 'recharge ' + argent(s.prix_vente) + ' · bouteille ' + argent(s.prix_bouteille) : argent(s.prix_vente)) : (s.dernier_prix_achat ? 'dernier achat ' + argent(s.dernier_prix_achat) : '');
    return `<button class="element" data-action="ajouter-${mode}" data-id="${esc(a.id)}">
      <div><div class="titre">${esc(a.designation)}</div><div class="sous">${joindre([esc(a.reference || ''), prix])}</div></div>${badgeStock(a)}</button>`;
  }).join('') : `<div class="vide">${S.articles.length ? 'Aucun article trouvé' : 'Aucun article. Synchronisez d\'abord.'}</div>`;
}

const champNombre = (champ, i, valeur, extra = '') => `<input type="number" inputmode="decimal" min="0" step="any" value="${valeur}" data-champ="${champ}" data-i="${i}" ${extra}>`;

// ---------- Tableau de bord (toutes les activités) ----------
const PERIODES = [['jour', 'Aujourd\'hui'], ['hier', 'Hier'], ['7j', '7 jours'], ['mois', 'Ce mois'], ['moisprec', 'Mois dernier'], ['annee', 'Cette année'], ['perso', 'Période…']];

function bornesPeriode() {
  const a = new Date();
  const y = a.getFullYear(), m = a.getMonth(), d = a.getDate();
  const D = (yy, mm, dd) => ymd(new Date(yy, mm, dd));
  switch (S.tb.periode) {
    case 'jour': return [D(y, m, d), D(y, m, d)];
    case 'hier': return [D(y, m, d - 1), D(y, m, d - 1)];
    case '7j': return [D(y, m, d - 6), D(y, m, d)];
    case 'moisprec': return [D(y, m - 1, 1), D(y, m, 0)];
    case 'annee': return [D(y, 0, 1), D(y, m, d)];
    case 'perso': return [S.tb.debut || D(y, m, 1), S.tb.fin || D(y, m, d)];
    default: return [D(y, m, 1), D(y, m, d)];
  }
}

const couleurFiliale = (id) => { const i = S.filiales.findIndex((f) => f.id === id); return COULEURS_SERIES[(i < 0 ? 0 : i) % COULEURS_SERIES.length]; };
const puce = (id) => `<span class="puce" style="background:${couleurFiliale(id)}"></span>`;

async function chargerTableau() {
  if (!S.session || S.session.expiree || S.tb.chargement) return;
  const [debut, fin] = bornesPeriode();
  S.tb.chargement = true;
  S.tb.erreur = '';
  if (S.vue === 'tableau') rafraichirVue(true);
  try {
    const r = await apiConnecte({ action: 'tableauBord', data: { debut, fin, filiale_id: filialesTableau().length > 1 ? S.tb.filiale : '' } });
    S.tb.data = r;
    await idb.put('kv', { periode: S.tb.periode, debut: S.tb.debut, fin: S.tb.fin, filiale: S.tb.filiale, data: r }, 'tableau');
  } catch (e) {
    S.tb.erreur = messageReseau(e);
  } finally {
    S.tb.chargement = false;
    if (S.vue === 'tableau') rafraichirVue(true);
  }
}

function evolution(actuel, avant) {
  if (!(avant > 0)) return '<div class="mini">pas de comparaison</div>';
  const p = (actuel - avant) / avant * 100;
  const signe = p >= 0 ? '▲' : '▼';
  return `<div class="mini ${p >= 0 ? 'positif' : 'negatif'}">${signe} ${qte(Math.abs(p).toFixed(0))} % vs période précédente</div>`;
}

function vueTableau() {
  const tb = S.tb;
  const d = tb.data;
  const entete = `
    <h2>Tableau de bord <button class="petit" data-action="actualiser-tableau" style="float:right" ${tb.chargement ? 'disabled' : ''}>${tb.chargement ? '…' : '↻ Actualiser'}</button></h2>
    <div class="onglets">${PERIODES.map(([k, n]) => `<button data-periode="${k}" class="${tb.periode === k ? 'actif' : ''}">${n}</button>`).join('')}</div>
    ${tb.periode === 'perso' ? `<form id="form-periode" class="carte"><div class="grille2">
      <div><label>Du</label><input name="debut" type="date" value="${esc(tb.debut || debutMois())}"></div>
      <div><label>Au</label><input name="fin" type="date" value="${esc(tb.fin || aujourdhui())}"></div></div>
      <button class="primaire" type="submit">Afficher</button></form>` : ''}
    ${filialesTableau().length > 1 ? `<div class="onglets">${[['*', role() === 'admin' ? 'Toutes les activités' : 'Toutes mes activités']].concat(filialesTableau().map((id) => [id, nomFiliale(id)])).map(([k, n]) => `<button data-tb-filiale="${esc(k)}" class="${tb.filiale === k ? 'actif' : ''}">${k !== '*' ? puce(k) : ''}${esc(n)}</button>`).join('')}</div>` : ''}`;
  if (!d) {
    return entete + (tb.chargement ? '<div class="vide">Calcul en cours…</div>'
      : `<div class="vide">${tb.erreur ? esc(tb.erreur) + '<br>' : ''}Le tableau de bord se calcule sur le serveur : il faut du réseau.</div>`);
  }
  const R = d.resultats;
  const somme = (k) => R.reduce((t, x) => t + (Number(x[k]) || 0), 0);
  const sommePrec = (k) => Object.values(d.precedent || {}).reduce((t, x) => t + (Number(x[k]) || 0), 0);
  const ca = somme('chiffre_affaires'), marge = somme('marge_brute'), dep = somme('total_depenses'), res = somme('resultat');
  const nbVentes = somme('nb_ventes');
  const infos = `<div class="mini" style="margin:-4px 0 10px">Du ${jourCourt(d.debut)} au ${jourCourt(d.fin)} · calculé à ${heure(d.calcule_le)}${tb.chargement ? ' · mise à jour…' : ''}${tb.erreur ? ' · <span class="negatif">' + esc(tb.erreur) + ' (dernières données affichées)</span>' : ''}</div>`;
  const tuiles = `<div class="tuiles">
    <div class="tuile"><div class="mini">Chiffre d'affaires</div><div class="val">${argent(ca)}</div>${evolution(ca, sommePrec('chiffre_affaires'))}</div>
    <div class="tuile"><div class="mini">Marge brute</div><div class="val">${argent(marge)}</div><div class="mini">${ca > 0 ? 'taux ' + qte((marge / ca * 100).toFixed(1)) + ' %' : '—'} · ${nbVentes} vente${nbVentes > 1 ? 's' : ''}</div></div>
    <div class="tuile"><div class="mini">Dépenses</div><div class="val">${argent(dep)}</div>${evolution(dep, sommePrec('total_depenses'))}</div>
    <div class="tuile"><div class="mini">Résultat</div><div class="val ${res >= 0 ? 'positif' : 'negatif'}">${res >= 0 ? '' : '− '}${argent(Math.abs(res))}</div><div class="mini">marge − dépenses</div></div>
  </div>`;
  const plusieurs = d.filiales.length > 1;
  const graphe = `<div class="carte graphe">
    <div class="titre">Chiffre d'affaires par ${d.granularite === 'mois' ? 'mois' : 'jour'}</div>
    ${plusieurs ? `<div class="legende">${d.filiales.map((f) => `<span>${puce(f.id)}${esc(f.nom)}</span>`).join('')}</div>` : ''}
    <div id="graphe" style="min-height:190px"></div>
    <div id="infobulle" class="infobulle" hidden></div>
  </div>`;
  const tableau = plusieurs ? `<div class="carte"><div class="titre" style="margin-bottom:6px">Par activité</div>
    <table class="tableau tb"><tr><th>Activité</th><th>CA</th><th>Marge</th><th>Dépenses</th><th>Résultat</th></tr>
    ${R.map((x) => `<tr><td>${puce(x.filiale_id)}${esc(x.filiale_nom)}</td><td>${compact(x.chiffre_affaires)}</td><td>${compact(x.marge_brute)}</td><td>${compact(x.total_depenses)}</td><td class="${x.resultat >= 0 ? 'positif' : 'negatif'}">${compact(x.resultat)}</td></tr>`).join('')}
    <tr class="fort"><td>Total</td><td>${compact(ca)}</td><td>${compact(marge)}</td><td>${compact(dep)}</td><td class="${res >= 0 ? 'positif' : 'negatif'}">${compact(res)}</td></tr></table>
    <div class="mini" style="margin-top:6px">Montants en ${esc(CFG.DEVISE || 'FCFA')} (k = mille, M = million). Les transferts entre activités se font au coût : ils ne créent pas de marge.</div></div>` : '';
  const details = R.map((x) => detailActivite(x, d, !plusieurs)).join('');
  return entete + infos + tuiles + graphe + tableau + details;
}

function detailActivite(x, d, ouvert) {
  const al = (d.alertes || {})[x.filiale_id] || { ruptures: [], stock_bas: [], livraisons_en_attente: 0, anomalies: 0 };
  const top = (d.top || {})[x.filiale_id] || [];
  const nbAlertes = al.ruptures.length + al.stock_bas.length + (al.anomalies ? 1 : 0);
  const cats = Object.entries(x.depenses || {}).sort((a, b) => b[1] - a[1]);
  if (x.type === 'MOBILE_MONEY' || x.type === 'TIERS') return detailSansStock(x, al, cats, ouvert);
  return `<details class="carte" ${ouvert ? 'open' : ''}>
    <summary><b>${puce(x.filiale_id)}${esc(x.filiale_nom)}</b> · résultat <b class="${x.resultat >= 0 ? 'positif' : 'negatif'}">${argent(x.resultat)}</b>${nbAlertes ? ' · ⚠️ ' + nbAlertes : ''}</summary>
    <table class="tableau" style="margin-top:8px">
      <tr><td>Chiffre d'affaires (${x.nb_ventes} ventes)</td><td>${argent(x.chiffre_affaires)}</td></tr>
      ${Object.entries(x.produits || {}).map(([k, v]) => `<tr class="sous"><td>dont ${esc((LIBELLES_PRODUITS[k] || k).toLowerCase())}</td><td>${argent(v)}</td></tr>`).join('')}
      <tr><td>Coût des marchandises vendues</td><td>− ${argent(x.cout_ventes)}</td></tr>
      <tr class="fort"><td>Marge brute</td><td>${argent(x.marge_brute)}</td></tr>
      <tr><td>Dépenses</td><td>− ${argent(x.total_depenses)}</td></tr>
      ${cats.map(([k, v]) => `<tr class="sous"><td>${esc(CATEGORIES[k] || k)}</td><td>− ${argent(v)}</td></tr>`).join('')}
      <tr class="fort"><td>Résultat</td><td class="${x.resultat >= 0 ? 'positif' : 'negatif'}">${argent(x.resultat)}</td></tr>
    </table>
    <h3>Meilleurs articles</h3>
    ${top.length ? `<table class="tableau">${top.map((t) => `<tr><td>${esc(t.designation)}<div class="mini">${quantiteUnite(t.quantite, t.unite)} · marge ${argent(t.marge)}</div></td><td>${argent(t.ca)}</td></tr>`).join('')}</table>` : '<div class="mini">Aucune vente sur la période</div>'}
    <h3>Situation actuelle</h3>
    <div class="mini">Valeur du stock : <b>${argent(x.valeur_stock)}</b> · Achats de la période (frais inclus) : ${argent(x.achats_stockes)} · Transferts reçus : ${argent(x.transferts_entrants)} · envoyés : ${argent(x.transferts_sortants)}</div>
    ${al.ruptures.length ? `<div class="alerte" style="margin-top:6px">⛔ Rupture : ${al.ruptures.map(esc).join(', ')}</div>` : ''}
    ${al.stock_bas.length ? `<div style="margin-top:6px;color:var(--orange);font-size:13px">⚠️ Stock bas : ${al.stock_bas.map(esc).join(', ')}</div>` : ''}
    ${(al.bouteilles || []).length ? `<table class="tableau" style="margin-top:6px"><tr class="sous"><td><b>Bouteilles</b></td><td><b>pleines · vides</b></td></tr>${al.bouteilles.map((b) => `<tr class="sous"><td>${esc(b.designation)}</td><td>${qte(b.pleines)} · ${qte(b.vides)}</td></tr>`).join('')}</table>` : ''}
    ${(al.extra || {}).caisses_a_valider ? `<div class="alerte" style="margin-top:6px">💰 ${al.extra.caisses_a_valider} point(s) de caisse à valider</div>` : ''}
    ${(al.extra || {}).caisses_investigation ? `<div style="margin-top:6px;color:var(--orange);font-size:13px">🔎 ${al.extra.caisses_investigation} point(s) de caisse en enquête</div>` : ''}
    ${al.livraisons_en_attente ? `<div class="mini" style="margin-top:6px">📍 ${al.livraisons_en_attente} livraison(s) en attente</div>` : ''}
    ${al.anomalies ? `<div class="alerte" style="margin-top:6px">⚠️ ${al.anomalies} anomalie(s) à vérifier dans le Google Sheet (onglet Anomalies)</div>` : ''}
  </details>`;
}

const LIBELLES_PRODUITS = { EXCEDENT_CAISSE: 'Excédents de caisse', COMMISSION: 'Commissions', MARGE_CREDIT: 'Marges sur achats de crédit', EXCEDENT: 'Excédents de caisse validés', FRAIS_TIERS: 'Frais de service des tiers' };

function detailSansStock(x, al, cats, ouvert) {
  const e = al.extra || {};
  const prods = Object.entries(x.produits || {});
  const situation = x.type === 'MOBILE_MONEY'
    ? `<div class="mini">Fond de roulement : <b>${argent(e.fond_roulement)}</b></div>
       ${e.dernier_point ? `<div class="mini">Dernier point : ${dateCourte(e.dernier_point.date)} · écart <b class="${e.dernier_point.ecart < 0 ? 'negatif' : e.dernier_point.ecart > 0 ? 'positif' : ''}">${argent(e.dernier_point.ecart)}</b> · ${esc(STATUTS_POINT[e.dernier_point.statut] || '')}</div>` : ''}
       ${e.points_a_valider ? `<div class="alerte" style="margin-top:6px">🧮 ${e.points_a_valider} point(s) à valider</div>` : ''}
       ${e.points_investigation ? `<div style="margin-top:6px;color:var(--orange);font-size:13px">🔎 ${e.points_investigation} point(s) en investigation</div>` : ''}
       ${e.achats_a_valider ? `<div class="alerte" style="margin-top:6px">📲 ${e.achats_a_valider} achat(s) de crédit à valider</div>` : ''}`
    : `${e.tiers_attente ? `<div class="${e.tiers_attente_retard ? 'alerte' : 'mini'}" style="margin-bottom:6px">⏳ ${e.tiers_attente} opération(s) en attente${e.tiers_attente_retard ? `, dont ${e.tiers_attente_retard} depuis plus de ${e.tiers_alerte_jours} jours` : ''}</div>` : ''}<table class="tableau">${(e.tiers || []).map((t) => `<tr><td>${esc(t.nom)}</td><td><b>${argent(t.solde)}</b></td></tr>`).join('') || '<tr><td>Aucun tiers</td><td></td></tr>'}</table>
       <div class="mini">Cet argent appartient aux tiers : il n'est pas compté dans le résultat.</div>`;
  return `<details class="carte" ${ouvert ? 'open' : ''}>
    <summary><b>${puce(x.filiale_id)}${esc(x.filiale_nom)}</b> · résultat <b class="${x.resultat >= 0 ? 'positif' : 'negatif'}">${argent(x.resultat)}</b>${e.points_a_valider || e.achats_a_valider ? ' · ⚠️ à valider' : ''}</summary>
    <table class="tableau" style="margin-top:8px">
      <tr><td>Produits</td><td>${argent(x.chiffre_affaires)}</td></tr>
      ${prods.map(([k, v]) => `<tr class="sous"><td>${esc(LIBELLES_PRODUITS[k] || k)}</td><td>${argent(v)}</td></tr>`).join('')}
      <tr><td>Dépenses et pertes</td><td>− ${argent(x.total_depenses)}</td></tr>
      ${cats.map(([k, v]) => `<tr class="sous"><td>${esc(CATEGORIES[k] || k)}</td><td>− ${argent(v)}</td></tr>`).join('')}
      <tr class="fort"><td>Résultat</td><td class="${x.resultat >= 0 ? 'positif' : 'negatif'}">${argent(x.resultat)}</td></tr>
    </table>
    <h3>Situation actuelle</h3>
    ${situation}
  </details>`;
}

function echelle(max) {
  if (!(max > 0)) return { pas: 1, haut: 1 };
  const brut = max / 4;
  const p = Math.pow(10, Math.floor(Math.log10(brut)));
  const m = brut / p;
  const pas = (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
  return { pas, haut: pas * Math.ceil(max / pas) };
}

function libelleCle(cle, gran, long) {
  const [y, m, j] = cle.split('-').map(Number);
  if (gran === 'mois') return new Date(y, m - 1, 1).toLocaleDateString('fr-FR', long ? { month: 'long', year: 'numeric' } : { month: 'short' });
  return new Date(y, m - 1, j).toLocaleDateString('fr-FR', long ? { weekday: 'long', day: 'numeric', month: 'long' } : { day: '2-digit', month: '2-digit' });
}

// Barres empilées : une couleur par activité, 2 px d'écart entre les segments, haut arrondi
function dessinerGraphe() {
  const z = $('#graphe');
  const d = S.tb.data;
  if (!z || !d) return;
  const fil = d.filiales.map((f) => f.id);
  const totaux = d.series.map((s) => fil.reduce((t, f) => t + (s.valeurs[f] ? s.valeurs[f].ca : 0), 0));
  const max = Math.max(0, ...totaux);
  if (!(max > 0)) { z.innerHTML = '<div class="vide">Aucune vente sur la période</div>'; return; }
  const W = Math.max(z.clientWidth || 320, 260), H = 190, mg = { g: 44, d: 4, h: 8, b: 24 };
  const { pas, haut } = echelle(max);
  const n = d.series.length;
  const bande = (W - mg.g - mg.d) / n;
  const lb = Math.max(2, Math.min(32, bande * 0.64));
  const y = (v) => mg.h + (H - mg.h - mg.b) * (1 - v / haut);
  let svg = '';
  for (let v = 0; v <= haut + 1e-9; v += pas) {
    svg += `<line x1="${mg.g}" x2="${W - mg.d}" y1="${y(v)}" y2="${y(v)}" stroke="${v === 0 ? '#c3c8c5' : '#eceeed'}" stroke-width="1"/>`;
    svg += `<text x="${mg.g - 6}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="#6b7370">${compact(v)}</text>`;
  }
  const cadence = Math.max(1, Math.ceil(n / 6));
  d.series.forEach((s, i) => {
    const x0 = mg.g + i * bande + (bande - lb) / 2;
    const segs = fil.map((f) => ({ f, v: s.valeurs[f] ? s.valeurs[f].ca : 0 })).filter((g) => g.v > 0);
    let base = 0;
    segs.forEach((g, j) => {
      const y1 = y(base + g.v);
      const h = y(base) - y1 - (j > 0 ? 2 : 0);
      base += g.v;
      if (h <= 0.5) return;
      const r = j === segs.length - 1 && lb >= 6 ? Math.min(4, lb / 2, h) : 0;
      svg += r
        ? `<path d="M${x0},${y1 + h} V${y1 + r} Q${x0},${y1} ${x0 + r},${y1} H${x0 + lb - r} Q${x0 + lb},${y1} ${x0 + lb},${y1 + r} V${y1 + h} Z" fill="${couleurFiliale(g.f)}"/>`
        : `<rect x="${x0}" y="${y1}" width="${lb}" height="${h}" fill="${couleurFiliale(g.f)}"/>`;
    });
    if (i % cadence === 0) svg += `<text x="${mg.g + i * bande + bande / 2}" y="${H - 7}" text-anchor="middle" font-size="11" fill="#6b7370">${esc(libelleCle(s.cle, d.granularite))}</text>`;
    svg += `<rect class="zone" data-i="${i}" x="${mg.g + i * bande}" y="${mg.h}" width="${bande}" height="${H - mg.h - mg.b}" fill="transparent"/>`;
  });
  z.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Chiffre d'affaires par ${d.granularite}, voir le tableau Par activité pour les valeurs">${svg}</svg>`;
}

function infobulle(ev) {
  const zone = ev.target.closest && ev.target.closest('rect.zone');
  const bulle = $('#infobulle');
  const d = S.tb.data;
  if (!bulle || !d) return;
  document.querySelectorAll('#graphe rect.zone').forEach((r) => r.setAttribute('fill', 'transparent'));
  if (!zone) { bulle.hidden = true; return; }
  zone.setAttribute('fill', 'rgba(0,0,0,0.05)');
  const s = d.series[Number(zone.dataset.i)];
  const lignes = d.filiales.map((f) => ({ f, v: s.valeurs[f.id] || { ca: 0, marge: 0, nb: 0 } }));
  const total = lignes.reduce((t, l) => t + l.v.ca, 0);
  bulle.innerHTML = `<div class="titre" style="margin-bottom:4px">${esc(libelleCle(s.cle, d.granularite, true))}</div>
    ${lignes.map((l) => `<div style="display:flex;justify-content:space-between;gap:12px"><span>${puce(l.f.id)}${esc(l.f.nom)}</span><b>${argent(l.v.ca)}</b></div>`).join('')}
    ${lignes.length > 1 ? `<div style="display:flex;justify-content:space-between;gap:12px;border-top:1px solid var(--bord);margin-top:4px;padding-top:4px"><span>Total</span><b>${argent(total)}</b></div>` : ''}`;
  bulle.hidden = false;
  const carte = bulle.parentElement.getBoundingClientRect();
  const r = zone.getBoundingClientRect();
  const x = r.left - carte.left + r.width / 2;
  const largeur = bulle.offsetWidth;
  bulle.style.left = Math.max(6, Math.min(carte.width - largeur - 6, x - largeur / 2)) + 'px';
  bulle.style.top = '58px';
}
document.addEventListener('pointermove', (ev) => { if (S.vue === 'tableau' && ev.pointerType === 'mouse') infobulle(ev); });
document.addEventListener('pointerdown', (ev) => { if (S.vue === 'tableau') infobulle(ev); });

// ---------- Mobile money : point de caisse ----------
const comptesActifs = (f = filialeActive()) => S.comptesMM.filter((c) => c.filiale_id === f && c.actif !== false).sort((a, b) => a.ordre - b.ordre);
const badgeEcart = (e) => (Math.abs(e) < 0.005 ? '<span class="etat A_LIVRER">✔ Juste</span>'
  : e > 0 ? `<span class="etat EN_ATTENTE">Excédent +${argent(e)}</span>` : `<span class="etat ERREUR">Manquant −${argent(-e)}</span>`);
const classeStatut = (s) => ({ A_VALIDER: 'EN_ATTENTE', OK: 'A_LIVRER', VALIDE: 'A_LIVRER', EXPLIQUE: 'A_LIVRER', INVESTIGATION: 'EN_ATTENTE', PERTE: 'ERREUR', EXCEDENT: 'A_LIVRER', RETENUE: 'ERREUR', COMPENSE: 'A_LIVRER' }[s] || '');

function vuePoint() {
  const f = filialeActive();
  const comptes = comptesActifs(f);
  const points = S.points.filter((p) => p.filiale_id === f).sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 40);
  return `
    <h2>Point de caisse · ${esc(nomFiliale(f))}</h2>
    <div class="carte"><div class="mini">Fond de roulement (montant attendu)</div>
      <div style="font-size:24px;font-weight:700">${argent(S.fonds[f] || 0)}</div>
      <div class="mini">Fixé par l'administrateur · comparé au total de tous les comptes et de la caisse</div></div>
    ${comptes.length ? `<form id="form-point" class="carte">
      <div class="titre" style="margin-bottom:6px">Soldes réels maintenant</div>
      ${comptes.map((c) => `<label>${esc(c.nom)}</label><input type="number" inputmode="decimal" step="any" name="solde_${esc(c.id)}" data-champ="point-solde" required>`).join('')}
      <label>Transactions en attente (montant, si connu)</label><input type="number" inputmode="decimal" step="any" name="attente_montant">
      <input name="attente_note" placeholder="Détail des transactions en attente (ex. retrait MTN non confirmé)">
      <input name="commentaire" placeholder="Commentaire">
      <div id="resume-point" class="carte" style="margin:4px 0 10px"></div>
      <button class="primaire" type="submit">Enregistrer le point</button>
    </form>` : '<div class="vide">Aucun compte actif. L\'administrateur doit les créer dans l\'onglet « Fond ».</div>'}
    <h3>Historique des points</h3>
    <div class="liste">${points.map(cartePoint).join('') || '<div class="vide">Aucun point pour l\'instant</div>'}</div>`;
}

function cartePoint(p) {
  const admin = role() === 'admin';
  const decidable = admin && !p.local && !FINALES.includes(p.statut);
  const options = ['OK', 'INVESTIGATION', 'EXPLIQUE'].concat(p.ecart < -0.005 ? ['RETENUE', 'PERTE'] : []).concat(p.ecart > 0.005 ? ['COMPENSE', 'EXCEDENT'] : []);
  const soldes = Object.entries(p.soldes || {}).map(([k, v]) => `${esc((compteMM(k) || {}).nom || k)} ${argent(v)}`).join(' · ');
  return `<div class="carte" style="margin:0">
    <div style="display:flex;justify-content:space-between;gap:8px;align-items:center"><div class="titre">${dateCourte(p.date)}</div><span class="etat ${classeStatut(p.statut)}">${esc(STATUTS_POINT[p.statut] || p.statut)}</span></div>
    <div class="sous">Total ${argent(p.total)} · attendu ${argent(p.fond_attendu)} · ${esc(p.utilisateur || '')}${p.local ? ' · pas encore envoyé' : ''}</div>
    <div style="margin:6px 0">${badgeEcart(p.ecart)}</div>
    <div class="mini">${soldes}</div>
    ${p.attente_montant || p.attente_note ? `<div class="mini">En attente : ${p.attente_montant ? argent(p.attente_montant) : ''} ${esc(p.attente_note || '')}</div>` : ''}
    ${p.commentaire ? `<div class="mini">💬 ${esc(p.commentaire)}</div>` : ''}
    ${p.decision_note ? `<div class="mini">Décision : ${esc(p.decision_note)}${p.valide_par ? ' (' + esc(p.valide_par) + ')' : ''}</div>` : ''}
    ${decidable ? `<div class="grille2" style="margin-top:8px">
      <select data-decision="${esc(p.id)}">${options.map((o) => `<option value="${o}" ${o === (p.statut === 'A_VALIDER' ? (Math.abs(p.ecart) < 0.005 ? 'OK' : 'INVESTIGATION') : p.statut) ? 'selected' : ''}>${STATUTS_POINT[o]}</option>`).join('')}</select>
      <input data-note-point="${esc(p.id)}" placeholder="Note (origine de l'écart…)" value="${esc(p.decision_note || '')}"></div>
      <button class="petit ok" style="width:100%" data-action="valider-point" data-id="${esc(p.id)}">Valider la décision</button>` : ''}
  </div>`;
}

function majResumePoint() {
  const z = $('#resume-point');
  const form = $('#form-point');
  if (!z || !form) return;
  const f = filialeActive();
  const champs = [...form.querySelectorAll('[data-champ="point-solde"]')];
  const saisis = champs.filter((c) => c.value !== '');
  const total = saisis.reduce((t, c) => t + nombre(c.value), 0);
  const fond = S.fonds[f] || 0;
  z.innerHTML = `<table class="tableau">
    <tr><td>Total des soldes</td><td>${argent(total)}</td></tr>
    <tr><td>Fond de roulement attendu</td><td>${argent(fond)}</td></tr>
    <tr class="fort"><td>Écart</td><td>${saisis.length === champs.length ? badgeEcart(arr(total - fond)) : `<span class="mini">${champs.length - saisis.length} compte(s) à saisir</span>`}</td></tr></table>`;
}

async function enregistrerPoint(form) {
  const fd = new FormData(form);
  const soldes = {};
  for (const c of comptesActifs()) {
    const v = fd.get('solde_' + c.id);
    if (v === '' || v === null) { toast('Saisissez le solde de « ' + c.nom + ' »', true); return; }
    soldes[c.id] = nombre(v);
  }
  const id = nouvelId('PT');
  const total = Object.values(soldes).reduce((t, v) => t + v, 0);
  const ecart = arr(total - (S.fonds[filialeActive()] || 0));
  await mettreEnFile('POINT', { id, filiale_id: filialeActive(), soldes, attente_montant: nombre(fd.get('attente_montant')), attente_note: fd.get('attente_note').trim(), commentaire: fd.get('commentaire').trim() });
  const p = { ecart };
  toast('Point enregistré · ' + (Math.abs(p.ecart) < 0.005 ? 'caisse juste ✔' : p.ecart > 0 ? 'excédent ' + argent(p.ecart) : 'manquant ' + argent(-p.ecart)));
  rafraichirVue(true);
}

async function validerPoint(id) {
  const decision = document.querySelector(`[data-decision="${id}"]`).value;
  const note = document.querySelector(`[data-note-point="${id}"]`).value.trim();
  const p = S.points.find((x) => x.id === id);
  const msgMM = { PERTE: 'Valider la perte', EXCEDENT: 'Valider l\'excédent', RETENUE: 'Retenir le manquant sur le salaire de ' + (p.utilisateur || ''), COMPENSE: 'Compenser l\'excédent avec ce que doit ' + (p.utilisateur || '') }[decision];
  if (msgMM && !window.confirm(`${msgMM} : ${argent(Math.abs(p.ecart))} ?\nLe fond de roulement va ${p.ecart < 0 ? 'baisser' : 'monter'} du même montant. Cette décision est définitive.`)) return;
  try {
    await apiConnecte({ action: 'validerPoint', data: { point_id: id, decision, note } });
    toast('Décision enregistrée ✔');
    await synchroniser();
  } catch (e) { toast(messageReseau(e), true); }
}


// ---------- Caisse espèces (point de caisse des filiales à stock) ----------
// Une caisse par personne et par filiale : gardé au dernier point + ventes en espèces − dépenses payées avec la caisse
const aUneCaisse = (f) => role() !== 'livreur' && genreFiliale(f) === 'stock';
function caisseDe(f) {
  if (!f || !aUneCaisse(f)) return null;
  if (!S.caisse[f]) S.caisse[f] = { report: 0, depuis: '', ventes: [], depenses: [] };
  return S.caisse[f];
}

function ajouterVenteCaisse(op) {
  const d = op.data;
  if (d.point_caisse) {
    // Vente oubliée : l'argent était déjà dans la caisse comptée à ce point
    const p = S.pointsCaisse.find((x) => x.id === d.point_caisse);
    if (p && !(p.regul_local || []).includes(d.id)) {
      p.regul_local = (p.regul_local || []).concat(d.id);
      p.attendu = arr(p.attendu + d.total); p.ventes_especes = arr(p.ventes_especes + d.total); p.ecart = arr(p.compte - p.attendu); p.nb_ventes += 1; p.regularise = arr((p.regularise || 0) + d.total);
    }
    return;
  }
  const c = caisseDe(d.filiale_id);
  if (!c || c.ventes.find((v) => v.id === d.id)) return;
  c.ventes.push({ id: d.id, date: op.date, client_nom: (client(d.client_id) || {}).nom || 'Client comptoir', total: d.total, paiement: d.paiement || 'ESPECES',
    articles: d.lignes.map((l) => ((article(l.article_id) || {}).designation || l.article_id) + ' × ' + qte(l.quantite)).join(', '), local: true });
}

function contenuCaisse(f) {
  const c = caisseDe(f) || { report: 0, depuis: '', ventes: [], depenses: [] };
  const especes = arr(c.ventes.reduce((t, v) => (v.paiement === 'MOBILE' ? t : t + Number(v.total || 0)), 0));
  const mobile = arr(c.ventes.reduce((t, v) => (v.paiement === 'MOBILE' ? t + Number(v.total || 0) : t), 0));
  const depenses = arr(c.depenses.reduce((t, x) => t + Number(x.montant || 0), 0));
  return { report: Number(c.report) || 0, depuis: c.depuis, especes, mobile, depenses, attendu: arr((Number(c.report) || 0) + especes - depenses), nb: c.ventes.length, ventes: c.ventes, listeDepenses: c.depenses };
}

// Montant remis à l'administrateur selon les réglages : tout sauf le fond gardé, ou le montant choisi par la personne
function calculRemis(compte, saisi) {
  const p = S.parametresCaisse || { fond_caisse: 0, remise: 'TOTALE' };
  const defaut = Math.max(compte - (Number(p.fond_caisse) || 0), 0);
  if (p.remise !== 'LIBRE' || saisi === undefined || saisi === null || saisi === '') return arr(defaut);
  return arr(Number(saisi));
}

function vueCaisse() {
  const admin = role() === 'admin';
  if (!admin) S.sous.caisse = 'ma';
  const onglets = admin ? ongletsSous('caisse', [['ma', 'Ma caisse'], ['toutes', 'Toutes les caisses'], ['ecarts', 'Écarts & paie'], ['reglages', 'Réglages']]) : '';
  const sous = { ma: vueMaCaisse, toutes: vueToutesCaisses, ecarts: vueEcarts, reglages: vueReglagesCaisse }[S.sous.caisse] || vueMaCaisse;
  return onglets + sous();
}

function vueMaCaisse() {
  const f = filialeActive();
  const c = contenuCaisse(f);
  const p = S.parametresCaisse;
  const admin = role() === 'admin';
  const ventes = c.ventes.slice().sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const mesPoints = S.pointsCaisse.filter((x) => x.filiale_id === f && x.caissier === user().login).sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 15);
  return `
    <h2>Ma caisse · ${esc(nomFiliale(f))}</h2>
    <div class="carte">
      <div class="mini">${c.depuis ? 'Depuis le dernier point du ' + dateCourte(c.depuis) : 'Aucun point de caisse pour l\'instant'}</div>
      <table class="tableau" style="margin-top:6px">
        ${c.report ? `<tr><td>Gardé en caisse au dernier point</td><td>${argent(c.report)}</td></tr>` : ''}
        <tr><td>Ventes en espèces (${c.ventes.filter((v) => v.paiement !== 'MOBILE').length})</td><td>${argent(c.especes)}</td></tr>
        ${c.depenses ? `<tr><td>Dépenses payées avec la caisse</td><td>− ${argent(c.depenses)}</td></tr>` : ''}
        <tr class="fort"><td>Espèces attendues</td><td>${argent(c.attendu)}</td></tr>
      </table>
      ${c.mobile ? `<div class="mini" style="margin-top:6px">📱 Ventes payées par mobile money : <b>${argent(c.mobile)}</b> (pas dans la caisse)</div>` : ''}
    </div>
    <form id="form-caisse" class="carte">
      <div class="titre" style="margin-bottom:6px">Faire le point</div>
      <label>Espèces comptées maintenant</label>
      <input name="compte" type="number" inputmode="decimal" min="0" step="any" data-champ="caisse" required>
      ${p.remise === 'LIBRE' ? `<label>Montant remis à l'administrateur</label>
      <input name="remis" type="number" inputmode="decimal" min="0" step="any" data-champ="caisse" placeholder="Par défaut : tout${p.fond_caisse ? ' sauf ' + argent(p.fond_caisse) : ''}">` : ''}
      <input name="commentaire" placeholder="Commentaire (ex. billet douteux, monnaie due…)">
      <div id="resume-caisse" class="carte" style="margin:4px 0 10px"></div>
      <button class="primaire" type="submit">${admin ? 'Enregistrer le point' : 'Envoyer le point à l\'administrateur'}</button>
      <p class="mini">${admin ? 'Votre point est validé d\'office ; un écart est enregistré directement en perte ou en excédent.' : 'L\'administrateur valide le point quand il reçoit l\'argent. Votre caisse repart alors de zéro'}${!admin && p.fond_caisse ? ' (en gardant ' + argent(p.fond_caisse) + ' pour la monnaie)' : !admin ? '' : ''}${admin ? '' : '.'}</p>
    </form>
    <h3>Ventes depuis le dernier point (${c.nb})</h3>
    <div class="liste">${ventes.map((v) => `<div class="element" data-action="voir-vente" data-id="${esc(v.id)}" style="cursor:pointer"><div>
        <div class="titre">${heure(v.date)} · ${esc(v.client_nom)}</div>
        <div class="sous">${new Date(v.date).toDateString() === new Date().toDateString() ? 'aujourd\'hui' : jourCourt(v.date)}${v.local ? ' · pas encore envoyée' : ''}</div>
        <div class="mini" id="art-${esc(v.id)}" hidden>${esc(v.articles || '')}</div></div>
        <span style="text-align:right"><b>${argent(v.total)}</b><br><span class="mini">${v.paiement === 'MOBILE' ? '📱 mobile' : '💵 espèces'}</span></span></div>`).join('') || '<div class="vide">Aucune vente depuis le dernier point</div>'}</div>
    ${c.listeDepenses.length ? `<h3>Dépenses payées avec la caisse</h3><div class="liste">${c.listeDepenses.map((x) => `<div class="element"><div><div class="titre">${esc(x.libelle || '')}</div><div class="sous">${dateCourte(x.date)}${x.local ? ' · pas encore envoyée' : ''}</div></div><b>− ${argent(x.montant)}</b></div>`).join('')}</div>` : ''}
    <h3>Mes points de caisse</h3>
    ${S.mesEcarts.solde_a_retenir > 0.005 ? `<div class="alerte" style="margin-bottom:8px">À retenir sur votre salaire : <b>${argent(S.mesEcarts.solde_a_retenir)}</b> (détail dans Plus)</div>` : ''}
    <div class="liste">${mesPoints.map((x) => carteCaisse(x, false)).join('') || '<div class="vide">Aucun point pour l\'instant</div>'}</div>`;
}

function majResumeCaisse() {
  const z = $('#resume-caisse');
  const form = $('#form-caisse');
  if (!z || !form) return;
  const c = contenuCaisse(filialeActive());
  const saisi = form.compte.value;
  if (saisi === '') { z.innerHTML = `<div class="mini">Comptez vos billets et pièces puis tapez le montant. Attendu : <b>${argent(c.attendu)}</b></div>`; return; }
  const compte = nombre(saisi);
  const remis = calculRemis(compte, form.remis ? form.remis.value : '');
  const horsLimite = remis < 0 || remis > compte;
  z.innerHTML = `<table class="tableau">
    <tr><td>Espèces comptées</td><td>${argent(compte)}</td></tr>
    <tr><td>Espèces attendues</td><td>${argent(c.attendu)}</td></tr>
    <tr class="fort"><td>Écart</td><td>${badgeEcart(arr(compte - c.attendu))}</td></tr>
    <tr><td>Remis à l'administrateur</td><td>${horsLimite ? '<span class="negatif">entre 0 et le montant compté</span>' : argent(remis)}</td></tr>
    <tr><td>Reste dans la caisse</td><td>${horsLimite ? '—' : argent(compte - remis)}</td></tr></table>`;
}

async function enregistrerPointCaisse(form) {
  const f = filialeActive();
  if (form.compte.value === '') { toast('Tapez le montant compté', true); return; }
  const compte = nombre(form.compte.value);
  if (!(compte >= 0)) { toast('Montant compté invalide', true); return; }
  const saisi = form.remis ? form.remis.value : '';
  const remis = calculRemis(compte, saisi);
  if (remis < 0 || remis > compte) { toast('Le montant remis doit être entre 0 et le montant compté', true); return; }
  const ecart = arr(compte - contenuCaisse(f).attendu);
  const data = { id: nouvelId('PC'), filiale_id: f, compte, commentaire: form.commentaire.value.trim() };
  if (S.parametresCaisse.remise === 'LIBRE') data.remis = remis;
  await mettreEnFile('POINT_CAISSE', data);
  toast('Point de caisse enregistré · ' + (Math.abs(ecart) < 0.005 ? 'caisse juste ✔' : ecart > 0 ? 'excédent ' + argent(ecart) : 'manquant ' + argent(-ecart)) + ' · remis ' + argent(remis));
  rafraichirVue(true);
}

function carteCaisse(p, avecNom) {
  const admin = role() === 'admin';
  const decidable = admin && avecNom && !p.local && !FINALES.includes(p.statut); // décisions dans « Toutes les caisses »
  const options = ['VALIDE', 'INVESTIGATION', 'EXPLIQUE'].concat(p.ecart < -0.005 ? ['RETENUE', 'PERTE'] : []).concat(p.ecart > 0.005 ? ['COMPENSE', 'EXCEDENT'] : []);
  const regularisable = !p.local && (p.statut === 'A_VALIDER' || p.statut === 'INVESTIGATION') && p.ecart > 0.005 && (admin || p.caissier === user().login);
  const defaut = p.statut === 'A_VALIDER' ? (Math.abs(p.ecart) < 0.005 ? 'VALIDE' : 'INVESTIGATION') : p.statut;
  const classe = classeStatut(p.statut);
  return `<div class="carte" style="margin:0">
    <div style="display:flex;justify-content:space-between;gap:8px;align-items:center"><div class="titre">${avecNom ? esc(p.caissier_nom || p.caissier) + ' · ' : ''}${dateCourte(p.date)}</div><span class="etat ${classe}">${esc(STATUTS_CAISSE[p.statut] || p.statut)}</span></div>
    <div class="sous">${avecNom ? esc(nomFiliale(p.filiale_id)) + ' · ' : ''}compté ${argent(p.compte)} · attendu ${argent(p.attendu)}${p.local ? ' · pas encore envoyé' : ''}</div>
    <div style="margin:6px 0">${badgeEcart(p.ecart)}</div>
    <div class="mini">${p.nb_ventes} vente(s) · espèces ${argent(p.ventes_especes)}${p.ventes_mobile ? ' · mobile ' + argent(p.ventes_mobile) : ''}${p.depenses ? ' · dépenses − ' + argent(p.depenses) : ''}${p.report ? ' · gardé avant ' + argent(p.report) : ''}</div>
    <div class="mini">Remis <b>${argent(p.remis)}</b>${p.garde ? ' · gardé en caisse ' + argent(p.garde) : ''}</div>
    ${p.regularise ? `<div class="mini">🧾 Ventes oubliées rattachées : ${argent(p.regularise)}</div>` : ''}
    ${p.commentaire ? `<div class="mini">💬 ${esc(p.commentaire)}</div>` : ''}
    ${p.decision_note ? `<div class="mini">Décision : ${esc(p.decision_note)}${p.valide_par ? ' (' + esc(p.valide_par) + ')' : ''}</div>` : ''}
    ${decidable ? `<div class="grille2" style="margin-top:8px">
      <select data-decision-caisse="${esc(p.id)}">${options.map((o) => `<option value="${o}" ${o === defaut ? 'selected' : ''}>${STATUTS_CAISSE[o]}</option>`).join('')}</select>
      <input data-note-caisse="${esc(p.id)}" placeholder="Note (argent reçu, origine de l'écart…)" value="${esc(p.decision_note || '')}"></div>
      <button class="petit ok" style="width:100%" data-action="valider-caisse" data-id="${esc(p.id)}">Valider la décision</button>` : ''}
    ${regularisable ? `<button class="petit" style="width:100%;margin-top:6px" data-action="vente-oubliee" data-id="${esc(p.id)}">🧾 Excédent = vente oubliée ? L'enregistrer</button>` : ''}
  </div>`;
}

function vueToutesCaisses() {
  const caisses = S.caisses.slice().sort((a, b) => nomFiliale(a.filiale_id).localeCompare(nomFiliale(b.filiale_id), 'fr') || String(a.caissier_nom).localeCompare(String(b.caissier_nom), 'fr'));
  const total = arr(caisses.reduce((t, c) => t + c.attendu, 0));
  const aValider = S.pointsCaisse.filter((p) => p.statut === 'A_VALIDER' || p.statut === 'INVESTIGATION').sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const aRecevoir = arr(S.pointsCaisse.filter((p) => p.statut === 'A_VALIDER').reduce((t, p) => t + p.remis, 0));
  const recents = S.pointsCaisse.filter((p) => p.statut !== 'A_VALIDER' && p.statut !== 'INVESTIGATION').sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 20);
  const filiales = [...new Set(caisses.map((c) => c.filiale_id))];
  return `
    <h2>Toutes les caisses</h2>
    <div class="grille2">
      <div class="carte"><div class="mini">Espèces dans les caisses</div><div style="font-size:22px;font-weight:700">${argent(total)}</div><div class="mini">attendu, d'après les ventes</div></div>
      <div class="carte"><div class="mini">Remises à recevoir</div><div style="font-size:22px;font-weight:700">${argent(aRecevoir)}</div><div class="mini">${S.pointsCaisse.filter((p) => p.statut === 'A_VALIDER').length} point(s) à valider</div></div>
    </div>
    ${filiales.length ? `<div class="carte"><table class="tableau">
      <tr class="sous"><td><b>Personne</b></td><td><b>Dans la caisse</b></td></tr>
      ${filiales.map((f) => `<tr><td colspan="2"><b>${esc(nomFiliale(f))}</b></td></tr>` + caisses.filter((c) => c.filiale_id === f).map((c) => `<tr><td>${esc(c.caissier_nom)}<div class="mini">${c.nb_ventes} vente(s)${c.mobile ? ' · mobile ' + argent(c.mobile) : ''}${c.depuis ? ' · dernier point ' + jourCourt(c.depuis) : ''}</div></td><td>${argent(c.attendu)}</td></tr>`).join('')).join('')}
      <tr class="fort"><td>Total</td><td>${argent(total)}</td></tr></table>
      <div class="mini" style="margin-top:6px">Mis à jour à chaque synchronisation. Une caisse apparaît dès qu'une vente y est enregistrée.</div></div>` : '<div class="vide">Aucune caisse ouverte pour l\'instant</div>'}
    <h3>Points à valider (${aValider.length})</h3>
    <div class="liste">${aValider.map((p) => carteCaisse(p, true)).join('') || '<div class="vide">Rien à valider 🎉</div>'}</div>
    <h3>Derniers points traités</h3>
    <div class="liste">${recents.map((p) => carteCaisse(p, true)).join('') || '<div class="vide">Aucun</div>'}</div>`;
}

function vueReglagesCaisse() {
  const p = S.parametresCaisse;
  return `
    <h2>Réglages des caisses</h2>
    <form id="form-param-caisse" class="carte">
      <label>Remise de l'argent au point</label>
      <select name="remise">
        <option value="TOTALE" ${p.remise === 'TOTALE' ? 'selected' : ''}>Totale : tout est remis (sauf le montant gardé ci-dessous)</option>
        <option value="LIBRE" ${p.remise === 'LIBRE' ? 'selected' : ''}>Partielle : la personne indique combien elle remet</option>
      </select>
      <label>Montant gardé en caisse pour la monnaie</label>
      <input name="fond_caisse" type="number" inputmode="decimal" min="0" step="any" value="${esc(p.fond_caisse || 0)}">
      <label>Paiement par mobile money accepté à la vente</label>
      <div class="carte" style="margin:4px 0 10px;padding:6px 12px">${S.filiales.filter((x) => genreFiliale(x.id) === 'stock').map((x) => `<label class="case" style="margin:6px 0"><input type="checkbox" name="paiement_mobile" value="${esc(x.id)}" ${(p.paiement_mobile || []).includes(x.id) ? 'checked' : ''}> ${esc(x.nom)}</label>`).join('')}
        <div class="mini">Décoché : tout est payé en espèces, le choix n'apparaît pas à la vente.</div></div>
      <button class="primaire" type="submit">Enregistrer</button>
      <p class="mini">Ce montant reste dans la caisse après chaque point et sert de départ au point suivant. Mettez 0 pour que la caisse reparte à zéro. Les réglages valent pour toutes les caisses.</p>
    </form>`;
}

async function validerPointCaisse(id) {
  const decision = document.querySelector(`[data-decision-caisse="${id}"]`).value;
  const note = document.querySelector(`[data-note-caisse="${id}"]`).value.trim();
  const p = S.pointsCaisse.find((x) => x.id === id);
  const msg = { PERTE: `Enregistrer la perte de ${argent(Math.abs(p.ecart))} ?\nElle sera comptée dans le résultat de « ${nomFiliale(p.filiale_id)} ».`,
    EXCEDENT: `Enregistrer l'excédent de ${argent(p.ecart)} ?\nIl sera compté en recette de « ${nomFiliale(p.filiale_id)} ».`,
    RETENUE: `Retenir ${argent(Math.abs(p.ecart))} sur le salaire de ${p.caissier_nom || p.caissier} ?`,
    COMPENSE: `Compenser l'excédent de ${argent(p.ecart)} avec ce que doit ${p.caissier_nom || p.caissier} ?` }[decision];
  if (msg && !window.confirm(msg + '\nCette décision est définitive.')) return;
  try {
    await apiConnecte({ action: 'validerPointCaisse', data: { point_id: id, decision, note } });
    toast('Décision enregistrée ✔');
    await synchroniser();
  } catch (e) { toast(messageReseau(e), true); }
}


// ---------- Écarts par caissier, retenues sur salaire et fiches de paie ----------
const moisLong = (m) => { const [a, n] = String(m).split('-').map(Number); const t = new Date(a, n - 1, 1).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }); return t.charAt(0).toUpperCase() + t.slice(1); };
const moisCourant = () => aujourdhui().slice(0, 7);
const mobileActif = (f) => (S.parametresCaisse.paiement_mobile || []).includes(f);
const trouverFiche = (id) => ((S.ecarts.data || {}).caissiers || []).flatMap((c) => c.fiches).concat(S.mesEcarts.fiches || []).find((f) => f.id === id) || null;
const libelleEcart = (e) => (e.genre === 'MM' ? '📱 ' : '💰 ') + esc(nomFiliale(e.filiale_id)) + ' · ' + jourCourt(e.date);

async function chargerEcarts() {
  const d = new Date();
  const per = S.ecarts.periode === 'mois_dernier'
    ? { debut: ymd(new Date(d.getFullYear(), d.getMonth() - 1, 1)), fin: ymd(new Date(d.getFullYear(), d.getMonth(), 0)) }
    : S.ecarts.periode === 'annee' ? { debut: ymd(new Date(d.getFullYear(), 0, 1)), fin: aujourdhui() } : { debut: debutMois(), fin: aujourdhui() };
  S.ecarts.chargement = true; S.ecarts.erreur = '';
  rafraichirVue(true);
  try { S.ecarts.data = await apiConnecte({ action: 'ecartsCaissiers', data: per }); }
  catch (e) { S.ecarts.erreur = messageReseau(e); }
  S.ecarts.chargement = false;
  if (S.vue === 'caisse' && S.sous.caisse === 'ecarts') { rafraichirVue(true); majNetFiche(); }
}

function vueEcarts() {
  const E = S.ecarts;
  if (!E.data && !E.chargement && !E.erreur) setTimeout(chargerEcarts, 0);
  const liste = ((E.data || {}).caissiers || []).slice().sort((a, b) => a.solde_a_retenir - b.solde_a_retenir || a.net - b.net).reverse();
  const totalRet = arr(liste.reduce((t, c) => t + Math.max(c.solde_a_retenir, 0), 0));
  return `${S.bulletin ? bulletin(S.bulletin) : ''}
    <h2>Écarts par caissier & paie</h2>
    <div class="onglets">${[['mois', 'Ce mois'], ['mois_dernier', 'Mois dernier'], ['annee', 'Cette année']].map(([k, n]) => `<button data-ecarts-periode="${k}" class="${E.periode === k ? 'actif' : ''}">${n}</button>`).join('')}
      <button data-action="charger-ecarts">↻</button></div>
    ${E.chargement ? '<div class="vide">Calcul en cours…</div>' : ''}
    ${E.erreur ? `<div class="alerte">${esc(E.erreur)}</div>` : ''}
    ${E.data ? `<div class="carte"><table class="tableau tb">
      <tr><th>Personne</th><th>Manquants</th><th>Excédents</th><th>À retenir</th></tr>
      ${liste.map((c) => `<tr><td>${esc(c.nom)}${c.a_decider ? ' <span class="etat EN_ATTENTE">' + c.a_decider + '</span>' : ''}</td><td class="${c.manquants < 0 ? 'negatif' : ''}">${compact(c.manquants)}</td><td>${compact(c.excedents)}</td><td><b>${compact(Math.max(c.solde_a_retenir, 0))}</b></td></tr>`).join('')}
      <tr class="fort"><td>Total à retenir</td><td></td><td></td><td>${compact(totalRet)}</td></tr></table>
      <div class="mini" style="margin-top:6px">Du ${jourLong(E.data.debut)} au ${jourLong(E.data.fin)} · caisses espèces 💰 et mobile money 📱. « À retenir » = manquants mis en retenue − excédents compensés − retenues déjà faites (toutes périodes). Le chiffre orange = écarts encore à décider.</div></div>
      ${liste.map(carteEmploye).join('')}` : ''}`;
}

function carteEmploye(c) {
  const ouvert = S.ecarts.fiche === c.login;
  return `<details class="carte" ${ouvert ? 'open' : ''}>
    <summary><b>${esc(c.nom)}</b> · ${esc(c.role)}${c.solde_a_retenir > 0.005 ? ` · à retenir <b class="negatif">${argent(c.solde_a_retenir)}</b>` : ''}</summary>
    <div class="mini" style="margin-top:6px">Salaire de base : ${c.salaire ? argent(c.salaire) : 'non renseigné'} · ${c.nb_points} point(s) sur la période · net des écarts ${argent(c.net)}${c.solde_a_retenir < -0.005 ? ' · crédit de compensation ' + argent(-c.solde_a_retenir) : ''}</div>
    ${c.ecarts.length ? `<table class="tableau" style="margin-top:6px">${c.ecarts.map((e) => `<tr><td>${libelleEcart(e)}<div class="mini">${esc((e.genre === 'MM' ? STATUTS_POINT : STATUTS_CAISSE)[e.statut] || e.statut)}${e.commentaire ? ' · 💬 ' + esc(e.commentaire) : ''}${e.decision_note ? ' · ' + esc(e.decision_note) : ''}</div></td><td>${badgeEcart(e.ecart)}</td></tr>`).join('')}</table>` : '<div class="mini" style="margin-top:6px">Aucun écart sur la période.</div>'}
    ${c.fiches.length ? `<div class="titre" style="margin-top:10px">Fiches de paie</div><div class="liste">${c.fiches.slice().reverse().map((f) => `<div class="element"><div><div class="titre">${moisLong(f.mois)}${f.statut === 'ANNULEE' ? ' <span class="etat ERREUR">annulée</span>' : ''}</div><div class="sous">net ${argent(f.net)}${f.retenue_caisse ? ' · retenue ' + argent(f.retenue_caisse) : ''}</div></div>
      <span><button class="petit" data-action="voir-bulletin" data-id="${esc(f.id)}">Voir</button>${f.statut !== 'ANNULEE' ? ` <button class="petit danger" data-action="annuler-fiche" data-id="${esc(f.id)}">Annuler</button>` : ''}</span></div>`).join('')}</div>` : ''}
    <div class="actions"><button class="ok" data-action="ouvrir-fiche" data-login="${esc(c.login)}">${ouvert ? 'Fermer' : '🧾 Faire la fiche de paie'}</button></div>
    ${ouvert ? formFiche(c) : ''}
  </details>`;
}

function formFiche(c) {
  const fil = c.filiales.length ? c.filiales : S.filiales.map((x) => x.id);
  const aRetenir = Math.max(c.solde_a_retenir, 0);
  return `<form id="form-fiche" class="carte" data-login="${esc(c.login)}" data-max="${aRetenir}" style="margin-top:8px">
    <div class="grille2">
      <div><label>Mois</label><input name="mois" type="month" value="${moisCourant()}" required></div>
      <div><label>Filiale qui paie</label><select name="filiale_id">${fil.map((id) => `<option value="${esc(id)}">${esc(nomFiliale(id))}</option>`).join('')}</select></div>
      <div><label>Salaire de base</label><input name="salaire_base" type="number" inputmode="decimal" min="0" step="any" value="${c.salaire || ''}" data-champ="fiche" required></div>
      <div><label>Prime</label><input name="prime" type="number" inputmode="decimal" min="0" step="any" value="0" data-champ="fiche"></div>
      <div><label>Retenue manquants (max ${compact(aRetenir)})</label><input name="retenue_caisse" type="number" inputmode="decimal" min="0" max="${aRetenir}" step="any" value="${aRetenir}" data-champ="fiche"></div>
      <div><label>Avance sur salaire</label><input name="avance" type="number" inputmode="decimal" min="0" step="any" value="0" data-champ="fiche"></div>
    </div>
    <input name="note" placeholder="Note (ex. retenue étalée, reste le mois prochain)">
    ${c.salaire ? '' : '<label class="case"><input type="checkbox" name="salaire_defaut" checked> Mémoriser ce salaire de base</label>'}
    <div id="net-fiche" class="total"></div>
    <button class="primaire" type="submit">Valider la fiche de paie</button>
    <p class="mini">La dépense « Salaire » est enregistrée au montant brut (base + prime) dans la filiale choisie. Pour étaler une retenue, mettez une partie seulement : le reste sera proposé le mois suivant.</p>
  </form>`;
}

function majNetFiche() {
  const form = $('#form-fiche');
  const z = $('#net-fiche');
  if (!form || !z) return;
  const v = (n) => nombre(form[n].value);
  const net = arr(v('salaire_base') + v('prime') - v('retenue_caisse') - v('avance'));
  const trop = v('retenue_caisse') > Number(form.dataset.max) + 0.005;
  z.innerHTML = trop ? `<span class="negatif">Retenue au-dessus de ${argent(Number(form.dataset.max))}</span>` : `<span>Net à payer</span><span class="${net < 0 ? 'negatif' : ''}">${argent(net)}</span>`;
}

async function enregistrerFiche(form) {
  const fd = new FormData(form);
  const data = { login: form.dataset.login, mois: fd.get('mois'), filiale_id: fd.get('filiale_id'), salaire_base: nombre(fd.get('salaire_base')), prime: nombre(fd.get('prime')),
    retenue_caisse: nombre(fd.get('retenue_caisse')), avance: nombre(fd.get('avance')), note: fd.get('note').trim(), salaire_defaut: fd.get('salaire_defaut') === 'on' };
  if (data.salaire_base + data.prime - data.retenue_caisse - data.avance < 0) { toast('Le net à payer ne peut pas être négatif', true); return; }
  const b = form.querySelector('button[type=submit]');
  b.disabled = true;
  try {
    const r = await apiConnecte({ action: 'saveFichePaie', data });
    toast('Fiche de paie enregistrée ✔ net ' + argent(r.fiche.net));
    S.ecarts.fiche = '';
    await chargerEcarts();
    S.bulletin = r.fiche;
    rafraichirVue(true);
    window.scrollTo(0, 0);
  } catch (e) { toast(messageReseau(e), true); } finally { b.disabled = false; }
}

async function annulerFiche(id) {
  const f = trouverFiche(id);
  if (!f || !window.confirm(`Annuler la fiche de paie de ${f.nom} (${moisLong(f.mois)}) ?\nLa dépense de salaire passe à 0 et la retenue redevient à retenir.`)) return;
  try { await apiConnecte({ action: 'annulerFichePaie', data: { fiche_id: id } }); toast('Fiche annulée'); S.bulletin = null; await chargerEcarts(); }
  catch (e) { toast(messageReseau(e), true); }
}

// Bulletin imprimable (même mise en page que le relevé des tiers : seul ce bloc s'imprime)
function bulletin(f) {
  return `<div id="releve" class="carte">
    <div style="display:flex;justify-content:space-between;gap:8px"><div style="font-size:17px;font-weight:700">Bulletin de paie · ${esc(moisLong(f.mois))}</div><button class="petit no-print" data-action="fermer-bulletin">✕</button></div>
    <div class="mini">${esc(CFG.NOM_APPLICATION || 'Gestion Stock')} · ${esc(nomFiliale(f.filiale_id))} · édité le ${jourLong(f.cree_le || new Date().toISOString())}${f.statut === 'ANNULEE' ? ' · <b class="negatif">ANNULÉ</b>' : ''}</div>
    <div style="margin:8px 0"><b>${esc(f.nom)}</b> <span class="mini">(${esc(f.login)})</span></div>
    <table class="tableau">
      <tr><td>Salaire de base</td><td>${argent(f.salaire_base)}</td></tr>
      ${f.prime ? `<tr><td>+ Prime</td><td>${argent(f.prime)}</td></tr>` : ''}
      <tr><td>= Salaire brut</td><td>${argent(f.salaire_base + f.prime)}</td></tr>
      ${f.retenue_caisse ? `<tr><td>− Retenue manquants de caisse</td><td>− ${argent(f.retenue_caisse)}</td></tr>` : ''}
      ${f.avance ? `<tr><td>− Avance sur salaire</td><td>− ${argent(f.avance)}</td></tr>` : ''}
      <tr class="fort"><td>Net à payer</td><td>${argent(f.net)}</td></tr>
    </table>
    ${f.reste_a_retenir > 0.005 ? `<div class="mini" style="margin-top:6px">Reste à retenir sur les prochains salaires : <b>${argent(f.reste_a_retenir)}</b></div>` : ''}
    ${f.note ? `<div class="mini" style="margin-top:6px">${esc(f.note)}</div>` : ''}
    <div class="grille2" style="margin-top:26px"><div class="mini">Signature de l'employé<br><br>…………………………</div><div class="mini">Signature de la direction<br><br>…………………………</div></div>
    <div class="actions no-print"><button data-action="imprimer-releve">🖨 Imprimer / PDF</button><button class="ok" data-action="whatsapp-bulletin">WhatsApp</button></div>
  </div>`;
}

function texteBulletin(f) {
  return [`Bulletin de paie – ${moisLong(f.mois)}`, `${f.nom}`, '', `Salaire de base : ${argent(f.salaire_base)}`]
    .concat(f.prime ? [`Prime : +${argent(f.prime)}`] : [])
    .concat(f.retenue_caisse ? [`Retenue manquants de caisse : -${argent(f.retenue_caisse)}`] : [])
    .concat(f.avance ? [`Avance sur salaire : -${argent(f.avance)}`] : [])
    .concat([`Net à payer : ${argent(f.net)}`])
    .concat(f.reste_a_retenir > 0.005 ? [`Reste à retenir : ${argent(f.reste_a_retenir)}`] : []).join('\n');
}

// Plus : ce que chacun voit de ses écarts et de sa paie
function vueMesEcarts() {
  const m = S.mesEcarts;
  if (!m.ecarts.length && !m.fiches.length && !(m.solde_a_retenir > 0)) return '';
  return `<h3>Mes écarts de caisse et ma paie</h3>
    <div class="carte">
      <div>À retenir sur mon salaire : <b class="${m.solde_a_retenir > 0.005 ? 'negatif' : ''}">${argent(Math.max(m.solde_a_retenir, 0))}</b></div>
      ${m.ecarts.length ? `<table class="tableau" style="margin-top:6px">${m.ecarts.slice().reverse().map((e) => `<tr><td>${libelleEcart(e)}<div class="mini">${esc((e.genre === 'MM' ? STATUTS_POINT : STATUTS_CAISSE)[e.statut] || e.statut)}${e.decision_note ? ' · ' + esc(e.decision_note) : ''}</div></td><td>${badgeEcart(e.ecart)}</td></tr>`).join('')}</table>` : ''}
      <div class="mini" style="margin-top:6px">Écarts des 3 derniers mois.</div>
    </div>
    ${m.fiches.length ? `<div class="liste">${m.fiches.slice().reverse().map((f) => `<div class="element"><div><div class="titre">Fiche de paie · ${moisLong(f.mois)}</div><div class="sous">net ${argent(f.net)}</div></div><button class="petit" data-action="voir-bulletin" data-id="${esc(f.id)}">Voir</button></div>`).join('')}</div>` : ''}`;
}

// ---------- Mobile money : achat de crédit ----------
function vueCredit() {
  const f = filialeActive();
  const admin = role() === 'admin';
  const achats = S.achatsCredit.filter((a) => a.filiale_id === f).sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 40);
  const statut = { A_VALIDER: ['À valider', 'EN_ATTENTE'], VALIDE: ['Validé', 'A_LIVRER'], REFUSE: ['Refusé', 'ERREUR'] };
  return `
    <h2>Achat de crédit · ${esc(nomFiliale(f))}</h2>
    <form id="form-credit" class="carte">
      <label>Payé depuis le compte</label>
      <select name="compte_id"><option value="">— choisir —</option>${comptesActifs(f).map((c) => `<option value="${esc(c.id)}">${esc(c.nom)}</option>`).join('')}</select>
      <div class="grille2">
        <div><label>Montant payé</label><input name="montant_paye" type="number" inputmode="decimal" min="0" step="any" required></div>
        <div><label>Crédit reçu</label><input name="credit_recu" type="number" inputmode="decimal" min="0" step="any" required></div>
      </div>
      <input name="note" placeholder="Note (opérateur, référence…)">
      <button class="primaire" type="submit">Enregistrer l'achat</button>
      <p class="mini">${admin ? 'Enregistré par l\'admin : validé tout de suite, la marge (crédit reçu − montant payé) s\'ajoute au fond de roulement.' : 'L\'achat sera validé par l\'administrateur.'}</p>
    </form>
    <h3>Achats récents</h3>
    <div class="liste">${achats.map((a) => `<div class="carte" style="margin:0">
      <div style="display:flex;justify-content:space-between;gap:8px"><div class="titre">${dateCourte(a.date)}</div><span class="etat ${(statut[a.statut] || [])[1] || ''}">${(statut[a.statut] || [a.statut])[0]}</span></div>
      <div class="sous">Payé ${argent(a.montant_paye)} → reçu ${argent(a.credit_recu)}${a.compte_id ? ' · ' + esc((compteMM(a.compte_id) || {}).nom || '') : ''}${admin && a.marge !== null ? ' · marge <b>' + argent(a.marge) + '</b>' : ''}</div>
      <div class="mini">${esc(a.utilisateur || '')}${a.note ? ' · ' + esc(a.note) : ''}${a.decision_note ? ' · décision : ' + esc(a.decision_note) : ''}${a.local ? ' · pas encore envoyé' : ''}</div>
      ${admin && a.statut === 'A_VALIDER' && !a.local ? `<div class="actions"><button class="petit ok" data-action="valider-achat" data-id="${esc(a.id)}" data-decision="VALIDE">✔ Valider (+${argent(a.credit_recu - a.montant_paye)} au fond)</button><button class="petit danger" data-action="valider-achat" data-id="${esc(a.id)}" data-decision="REFUSE">✖ Refuser</button></div>` : ''}
    </div>`).join('') || '<div class="vide">Aucun achat de crédit</div>'}</div>`;
}

async function validerAchat(id, decision) {
  try {
    await apiConnecte({ action: 'validerAchatCredit', data: { achat_id: id, decision } });
    toast(decision === 'VALIDE' ? 'Achat validé ✔ fond de roulement mis à jour' : 'Achat refusé');
    await synchroniser();
  } catch (e) { toast(messageReseau(e), true); }
}

// ---------- Mobile money : fond, commissions, comptes (admin) ----------
function vueFond() {
  const f = filialeActive();
  const mvts = S.fondMouvements.filter((m) => m.filiale_id === f).sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 40);
  const coms = S.commissions.filter((c) => c.filiale_id === f).sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 20);
  const comptes = S.comptesMM.filter((c) => c.filiale_id === f).sort((a, b) => a.ordre - b.ordre);
  return `
    <h2>Fond et commissions · ${esc(nomFiliale(f))}</h2>
    <div class="carte"><div class="mini">Fond de roulement actuel</div><div style="font-size:24px;font-weight:700">${argent(S.fonds[f] || 0)}</div></div>
    <h3>Apport ou retrait de fonds</h3>
    <form id="form-fond" class="carte">
      <div class="grille2">
        <div><label>Mouvement</label><select name="type"><option value="APPORT">Apport (le fond monte)</option><option value="RETRAIT">Retrait (le fond baisse)</option></select></div>
        <div><label>Montant</label><input name="montant" type="number" inputmode="decimal" min="0" step="any" required></div>
      </div>
      <input name="libelle" placeholder="Motif (ex. apport pour la fin de mois)">
      <label class="case"><input type="checkbox" name="confirme" required> Je confirme ce mouvement</label>
      <button class="primaire" type="submit">Enregistrer le mouvement</button>
    </form>
    <h3>Commissions (bénéfice)</h3>
    <form id="form-commission" class="carte">
      <div class="grille2">
        <div><label>Compte / opérateur</label><select name="compte_id"><option value="">—</option>${comptes.map((c) => `<option value="${esc(c.id)}">${esc(c.nom)}</option>`).join('')}</select></div>
        <div><label>Montant</label><input name="montant" type="number" inputmode="decimal" min="0" step="any" required></div>
      </div>
      <div class="grille2"><div><label>Date</label><input name="date" type="date" value="${aujourdhui()}"></div><div><label>Libellé</label><input name="libelle" placeholder="ex. commissions MTN novembre"></div></div>
      <button class="primaire" type="submit">Enregistrer la commission</button>
      <p class="mini">La commission compte comme bénéfice de l'activité et est considérée comme retirée des comptes : le fond de roulement ne change pas. Le caissier ne la voit pas.</p>
    </form>
    ${coms.length ? `<div class="liste">${coms.map((c) => `<div class="element"><div><div class="titre">${argent(c.montant)}</div><div class="sous">${jourCourt(c.date)}${c.compte_id ? ' · ' + esc((compteMM(c.compte_id) || {}).nom || '') : ''}${c.libelle ? ' · ' + esc(c.libelle) : ''}</div></div></div>`).join('')}</div>` : ''}
    <h3>Historique du fond</h3>
    <div class="liste">${mvts.map((m) => `<div class="element"><div><div class="titre">${esc(TYPES_FOND[m.type] || m.type)}</div><div class="sous">${dateCourte(m.date)} · ${esc(m.libelle || '')} · ${esc(m.utilisateur || '')}</div></div><b class="${m.montant < 0 ? 'negatif' : 'positif'}">${m.montant < 0 ? '−' : '+'}${argent(Math.abs(m.montant))}</b></div>`).join('') || '<div class="vide">Aucun mouvement (commencez par un apport)</div>'}</div>
    <h3>Comptes suivis au point</h3>
    <div class="liste">${comptes.map((c) => `<label class="element case" style="margin:0"><span><b>${esc(c.nom)}</b><span class="sous"> · ${c.actif ? 'visible au caissier' : 'retiré de la liste'}</span></span><input type="checkbox" data-champ="compte-actif" data-id="${esc(c.id)}" data-nom="${esc(c.nom)}" ${c.actif ? 'checked' : ''}></label>`).join('')}</div>
    <form id="form-compte" class="carte" style="margin-top:8px"><div class="grille2"><div><input name="nom" placeholder="Nouveau compte (ex. Wave)" required></div><div><button class="primaire" type="submit" style="padding:11px">Ajouter</button></div></div></form>`;
}

// ---------- Comptes tiers ----------
const tiersDeLaFiliale = (f = filialeActive()) => S.tiers.filter((t) => t.filiale_id === f);
const mvtsTiers = (id) => S.tiersMouvements.filter((m) => m.tiers_id === id).sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.id).localeCompare(String(b.id)));
const signeTiers = (m) => (m.type === 'DEPOT' ? 1 : -1) * m.montant;
// Opérations confirmées (comptent dans le solde) et opérations en attente (annoncées, pas encore reçues ou payées)
const confirme = (m) => !m.statut || m.statut === 'CONFIRME';
const enAttenteTiers = (id) => mvtsTiers(id).filter((m) => m.statut === 'ATTENTE');
const joursAttente = (m) => Math.floor((Date.now() - new Date(m.date_annonce || m.date).getTime()) / 86400000);
const enRetardTiers = (m) => S.parametresTiers.alerte_jours > 0 && joursAttente(m) > S.parametresTiers.alerte_jours;

function vueTiers() {
  const f = filialeActive();
  const liste = tiersDeLaFiliale(f);
  if (!liste.find((t) => t.id === S.tiersChoisi)) S.tiersChoisi = (liste.find((t) => t.actif !== false) || liste[0] || {}).id || '';
  const t = tiersDe(S.tiersChoisi);
  const cats = [...new Set(S.tiersMouvements.map((m) => m.categorie).filter(Boolean))];
  const recents = t ? mvtsTiers(t.id).slice().reverse().slice(0, 30) : [];
  return `
    <h2>Comptes tiers</h2>
    ${liste.length ? `<div class="onglets">${liste.map((x) => `<button data-tiers="${esc(x.id)}" class="${x.id === S.tiersChoisi ? 'actif' : ''}">${esc(x.nom)} · ${compact(x.solde)}</button>`).join('')}</div>` : '<div class="vide">Aucun tiers. L\'administrateur les crée plus bas.</div>'}
    ${t ? `
    <div class="carte"><div class="mini">Solde de ${esc(t.nom)}</div><div style="font-size:24px;font-weight:700" class="${t.solde < 0 ? 'negatif' : ''}">${argent(t.solde)}</div>
      ${t.telephone ? `<div class="mini">📞 ${esc(t.telephone)}</div>` : ''}${t.frais_mode !== 'AUCUN' && t.frais_valeur > 0 ? `<div class="mini">Frais de service : ${t.frais_mode === 'FIXE' ? argent(t.frais_valeur) + ' par dépense' : qte(t.frais_valeur) + ' % des dépenses'}</div>` : ''}</div>
    ${blocAttenteTiers(t)}
    ${blocPrevisionTiers(t)}
    ${blocOrdresTiers(t)}
    <form id="form-tiers-mvt" class="carte">
      <div class="grille2">
        <div><label>Opération</label><select name="type"><option value="DEPENSE">Dépense pour le tiers</option><option value="DEPOT">Dépôt du tiers</option></select></div>
        <div><label>Date</label><input name="date" type="date" value="${aujourdhui()}" required></div>
      </div>
      <input name="libelle" placeholder="Libellé (ex. scolarité, facture SBEE…)" required>
      <div class="grille2">
        <div><label>Catégorie</label><input name="categorie" list="categories-tiers" placeholder="ex. École"></div>
        <div><label>Montant</label><input name="montant" type="number" inputmode="decimal" min="0" step="any" required></div>
      </div>
      <datalist id="categories-tiers">${cats.map((c) => `<option value="${esc(c)}">`).join('')}</datalist>
      <label class="case"><input type="checkbox" name="attente"> En attente : pas encore reçu / pas encore payé</label>
      <button class="primaire" type="submit">Enregistrer</button>
    </form>
    <h3>Relevé</h3>
    <form id="form-releve" class="carte"><div class="grille2">
      <div><label>Du</label><input name="debut" type="date" value="${esc((S.releve && S.releve.debut) || debutMois())}"></div>
      <div><label>Au</label><input name="fin" type="date" value="${esc((S.releve && S.releve.fin) || aujourdhui())}"></div></div>
      <button class="primaire" type="submit">Afficher le relevé</button></form>
    ${S.releve && S.releve.tiers === t.id ? releveTiers(t, S.releve.debut, S.releve.fin) : ''}
    <h3>Derniers mouvements</h3>
    <div class="liste">${recents.map((m) => `<div class="element" ${m.statut === 'ANNULE' ? 'style="opacity:.55"' : ''}><div><div class="titre">${m.statut === 'ANNULE' ? '<s>' + esc(m.libelle) + '</s>' : esc(m.libelle)}</div>
      <div class="sous">${joindre([jourCourt(m.date), m.categorie ? esc(m.categorie) : '', m.statut === 'ATTENTE' ? '<span class="etat EN_ATTENTE">en attente</span>' : '', m.statut === 'ANNULE' ? '<span class="etat ERREUR">annulée</span>' + (m.motif ? ' ' + esc(m.motif) : '') : '',
        m.statut === 'CONFIRME' && m.montant_annonce !== '' && m.montant_annonce !== undefined && Math.abs(m.montant_annonce - m.montant) > 0.005 ? 'annoncé ' + argent(m.montant_annonce) : '', m.local ? 'pas encore envoyé' : ''])}</div></div>
      <b class="${m.statut !== 'CONFIRME' && m.statut ? '' : m.type === 'DEPOT' ? 'positif' : 'negatif'}">${m.type === 'DEPOT' ? '+' : '−'}${argent(m.montant)}</b></div>`).join('') || '<div class="vide">Aucun mouvement</div>'}</div>` : ''}
    ${role() === 'admin' ? vueAdminTiers(liste) : ''}`;
}

const jourLong = (iso) => new Date(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });

function calculReleve(t, debut, fin) {
  const d0 = new Date(debut + 'T00:00:00').getTime();
  const d1 = new Date(fin + 'T23:59:59').getTime();
  const tous = mvtsTiers(t.id).filter(confirme);
  const ouverture = tous.filter((m) => new Date(m.date).getTime() < d0).reduce((s, m) => s + signeTiers(m), 0);
  const periode = tous.filter((m) => { const x = new Date(m.date).getTime(); return x >= d0 && x <= d1; });
  const depots = periode.filter((m) => m.type === 'DEPOT').reduce((s, m) => s + m.montant, 0);
  const sorties = periode.filter((m) => m.type !== 'DEPOT').reduce((s, m) => s + m.montant, 0);
  return { ouverture, periode, depots, sorties, cloture: ouverture + depots - sorties };
}



// ---------- Ordres permanents (échéance le dernier jour de chaque mois) ----------
const moisTexte = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
const moisPlus = (m, n) => { const d = new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + n, 1); return moisTexte(d); };
const moisCourt = (m) => new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1, 1).toLocaleDateString('fr-FR', { month: 'short', year: 'numeric' });
const ordresDe = (id) => S.ordresTiers.filter((o) => o.tiers_id === id);
const ordreCouvre = (o, m) => o.statut === 'ACTIF' && m >= o.debut && (!o.fin || m <= o.fin) && (!o.derniere_echeance || m > o.derniere_echeance);
const echeancesRestantes = (o) => { if (!o.fin) return null; let n = 0; for (let m = o.derniere_echeance ? moisPlus(o.derniere_echeance, 1) : o.debut; m <= o.fin && n < 240; m = moisPlus(m, 1)) n++; return n; };
const prochaineEcheance = (o) => { const m = o.derniere_echeance ? moisPlus(o.derniere_echeance, 1) : o.debut; return o.fin && m > o.fin ? '' : m; };

// Prévision : solde actuel + opérations en attente, puis les échéances des N prochaines fins de mois
function previsionTiers(t) {
  const n = Math.max(1, Number(S.parametresTiers.prevision_mois) || 3);
  let solde = arr(t.solde + enAttenteTiers(t.id).reduce((x, m) => x + signeTiers(m), 0));
  const depart = solde;
  const ordres = ordresDe(t.id);
  const mois = [];
  for (let i = 0; i < n; i++) {
    const m = moisPlus(moisTexte(new Date()), i);
    const actifs = ordres.filter((o) => ordreCouvre(o, m));
    const montant = arr(actifs.reduce((x, o) => x + (o.type === 'DEPOT' ? 1 : -1) * o.montant, 0));
    solde = arr(solde + montant);
    mois.push({ mois: m, nb: actifs.length, montant, solde });
  }
  const manque = mois.find((x) => x.solde < -0.005);
  return { depart, mois, manque };
}

function blocPrevisionTiers(t) {
  if (!ordresDe(t.id).some((o) => o.statut === 'ACTIF')) return '';
  const p = previsionTiers(t);
  const finissent = ordresDe(t.id).filter((o) => o.statut === 'ACTIF' && o.fin === moisTexte(new Date()));
  return `<div class="carte">
    <div class="titre">Prévision sur ${p.mois.length} mois</div>
    ${p.manque ? `<div class="alerte" style="margin:6px 0">Solde insuffisant fin ${esc(moisCourt(p.manque.mois))} : il manquera ${argent(-p.manque.solde)}. Demandez un dépôt à ${esc(t.nom)}.</div>` : ''}
    ${finissent.map((o) => `<div class="mini" style="color:var(--orange)">⏰ « ${esc(o.libelle)} » se termine ce mois-ci : à renouveler ?</div>`).join('')}
    <table class="tableau" style="margin-top:6px"><tr><td>Solde avec les opérations en attente</td><td>${argent(p.depart)}</td></tr>
      ${p.mois.map((x) => `<tr><td>Fin ${esc(moisCourt(x.mois))}${x.nb ? ` <span class="mini">(${x.nb} ordre${x.nb > 1 ? 's' : ''} : ${x.montant > 0 ? '+' : '−'}${argent(Math.abs(x.montant))})</span>` : ''}</td><td class="${x.solde < 0 ? 'negatif' : ''}">${argent(x.solde)}</td></tr>`).join('')}</table>
  </div>`;
}

function blocOrdresTiers(t) {
  const ordres = ordresDe(t.id);
  const statut = { ACTIF: '', SUSPENDU: '<span class="etat EN_ATTENTE">suspendu</span>', TERMINE: '<span class="etat A_LIVRER">terminé</span>' };
  const cats = [...new Set(S.tiersMouvements.map((m) => m.categorie).filter(Boolean))];
  return `<h3>Ordres permanents (fin de mois)</h3>
    <div class="liste">${ordres.map((o) => {
      const reste = echeancesRestantes(o);
      const proch = o.statut === 'ACTIF' ? prochaineEcheance(o) : '';
      const edit = S.ordreEdit === o.id;
      return `<div class="element" style="display:block">
        <div style="display:flex;justify-content:space-between;gap:8px"><div><div class="titre">${esc(o.libelle)} ${statut[o.statut] || ''}</div>
          <div class="sous">${joindre(['chaque fin de mois', 'de ' + moisCourt(o.debut) + (o.fin ? ' à ' + moisCourt(o.fin) : ' · sans fin'), proch ? 'prochaine : fin ' + moisCourt(proch) : '', reste !== null && o.statut !== 'TERMINE' ? reste + ' échéance' + (reste > 1 ? 's' : '') + ' restante' + (reste > 1 ? 's' : '') : '', o.local ? 'pas encore envoyé' : ''])}</div></div>
          <b class="${o.type === 'DEPOT' ? 'positif' : 'negatif'}">${o.type === 'DEPOT' ? '+' : '−'}${argent(o.montant)}</b></div>
        ${o.statut === 'TERMINE' || o.local ? '' : edit ? `<form id="form-ordre-modifier" data-id="${esc(o.id)}" style="margin-top:8px"><div class="grille2">
            <div><label>Nouveau montant (mois suivants)</label><input name="montant" type="number" inputmode="decimal" min="0" step="any" value="${o.montant}" required></div>
            <div><label>Jusqu'à (vide = sans fin)</label><input name="fin" type="month" value="${esc(o.fin)}"></div></div>
            <div class="actions"><button class="petit" type="button" data-action="ordre-fermer">Retour</button><button class="petit ok" type="submit">Enregistrer</button></div></form>`
          : `<div class="actions" style="margin-top:6px"><button class="petit" data-action="ordre-modifier" data-id="${esc(o.id)}">Modifier</button>
            <button class="petit" data-action="ordre-${o.statut === 'SUSPENDU' ? 'reprendre' : 'suspendre'}" data-id="${esc(o.id)}">${o.statut === 'SUSPENDU' ? 'Reprendre' : 'Suspendre'}</button>
            <button class="petit danger" data-action="ordre-arreter" data-id="${esc(o.id)}">Arrêter</button></div>`}
      </div>`;
    }).join('') || '<div class="vide">Aucun ordre permanent</div>'}</div>
    ${S.ordreForm ? `<form id="form-ordre" class="carte" style="margin-top:8px">
      <div class="grille2">
        <div><label>Opération</label><select name="type"><option value="DEPENSE">Dépense pour le tiers</option><option value="DEPOT">Dépôt du tiers</option></select></div>
        <div><label>Montant chaque mois</label><input name="montant" type="number" inputmode="decimal" min="0" step="any" required></div>
      </div>
      <input name="libelle" placeholder="Libellé (ex. Virement femme Sergys)" required>
      <input name="categorie" list="categories-tiers" placeholder="Catégorie (ex. Virement permanent)">
      <datalist id="categories-tiers">${cats.map((c) => `<option value="${esc(c)}">`).join('')}</datalist>
      <div class="grille2">
        <div><label>Premier mois</label><input name="debut" type="month" value="${moisTexte(new Date())}" required></div>
        <div><label>Dernier mois (vide = sans fin)</label><input name="fin" type="month"></div>
      </div>
      <p class="mini">Chaque dernier jour du mois, l'échéance est créée « en attente » : vous la confirmez quand le virement est fait.</p>
      <div class="actions"><button class="petit" type="button" data-action="ordre-nouveau">Fermer</button><button class="primaire" type="submit">Créer l'ordre</button></div>
    </form>` : `<div class="actions"><button class="ok" data-action="ordre-nouveau">+ Nouvel ordre permanent</button></div>`}`;
}

// ---------- Alertes des comptes tiers : pastille sur l'onglet et notifications du téléphone ----------
function alertesTiers() {
  const a = [];
  if (!S.tiers.length) return a;
  const moisCourant = moisTexte(new Date());
  S.tiers.filter((t) => t.actif !== false).forEach((t) => {
    const ech = enAttenteTiers(t.id).filter((m) => String(m.id).startsWith('ORD-') && new Date(m.date).getTime() <= Date.now());
    if (ech.length) a.push({ cle: 'ech-' + ech.map((m) => m.id).sort().join(','), titre: 'Échéance à confirmer · ' + t.nom, texte: ech.map((m) => m.libelle + ' : ' + argent(m.montant)).join(' ; ') });
    const retard = enAttenteTiers(t.id).filter(enRetardTiers);
    if (retard.length) a.push({ cle: 'ret-' + t.id + '-' + retard.length, titre: 'En attente depuis trop longtemps · ' + t.nom, texte: retard.length + ' opération(s) en attente depuis plus de ' + S.parametresTiers.alerte_jours + ' jours' });
    const p = previsionTiers(t);
    if (p.manque && ordresDe(t.id).some((o) => o.statut === 'ACTIF')) a.push({ cle: 'ins-' + t.id + '-' + p.manque.mois, titre: 'Solde insuffisant · ' + t.nom, texte: 'Fin ' + moisCourt(p.manque.mois) + ' : il manquera ' + argent(-p.manque.solde) + '. Demandez un dépôt.' });
    ordresDe(t.id).filter((o) => o.statut === 'ACTIF' && o.fin === moisCourant).forEach((o) => a.push({ cle: 'fin-' + o.id + '-' + moisCourant, titre: 'Ordre qui se termine · ' + t.nom, texte: '« ' + o.libelle + ' » se termine ce mois-ci : à renouveler ?' }));
  });
  return a;
}

async function notifierTiers() {
  const a = alertesTiers();
  majPastilleTiers(a.length);
  if (!('Notification' in window) || Notification.permission !== 'granted' || !('serviceWorker' in navigator)) return;
  const nouvelles = a.filter((x) => !S.notifies.includes(x.cle));
  if (!nouvelles.length) return;
  try {
    const reg = await navigator.serviceWorker.ready;
    for (const x of nouvelles) await reg.showNotification(x.titre, { body: x.texte, tag: x.cle, icon: 'icon-192.png', badge: 'icon-192.png' });
    S.notifies = S.notifies.concat(nouvelles.map((x) => x.cle)).slice(-300);
    await idb.put('kv', S.notifies, 'notifies');
  } catch (e) { /* notifications non disponibles sur ce téléphone */ }
}

function majPastilleTiers(n) {
  document.querySelectorAll('[data-vue=tiers]').forEach((b) => {
    let p = b.querySelector('.compteur-alerte');
    if (!n) { if (p) p.remove(); return; }
    if (!p) { p = document.createElement('span'); p.className = 'compteur-alerte'; b.appendChild(p); }
    p.textContent = n > 9 ? '9+' : String(n);
  });
}

function carteNotifications() {
  if (!S.tiers.length) return '';
  const ok = 'Notification' in window;
  const etat = !ok ? 'non disponibles sur ce navigateur' : Notification.permission === 'granted' ? 'activées ✔' : Notification.permission === 'denied' ? 'bloquées (à autoriser dans les réglages du téléphone)' : 'désactivées';
  return `<h3>Notifications</h3><div class="carte">
    <div>Alertes des comptes tiers : <b>${etat}</b></div>
    <div class="mini" style="margin:4px 0 8px">Échéances à confirmer, solde insuffisant, ordre qui se termine, opération en attente trop longtemps. Elles arrivent quand l'application est ouverte ou se synchronise ; la pastille rouge sur l'onglet Comptes les compte.</div>
    ${ok && Notification.permission === 'default' ? '<button class="ok" data-action="activer-notifications">Activer les notifications</button>' : ''}
    ${alertesTiers().map((x) => `<div class="alerte" style="margin-top:6px"><b>${esc(x.titre)}</b><br>${esc(x.texte)}</div>`).join('')}
  </div>`;
}

// Opérations en attente annoncées au plus tard à la fin du relevé
const attenteReleve = (t, fin) => enAttenteTiers(t.id).filter((m) => new Date(m.date_annonce || m.date).getTime() <= new Date(fin + 'T23:59:59').getTime());

function blocAttenteTiers(t) {
  const att = enAttenteTiers(t.id);
  if (!att.length) return '';
  const prev = arr(t.solde + att.reduce((x, m) => x + signeTiers(m), 0));
  const A = S.tiersAction;
  return `<div class="carte">
    <div class="titre">En attente (${att.length}) · pas encore dans le solde</div>
    <div class="liste" style="margin-top:6px">${att.map((m) => {
      const j = joursAttente(m);
      const ouvert = A && A.id === m.id;
      return `<div class="element" style="display:block">
        <div style="display:flex;justify-content:space-between;gap:8px"><div><div class="titre">${esc(m.libelle)}</div>
          <div class="sous">${joindre([(m.type === 'DEPOT' ? 'dépôt annoncé le ' : 'dépense prévue le ') + jourCourt(m.date_annonce || m.date), m.categorie ? esc(m.categorie) : '',
            enRetardTiers(m) ? `<span class="etat ERREUR">depuis ${j} jours</span>` : j > 0 ? `depuis ${j} jour${j > 1 ? 's' : ''}` : '', m.local ? 'pas encore envoyé' : ''])}</div></div>
          <b>${m.type === 'DEPOT' ? '+' : '−'}${argent(m.montant)}</b></div>
        ${m.local ? '' : ouvert && A.action === 'CONFIRMER' ? `<form id="form-tiers-confirmer" data-id="${esc(m.id)}" style="margin-top:8px">
            <div class="grille2"><div><label>Date réelle</label><input name="date" type="date" value="${aujourdhui()}" required></div>
            <div><label>Montant réel</label><input name="montant" type="number" inputmode="decimal" min="0" step="any" value="${m.montant}" required></div></div>
            <input name="motif" placeholder="Note (ex. frais de transfert déduits)">
            <div class="actions"><button class="petit" type="button" data-action="tiers-fermer">Retour</button><button class="petit ok" type="submit">Confirmer</button></div></form>`
          : ouvert && A.action === 'ANNULER' ? `<form id="form-tiers-annuler" data-id="${esc(m.id)}" style="margin-top:8px">
            <input name="motif" placeholder="Pourquoi ? (ex. transfert annulé par l'expéditeur)" required>
            <div class="actions"><button class="petit" type="button" data-action="tiers-fermer">Retour</button><button class="petit danger" type="submit">Annuler l'opération</button></div></form>`
          : `<div class="actions" style="margin-top:6px"><button class="petit ok" data-action="tiers-confirmer" data-id="${esc(m.id)}">✔ Confirmer</button><button class="petit" data-action="tiers-annuler" data-id="${esc(m.id)}">Annuler</button></div>`}
      </div>`;
    }).join('')}</div>
    <table class="tableau" style="margin-top:6px"><tr><td>Solde actuel</td><td>${argent(t.solde)}</td></tr>
      <tr class="fort"><td>Solde après les opérations en attente</td><td class="${prev < 0 ? 'negatif' : ''}">${argent(prev)}</td></tr></table>
  </div>`;
}

function releveTiers(t, debut, fin) {
  const r = calculReleve(t, debut, fin);
  let courant = r.ouverture;
  return `<div id="releve" class="carte">
    <div style="font-size:17px;font-weight:700">Relevé de compte · ${esc(t.nom)}</div>
    <div class="mini">Du ${jourLong(debut)} au ${jourLong(fin)} · ${esc(CFG.NOM_APPLICATION || 'Gestion Stock')} · édité le ${jourLong(new Date().toISOString())}</div>
    <table class="tableau tb releve-table" style="margin-top:10px">
      <tr><th>Date</th><th>Libellé</th><th>Dépôt</th><th>Dépense</th><th>Solde</th></tr>
      <tr><td>${jourCourt(debut)}</td><td>Solde d'ouverture</td><td></td><td></td><td><b>${compact(r.ouverture)}</b></td></tr>
      ${r.periode.map((m) => { courant += signeTiers(m); return `<tr><td>${jourCourt(m.date)}</td><td>${esc(m.libelle)}${m.categorie ? `<div class="mini">${esc(m.categorie)}</div>` : ''}</td><td>${m.type === 'DEPOT' ? compact(m.montant) : ''}</td><td>${m.type !== 'DEPOT' ? compact(m.montant) : ''}</td><td>${compact(courant)}</td></tr>`; }).join('')}
      <tr class="fort"><td></td><td>Totaux de la période</td><td>${compact(r.depots)}</td><td>${compact(r.sorties)}</td><td>${compact(r.cloture)}</td></tr>
    </table>
    <table class="tableau" style="margin-top:8px">
      <tr><td>Solde d'ouverture</td><td>${argent(r.ouverture)}</td></tr>
      <tr><td>+ Dépôts</td><td>${argent(r.depots)}</td></tr>
      <tr><td>− Dépenses${r.periode.some((m) => m.type === 'FRAIS') ? ' et frais' : ''}</td><td>${argent(r.sorties)}</td></tr>
      <tr class="fort"><td>Solde de clôture</td><td>${argent(r.cloture)}</td></tr>
    </table>
    ${attenteReleve(t, fin).length ? `<div class="titre" style="margin-top:12px">Opérations en attente (pas encore comptées)</div>
    <table class="tableau tb releve-table" style="margin-top:6px">
      <tr><th>Annoncée</th><th>Libellé</th><th>Dépôt</th><th>Dépense</th><th></th></tr>
      ${attenteReleve(t, fin).map((m) => `<tr><td>${jourCourt(m.date_annonce || m.date)}</td><td>${esc(m.libelle)}</td><td>${m.type === 'DEPOT' ? compact(m.montant) : ''}</td><td>${m.type !== 'DEPOT' ? compact(m.montant) : ''}</td><td></td></tr>`).join('')}
    </table>
    <table class="tableau" style="margin-top:6px"><tr class="fort"><td>Solde après les opérations en attente</td><td>${argent(r.cloture + attenteReleve(t, fin).reduce((x, m) => x + signeTiers(m), 0))}</td></tr></table>` : ''}
    ${previsionTiers(t).mois.some((x) => x.nb) ? `<div class="titre" style="margin-top:12px">Échéances à venir (ordres permanents)</div>
    <table class="tableau tb releve-table" style="margin-top:6px"><tr><th>Fin de mois</th><th>Ordres</th><th>Montant</th><th>Solde prévu</th></tr>
      ${previsionTiers(t).mois.map((x) => `<tr><td>${esc(moisCourt(x.mois))}</td><td>${x.nb}</td><td>${x.montant ? compact(x.montant) : '—'}</td><td>${compact(x.solde)}</td></tr>`).join('')}</table>` : ''}
    <div class="actions no-print"><button data-action="imprimer-releve">🖨 Imprimer / PDF</button><button class="ok" data-action="whatsapp-releve">WhatsApp</button></div>
  </div>`;
}

function texteReleve(t, debut, fin) {
  const r = calculReleve(t, debut, fin);
  const lignes = r.periode.map((m) => `${jourCourt(m.date)} ${m.type === 'DEPOT' ? '+' : '-'}${argent(m.montant)} ${m.libelle}`);
  return [`Relevé de compte – ${t.nom}`, `Du ${jourLong(debut)} au ${jourLong(fin)}`, '',
    `Solde d'ouverture : ${argent(r.ouverture)}`, `Dépôts : +${argent(r.depots)}`, `Dépenses : -${argent(r.sorties)}`, `Solde de clôture : ${argent(r.cloture)}`,
    '', 'Détail :'].concat(lignes)
    .concat(attenteReleve(t, fin).length ? ['', 'En attente (pas encore compté) :'].concat(attenteReleve(t, fin).map((m) => `${jourCourt(m.date_annonce || m.date)} ${m.type === 'DEPOT' ? '+' : '-'}${argent(m.montant)} ${m.libelle}`))
      .concat([`Solde après les opérations en attente : ${argent(r.cloture + attenteReleve(t, fin).reduce((x, m) => x + signeTiers(m), 0))}`]) : [])
    .concat(previsionTiers(t).mois.some((x) => x.nb) ? ['', 'Échéances à venir (ordres permanents) :'].concat(previsionTiers(t).mois.map((x) => `Fin ${moisCourt(x.mois)} : ${x.montant ? (x.montant > 0 ? '+' : '-') + argent(Math.abs(x.montant)) : '—'} → solde prévu ${argent(x.solde)}`)) : []).join('\n');
}

function vueAdminTiers(liste) {
  return `<h3>Gérer les tiers (admin)</h3>
    <form id="form-param-tiers" class="carte"><div class="grille2">
      <div><label>Alerte « en attente » après (jours)</label><input name="alerte_jours" type="number" inputmode="numeric" min="0" max="365" step="1" value="${esc(S.parametresTiers.alerte_jours)}"></div>
      <div><label>Prévision (mois)</label><input name="prevision_mois" type="number" inputmode="numeric" min="1" max="12" step="1" value="${esc(S.parametresTiers.prevision_mois || 3)}"></div></div>
      <button class="petit" type="submit">Enregistrer</button>
      <div class="mini">Alerte : 0 = pas d'alerte ; elle apparaît sur l'opération, dans le tableau de bord et en notification. Prévision : nombre de fins de mois affichées (1 à 12).</div></form>
    <div class="liste">${liste.map((x) => `<div class="element"><div><div class="titre">${esc(x.nom)} ${x.actif === false ? '<span class="etat ERREUR">inactif</span>' : ''}</div><div class="sous">${esc(x.telephone || 'sans téléphone')} · frais : ${x.frais_mode === 'AUCUN' || !x.frais_valeur ? 'aucun' : x.frais_mode === 'FIXE' ? argent(x.frais_valeur) + ' / dépense' : qte(x.frais_valeur) + ' %'}</div></div></div>`).join('')}</div>
    <form id="form-tiers" class="carte" style="margin-top:8px">
      <div class="titre" style="margin-bottom:6px">Nouveau tiers, ou modifier (même nom)</div>
      <input name="nom" placeholder="Nom du tiers" required>
      <input name="telephone" type="tel" placeholder="Téléphone (pour WhatsApp)">
      <div class="grille2">
        <div><label>Frais de service</label><select name="frais_mode"><option value="AUCUN">Aucun</option><option value="FIXE">Montant fixe par dépense</option><option value="POURCENT">% de chaque dépense</option></select></div>
        <div><label>Valeur</label><input name="frais_valeur" type="number" inputmode="decimal" min="0" step="any" value="0"></div>
      </div>
      <button class="primaire" type="submit">Enregistrer le tiers</button>
      <p class="mini">Les frais de service sont prévus mais à 0 par défaut. S'ils sont activés, ils sont déduits du solde du tiers et comptés comme bénéfice.</p>
    </form>`;
}

// ---------- Vente ----------
function vueVente() {
  const options = S.clients.slice().sort((a, b) => String(a.nom).localeCompare(String(b.nom), 'fr'))
    .map((c) => `<option value="${esc(c.id)}">${esc(c.nom)}${c.telephone ? ' · ' + esc(c.telephone) : ''}</option>`).join('');
  const regul = S.regul && S.pointsCaisse.find((p) => p.id === S.regul);
  return `
    ${regul ? `<div class="carte" style="border-color:var(--orange)"><div class="titre">🧾 Vente oubliée · point du ${dateCourte(regul.date)}</div>
      <div class="mini">Excédent à expliquer : <b>${argent(regul.ecart)}</b>. Cette vente est rattachée au point : l'argent est déjà compté, il n'entre pas dans votre caisse actuelle. Le stock est corrigé.</div>
      <div class="actions"><button class="petit" data-action="annuler-regul">Annuler</button></div></div>` : ''}
    <h2>${regul ? 'Vente oubliée' : 'Nouvelle vente'}</h2>
    <input id="rech-vente" type="search" placeholder="🔎 Rechercher un article…" autocomplete="off">
    <div id="liste-vente" class="liste"></div>
    <h3>Panier</h3>
    <div id="panier" class="carte"></div>
    <div class="carte">
      <label>Client</label>
      <select id="client"><option value="">Client comptoir (sans nom)</option>${options}<option value="__nouveau">+ Nouveau client</option></select>
      <div id="nouveau-client" hidden>
        <input id="nc-nom" placeholder="Nom du client"><input id="nc-tel" type="tel" placeholder="Téléphone"><input id="nc-adresse" placeholder="Adresse / quartier">
      </div>
      <label class="case"><input type="checkbox" id="livrer"> À livrer</label>
      <input id="adresse" placeholder="Adresse de livraison" hidden>
    </div>
    ${!regul && mobileActif(filialeActive()) ? `<div class="carte"><label>Paiement</label>
      <div class="onglets" style="margin:0">${[['ESPECES', '💵 Espèces'], ['MOBILE', '📱 Mobile money']].map(([k, n]) => `<button type="button" data-paiement="${k}" class="${S.paiement === k ? 'actif' : ''}">${n}</button>`).join('')}</div>
      <div class="mini" style="margin-top:6px">${S.paiement === 'MOBILE' ? 'Payé par mobile money : n\'entre pas dans votre caisse espèces.' : 'Payé en espèces : compté dans votre caisse.'}</div></div>` : ''}
    <div class="total"><span>Total</span><span id="total">${argent(0)}</span></div>
    <button class="primaire" data-action="valider-vente">Valider la vente</button>`;
}

function texteCalcul(l) {
  const calcul = l.mode === 'ECHANGE' && l.article_vide_id
      ? `(${argent(l.prix)}${l.supplement ? ' + supplément ' + argent(l.supplement) : ''}) × ${qte(l.quantite)}, vide ${esc((article(l.article_vide_id) || {}).marque || 'autre marque')} reprise`
      : l.mode === 'NEUVE' ? `(${argent(l.prix)} + bouteille ${argent(l.prix_bouteille)}) × ${qte(l.quantite)}`
      : l.mode === 'RETOUR' ? `consigne ${argent(l.prix_bouteille)} × ${qte(l.quantite)} rendue au client` : `${argent(l.prix)} × ${qte(l.quantite)}`;
  return `${calcul} = <b class="${montantLigne(l) < 0 ? 'negatif' : ''}">${argent(montantLigne(l))}</b>`;
}

function majPanier() {
  const zone = $('#panier');
  if (!zone) return;
  zone.innerHTML = S.panier.length ? S.panier.map((l, i) => {
    const a = article(l.article_id) || { designation: '?' };
    const s = stockDe(l.article_id) || { quantite: 0 };
    const manque = stockable(a) && l.mode !== 'RETOUR' && l.quantite > s.quantite;
    let gaz = estGaz(a) ? `<select data-champ="mode-gaz" data-i="${i}" style="margin:6px 0 2px;padding:7px 8px;font-size:14px">${Object.entries(MODES_GAZ).map(([k, v]) => `<option value="${k}" ${l.mode === k ? 'selected' : ''}>${v}</option>`).join('')}</select>` : '';
    if (estGaz(a) && l.mode === 'ECHANGE') {
      // Échange entre marques : la vide rendue peut être d'une autre marque (même taille proposée en premier)
      const autres = S.articles.filter((x) => estGaz(x) && x.id !== a.id && stockDe(x.id))
        .sort((x, y) => (x.contenance === a.contenance ? 0 : 1) - (y.contenance === a.contenance ? 0 : 1) || String(x.designation).localeCompare(String(y.designation), 'fr'));
      gaz += `<label class="mini" style="display:block">Vide rendue par le client</label>
        <select data-champ="vide-gaz" data-i="${i}" style="margin:2px 0;padding:7px 8px;font-size:14px">
          <option value="">Même bouteille (${esc(a.marque || a.designation)})</option>
          ${autres.map((x) => `<option value="${esc(x.id)}" ${l.article_vide_id === x.id ? 'selected' : ''}>${esc(x.designation)}${x.contenance !== a.contenance ? ' ⚠ autre taille' : ''}</option>`).join('')}
        </select>
        ${l.article_vide_id ? `<label class="mini" style="display:block">Supplément par bouteille (changement de marque)</label>${champNombre('supplement-gaz', i, l.supplement || 0, 'style="width:120px;margin:2px 0;padding:7px 8px"')}` : ''}`;
    }
    return `<div class="ligne-panier">
      <div><div class="titre">${esc(a.designation)}</div>${gaz}
        <div class="sous" id="calcul-${i}">${texteCalcul(l)}</div>
        ${manque ? `<div class="alerte">Stock connu : ${qte(s.quantite)} pleine(s)</div>` : ''}</div>
      <div class="qte"><button data-action="moins" data-i="${i}">−</button>${champNombre('qte-panier', i, l.quantite)}<button data-action="plus" data-i="${i}">+</button></div>
    </div>`;
  }).join('') : '<div class="vide">Touchez un article pour l\'ajouter</div>';
  const t = $('#total');
  if (t) t.textContent = argent(totalPanier());
}

async function validerVente() {
  const lignes = S.panier.filter((l) => l.quantite > 0);
  if (!lignes.length) { toast('Le panier est vide', true); return; }
  const f = filialeActive();
  let clientId = $('#client').value;
  const livrer = $('#livrer').checked;
  if (clientId === '__nouveau') {
    const nom = $('#nc-nom').value.trim();
    if (!nom) { toast('Indiquez le nom du nouveau client', true); return; }
    clientId = nouvelId('C');
    await mettreEnFile('CLIENT', { id: clientId, nom, telephone: $('#nc-tel').value.trim(), adresse: $('#nc-adresse').value.trim() });
  }
  const c = client(clientId);
  const adresse = livrer ? ($('#adresse').value.trim() || (c && c.adresse) || '') : '';
  if (livrer && !adresse) { toast("Indiquez l'adresse de livraison", true); return; }
  const total = lignes.reduce((s, l) => s + montantLigne(l), 0);
  const regul = S.regul;
  await mettreEnFile('VENTE', { id: nouvelId('V'), filiale_id: f, client_id: clientId || '', livrer, adresse, total, paiement: regul || !mobileActif(f) ? 'ESPECES' : S.paiement, point_caisse: regul || '',
    lignes: lignes.map((l) => (l.mode ? { article_id: l.article_id, quantite: l.quantite, prix: l.prix, mode: l.mode, prix_bouteille: l.prix_bouteille,
      article_vide_id: l.mode === 'ECHANGE' ? (l.article_vide_id || '') : '', supplement: l.mode === 'ECHANGE' && l.article_vide_id ? (l.supplement || 0) : 0 }
      : { article_id: l.article_id, quantite: l.quantite, prix: l.prix })) });
  S.panier = [];
  const paiement = S.paiement;
  S.paiement = 'ESPECES';
  if (regul) { S.regul = null; S.vue = 'caisse'; toast('Vente oubliée rattachée au point ✔ ' + argent(total)); afficher(); return; }
  toast((total < 0 ? 'Remboursement enregistré ✔ ' : 'Vente enregistrée ✔ ') + argent(Math.abs(total)) + (paiement === 'MOBILE' ? ' · mobile money' : ''));
  rafraichirVue(true);
}

// ---------- Stock ----------
function vueStock() {
  const onglets = gestion()
    ? ongletsSous('stock', [['liste', 'Stock'], ['catalogue', '+ Du catalogue'], ['transfert', 'Transfert'], ['inventaire', 'Inventaire']].concat(role() === 'admin' ? [['article', '+ Nouvel article']] : []))
    : '';
  if (!gestion()) S.sous.stock = 'liste';
  const sous = { liste: vueStockListe, catalogue: vueCatalogue, transfert: vueTransfert, inventaire: vueInventaire, article: vueNouvelArticle }[S.sous.stock] || vueStockListe;
  return `<h2>Stock · ${esc(nomFiliale(filialeActive()))}</h2>${onglets}${sous()}`;
}

function vueStockListe() {
  const f = filialeActive();
  const lignes = S.stocks.filter((s) => s.filiale_id === f && stockable(article(s.article_id)));
  const bas = lignes.filter((s) => s.quantite <= s.stock_min).length;
  const valeur = lignes.reduce((t, s) => t + Math.max(s.quantite, 0) * (s.cump || 0), 0);
  return `
    ${gestion() ? `<div class="carte"><div class="mini">Valeur du stock (au coût moyen)</div><div style="font-size:22px;font-weight:700">${argent(valeur)}</div></div>` : ''}
    ${bas ? `<div class="carte" style="background:var(--orange-clair);border-color:#f3d9a8">⚠️ ${bas} article(s) en stock bas ou en rupture</div>` : ''}
    <input id="rech-stock" type="search" placeholder="🔎 Rechercher…" autocomplete="off">
    <div id="liste-stock" class="liste"></div>`;
}

function majListeStock() {
  const zone = $('#liste-stock');
  const champ = $('#rech-stock');
  if (!zone || !champ) return;
  const f = filialeActive();
  const t = normaliser(champ.value);
  const liste = S.articles.filter((a) => stockDe(a.id, f))
    .filter((a) => !t || normaliser(a.designation + ' ' + a.reference).includes(t))
    .sort((a, b) => String(a.designation).localeCompare(String(b.designation), 'fr'));
  zone.innerHTML = liste.length ? liste.map((a) => {
    const s = stockDe(a.id, f);
    const details = estGaz(a) ? [esc(a.marque || a.reference || ''), 'recharge ' + argent(s.prix_vente), 'bouteille neuve ' + argent(s.prix_bouteille)] : [esc(a.reference), 'vente ' + argent(s.prix_vente)];
    if (gestion() && stockable(a)) details.push((estGaz(a) ? 'coût recharge ' : 'coût moyen ') + argent(s.cump), 'valeur ' + argent(Math.max(s.quantite, 0) * (s.cump || 0) + (estGaz(a) ? (Math.max(s.quantite, 0) + Math.max(s.vides || 0, 0)) * (s.valeur_emballage || 0) : 0)));
    const edition = S.editPrix === a.id ? `
      <form class="carte" id="form-prix" data-article="${esc(a.id)}" style="margin:6px 0 4px">
        <div class="grille2">
          <div><label>${estGaz(a) ? 'Prix recharge' : 'Prix de vente'}</label><input name="prix_vente" type="number" inputmode="decimal" min="0" step="any" value="${s.prix_vente}"></div>
          <div><label>Alerte si stock ≤</label><input name="stock_min" type="number" inputmode="decimal" min="0" step="any" value="${s.stock_min}"></div>
          ${estGaz(a) ? `<div><label>Prix bouteille neuve</label><input name="prix_bouteille" type="number" inputmode="decimal" min="0" step="any" value="${s.prix_bouteille}"></div>` : ''}
        </div>
        <div class="actions"><button type="button" data-action="annuler-prix">Annuler</button><button class="ok" type="submit">Enregistrer</button></div>
      </form>` : '';
    return `<div>
      <div class="element"${gestion() ? ` data-action="editer-prix" data-id="${esc(a.id)}" style="cursor:pointer"` : ''}>
        <div><div class="titre">${esc(a.designation)}</div><div class="sous">${joindre(details)}</div></div>
        ${badgeStock(a, f)}
      </div>${edition}</div>`;
  }).join('') : `<div class="vide">Aucun article dans cette filiale${gestion() ? '<br>Ajoutez-en depuis l\'onglet « + Du catalogue »' : ''}</div>`;
}

async function enregistrerPrix(form) {
  try {
    await apiConnecte({ action: 'savePrix', data: { filiale_id: filialeActive(), article_id: form.dataset.article, prix_vente: form.prix_vente.value, stock_min: form.stock_min.value, prix_bouteille: form.prix_bouteille ? form.prix_bouteille.value : '' } });
    S.editPrix = null;
    toast('Prix enregistré ✔');
    await synchroniser();
  } catch (e) { toast(messageReseau(e), true); }
}

// ---------- Ajouter des articles du catalogue à la filiale (avant le premier achat) ----------
S.cat = {};
const ligneCatalogue = (id) => (S.cat[id] = S.cat[id] || { coche: false, prix_vente: '', stock_min: '', prix_bouteille: '' });
const absentsDeLaFiliale = () => S.articles.filter((a) => !stockDe(a.id, filialeActive()));

function vueCatalogue() {
  return `
    <p class="note">Les articles du catalogue du groupe qui ne sont pas encore dans « ${esc(nomFiliale(filialeActive()))} ». Cochez ceux que cette filiale va vendre et donnez leur prix : ils apparaissent tout de suite dans la vente, avec un stock à 0 jusqu'à la première réception ou au premier transfert.</p>
    <input id="rech-cat" type="search" placeholder="🔎 Rechercher dans le catalogue…" autocomplete="off">
    <div id="liste-cat" class="liste"></div>
    <button class="primaire" id="btn-catalogue" data-action="ajouter-catalogue" style="margin-top:12px">Ajouter les articles cochés</button>
    <p class="mini">Demande du réseau.${role() === 'admin' ? ' Pour un article qui n\'existe pas encore, utilisez « + Nouvel article ».' : ' Un article qui n\'existe pas encore est créé par l\'admin.'}</p>`;
}

function prixAilleurs(a, champ) {
  const s = S.stocks.find((x) => x.article_id === a.id && Number(x[champ]) > 0);
  return s ? Number(s[champ]) : '';
}

function majCatalogue() {
  const zone = $('#liste-cat');
  const champ = $('#rech-cat');
  if (!zone || !champ) return;
  const t = normaliser(champ.value);
  const liste = absentsDeLaFiliale()
    .filter((a) => !t || normaliser(a.designation + ' ' + a.reference + ' ' + (a.marque || '')).includes(t))
    .sort((a, b) => String(a.designation).localeCompare(String(b.designation), 'fr'));
  zone.innerHTML = liste.length ? liste.map((a) => {
    const c = ligneCatalogue(a.id);
    const type = estGaz(a) ? '<span class="tag">gaz</span>' : stockable(a) ? '' : '<span class="tag">service</span>';
    return `<div class="carte" style="margin:0">
      <label class="case" style="margin:0 0 6px"><input type="checkbox" data-champ="cat-coche" data-id="${esc(a.id)}" ${c.coche ? 'checked' : ''}> <span class="titre">${esc(a.designation)}</span>${type}</label>
      <div class="grille2">
        <div><label>${estGaz(a) ? 'Prix recharge' : 'Prix de vente'}</label><input type="number" inputmode="decimal" min="0" step="any" data-champ="cat-prix" data-id="${esc(a.id)}" value="${esc(c.prix_vente)}" placeholder="${prixAilleurs(a, 'prix_vente') ? 'ailleurs : ' + prixAilleurs(a, 'prix_vente') : ''}"></div>
        <div><label>Alerte si stock ≤</label><input type="number" inputmode="decimal" min="0" step="any" data-champ="cat-min" data-id="${esc(a.id)}" value="${esc(c.stock_min)}"></div>
        ${estGaz(a) ? `<div><label>Prix bouteille neuve</label><input type="number" inputmode="decimal" min="0" step="any" data-champ="cat-pb" data-id="${esc(a.id)}" value="${esc(c.prix_bouteille)}" placeholder="${prixAilleurs(a, 'prix_bouteille') ? 'ailleurs : ' + prixAilleurs(a, 'prix_bouteille') : ''}"></div>` : ''}
      </div></div>`;
  }).join('') : `<div class="vide">${absentsDeLaFiliale().length ? 'Aucun article trouvé' : 'Tous les articles du catalogue sont déjà dans cette filiale.'}</div>`;
  majBoutonCatalogue();
}

function majBoutonCatalogue() {
  const b = $('#btn-catalogue');
  if (!b) return;
  const n = absentsDeLaFiliale().filter((a) => ligneCatalogue(a.id).coche).length;
  b.textContent = n ? `Ajouter ${n} article${n > 1 ? 's' : ''} à « ${nomFiliale(filialeActive())} »` : 'Cochez les articles à ajouter';
  b.disabled = !n;
}

async function ajouterDuCatalogue() {
  const choisis = absentsDeLaFiliale().filter((a) => ligneCatalogue(a.id).coche);
  if (!choisis.length) { toast('Cochez au moins un article', true); return; }
  const sansPrix = choisis.find((a) => ligneCatalogue(a.id).prix_vente === '');
  if (sansPrix) { toast('Indiquez le prix de « ' + sansPrix.designation + ' »', true); return; }
  try {
    const r = await apiConnecte({ action: 'ajouterAuCatalogue', data: { filiale_id: filialeActive(), lignes: choisis.map((a) => {
      const c = ligneCatalogue(a.id);
      return { article_id: a.id, prix_vente: nombre(c.prix_vente), stock_min: nombre(c.stock_min), prix_bouteille: nombre(c.prix_bouteille) };
    }) } });
    choisis.forEach((a) => { delete S.cat[a.id]; });
    toast(`${r.ajoutes} article${r.ajoutes > 1 ? 's' : ''} ajouté${r.ajoutes > 1 ? 's' : ''} ✔`);
    await synchroniser();
  } catch (e) { toast(messageReseau(e), true); }
}

function vueTransfert() {
  const f = filialeActive();
  const autres = S.filiales.filter((x) => x.id !== f);
  if (!S.trf.dest || !autres.find((x) => x.id === S.trf.dest)) S.trf.dest = ((autres.find((x) => x.type === 'DETAIL') || autres[0]) || {}).id || '';
  return `
    <div class="carte">
      <label>Envoyer vers</label>
      <select id="trf-dest">${autres.map((x) => `<option value="${esc(x.id)}" ${x.id === S.trf.dest ? 'selected' : ''}>${esc(x.nom)}${normaliser(x.nom) === normaliser(TYPES_FILIALE[x.type]) ? '' : ' (' + (TYPES_FILIALE[x.type] || x.type) + ')'}</option>`).join('')}</select>
      <p class="mini">La marchandise sort de « ${esc(nomFiliale(f))} » au coût moyen et entre dans la filiale choisie au même coût, sans marge.</p>
    </div>
    <input id="rech-trf" type="search" placeholder="🔎 Article à transférer…" autocomplete="off">
    <div id="liste-trf" class="liste"></div>
    <h3>Articles transférés</h3>
    <div id="lignes-trf" class="carte"></div>
    <button class="primaire" data-action="valider-transfert">Valider le transfert</button>`;
}

function majTransfert() {
  const zone = $('#lignes-trf');
  if (!zone) return;
  zone.innerHTML = S.trf.lignes.length ? S.trf.lignes.map((l, i) => {
    const a = article(l.article_id);
    const det = a.article_detail_id ? article(a.article_detail_id) : null;
    const s = stockDe(a.id) || { quantite: 0 };
    return `<div class="ligne-panier">
      <div><div class="titre">${esc(a.designation)}</div><div class="sous">en stock : ${quantiteUnite(s.quantite, a.unite)}</div>
        ${det ? `<label class="case" style="margin:6px 0 0"><input type="checkbox" data-champ="trf-conv" data-i="${i}" ${l.convertir ? 'checked' : ''}> Convertir en ${esc(det.designation)} (× ${qte(a.facteur_detail)})</label>
        <div class="mini" id="conv-${i}">${l.convertir ? '→ ' + quantiteUnite(l.quantite * a.facteur_detail, det.unite) : ''}</div>` : ''}
        ${l.quantite > s.quantite ? '<div class="alerte">Plus que le stock connu</div>' : ''}</div>
      <div class="qte">${champNombre('qte-trf', i, l.quantite)}<button class="petit danger" data-action="retirer-trf" data-i="${i}">✕</button></div>
    </div>`;
  }).join('') : '<div class="vide">Touchez un article pour l\'ajouter</div>';
}

async function validerTransfert() {
  const lignes = S.trf.lignes.filter((l) => l.quantite > 0);
  if (!S.trf.dest) { toast('Choisissez la filiale de destination', true); return; }
  if (!lignes.length) { toast('Ajoutez au moins un article', true); return; }
  await mettreEnFile('TRANSFERT', { id: nouvelId('T'), filiale_id: filialeActive(), filiale_dest: S.trf.dest,
    lignes: lignes.map((l) => { const a = article(l.article_id); return { article_id: l.article_id, quantite: l.quantite, article_dest_id: l.convertir && a.article_detail_id ? a.article_detail_id : '' }; }) });
  toast('Transfert enregistré ✔ vers ' + nomFiliale(S.trf.dest));
  S.trf = { dest: S.trf.dest, lignes: [] };
  rafraichirVue(true);
}

function vueInventaire() {
  const f = filialeActive();
  const liste = S.articles.filter((a) => stockable(a) && stockDe(a.id, f)).sort((a, b) => String(a.designation).localeCompare(String(b.designation), 'fr'));
  return `
    <form id="form-inventaire" class="carte">
      <label>Article compté</label>
      <select name="article_id" id="inv-article" required><option value="">— choisir —</option>${liste.map((a) => `<option value="${esc(a.id)}">${esc(a.designation)}</option>`).join('')}</select>
      <div class="mini" id="inv-theorique"></div>
      <label>Quantité comptée <span class="mini" id="inv-libelle-q"></span></label>
      <input name="quantite_comptee" type="number" inputmode="decimal" min="0" step="any">
      <div id="inv-vides" hidden><label>Bouteilles vides comptées</label><input name="vides_comptees" type="number" inputmode="decimal" min="0" step="any"></div>
      <input name="motif" placeholder="Motif (ex. inventaire fin de mois, casse…)">
      <button class="primaire" type="submit">Corriger le stock</button>
    </form>
    <p class="note">L'écart (perte ou surplus) est enregistré dans l'historique des mouvements, au coût moyen.</p>`;
}

function vueNouvelArticle() {
  const stockables = S.articles.filter(stockable);
  return `
    <form id="form-article" class="carte">
      <input name="designation" placeholder="Désignation (ex. Riz sac 25 kg)" required>
      <div class="grille2">
        <div><label>Référence</label><input name="reference"></div>
        <div><label>Unité</label><input name="unite" placeholder="sac, kg, carton…"></div>
      </div>
      <label>Type</label>
      <select name="type" id="type-article"><option value="STOCKABLE">Stockable (suivi en stock)</option><option value="NON_STOCKABLE">Non stockable (service, consommable)</option><option value="GAZ">Bouteille de gaz (pleines / vides)</option></select>
      <div class="grille2 seul-gaz" hidden>
        <div><label>Marque</label><input name="marque" placeholder="Oryx, Total, Petroci…"></div>
        <div><label>Contenance (kg)</label><input name="contenance" type="number" inputmode="decimal" min="0" step="any" placeholder="12,5"></div>
      </div>
      <h3>Prix de vente par filiale</h3>
      ${S.filiales.map((x) => `<div class="grille2"><div><label>${esc(x.nom)} : <span class="pas-gaz">prix</span><span class="seul-gaz" hidden>recharge</span></label><input name="prix_${esc(x.id)}" type="number" inputmode="decimal" min="0" step="any" placeholder="non vendu"></div><div><label>Alerte si ≤</label><input name="min_${esc(x.id)}" type="number" inputmode="decimal" min="0" step="any"></div>
        <div class="seul-gaz" hidden><label>${esc(x.nom)} : bouteille neuve</label><input name="pb_${esc(x.id)}" type="number" inputmode="decimal" min="0" step="any"></div></div>`).join('')}
      <div class="pas-gaz"><h3>Vente au détail (optionnel)</h3>
      <div class="grille2">
        <div><label>Se convertit en</label><select name="article_detail_id"><option value="">— aucun —</option>${stockables.map((a) => `<option value="${esc(a.id)}">${esc(a.designation)}</option>`).join('')}</select></div>
        <div><label>Combien par unité ?</label><input name="facteur_detail" type="number" inputmode="decimal" min="0" step="any" placeholder="ex. 25"></div>
      </div></div>
      <h3>Stock de départ dans « ${esc(nomFiliale(filialeActive()))} »</h3>
      <div class="grille2">
        <div><label>Quantité <span class="seul-gaz" hidden>(pleines)</span></label><input name="stock_initial" type="number" inputmode="decimal" min="0" step="any" value="0"></div>
        <div><label>Coût unitaire <span class="seul-gaz" hidden>(recharge)</span></label><input name="cout_initial" type="number" inputmode="decimal" min="0" step="any"></div>
        <div class="seul-gaz" hidden><label>Bouteilles vides</label><input name="vides_initiales" type="number" inputmode="decimal" min="0" step="any" value="0"></div>
        <div class="seul-gaz" hidden><label>Valeur d'une bouteille vide</label><input name="valeur_emballage" type="number" inputmode="decimal" min="0" step="any"></div>
      </div>
      <button class="primaire" type="submit">Créer l'article</button>
    </form>`;
}

async function creerArticle(form) {
  const fd = new FormData(form);
  const filiales = {};
  S.filiales.forEach((x) => {
    const p = fd.get('prix_' + x.id);
    if (p !== '' && p !== null) filiales[x.id] = { prix_vente: p, stock_min: fd.get('min_' + x.id) || 0, prix_bouteille: fd.get('pb_' + x.id) || 0 };
  });
  if (!Object.keys(filiales).length) { toast('Indiquez au moins un prix de vente (dans une filiale)', true); return; }
  const b = form.querySelector('button[type=submit]');
  b.disabled = true;
  try {
    await apiConnecte({ action: 'saveArticle', data: {
      designation: fd.get('designation'), reference: fd.get('reference'), unite: fd.get('unite'), type: fd.get('type'),
      article_detail_id: fd.get('article_detail_id'), facteur_detail: fd.get('facteur_detail'), filiales, marque: fd.get('marque'), contenance: fd.get('contenance'),
      stock_initial: { filiale_id: filialeActive(), quantite: fd.get('stock_initial'), cout: fd.get('cout_initial'), vides: fd.get('vides_initiales'), valeur_emballage: fd.get('valeur_emballage') }
    } });
    toast('Article créé ✔');
    form.reset();
    await synchroniser();
  } catch (e) { toast(messageReseau(e), true); } finally { b.disabled = false; }
}

// ---------- Achats ----------
function vueAchats() {
  const onglets = ongletsSous('achats', [['reception', 'Réception'], ['commande', 'Bon de commande'], ['frais', 'Frais après coup']]);
  const sous = { reception: vueReception, commande: vueCommande, frais: vueFraisApresCoup }[S.sous.achats] || vueReception;
  return `<h2>Achats · ${esc(nomFiliale(filialeActive()))}</h2>${onglets}${sous()}`;
}

function choixFournisseur(id) {
  return `<label>Fournisseur</label>
    <select id="${id}"><option value="">— sans fournisseur —</option>${S.fournisseurs.slice().sort((a, b) => String(a.nom).localeCompare(String(b.nom), 'fr')).map((x) => `<option value="${esc(x.id)}">${esc(x.nom)}</option>`).join('')}<option value="__nouveau">+ Nouveau fournisseur</option></select>
    <div id="${id}-nouveau" hidden><input id="${id}-nom" placeholder="Nom du fournisseur"><input id="${id}-tel" type="tel" placeholder="Téléphone"></div>`;
}

async function lireFournisseur(id) {
  let v = $('#' + id).value;
  if (v === '__nouveau') {
    const nom = $('#' + id + '-nom').value.trim();
    if (!nom) { toast('Indiquez le nom du nouveau fournisseur', true); return null; }
    v = nouvelId('FR');
    await mettreEnFile('FOURNISSEUR', { id: v, nom, telephone: $('#' + id + '-tel').value.trim() });
  }
  return v;
}

const commandesOuvertes = () => S.commandes.filter((c) => c.filiale_id === filialeActive() && (c.statut === 'OUVERTE' || c.statut === 'PARTIELLE'));

function vueReception() {
  return `
    <div class="carte">
      ${choixFournisseur('rec-four')}
      <label>Bon de commande (optionnel)</label>
      <select id="rec-commande"><option value="">— réception directe —</option>${commandesOuvertes().map((c) => `<option value="${esc(c.id)}" ${c.id === S.rec.commande_id ? 'selected' : ''}>${esc(c.fournisseur_nom || 'BC')} · ${jourCourt(c.date)} · ${argent(c.total)}${c.statut === 'PARTIELLE' ? ' (partiel)' : ''}</option>`).join('')}</select>
    </div>
    <input id="rech-rec" type="search" placeholder="🔎 Article reçu…" autocomplete="off">
    <div id="liste-rec" class="liste"></div>
    <h3>Articles reçus</h3>
    <div id="lignes-rec"></div>
    <h3>Frais d'approche</h3>
    <div id="frais-rec"></div>
    <button class="petit" style="width:100%;margin-bottom:12px" data-action="ajouter-frais">+ Ajouter un frais (transport, manutention…)</button>
    <div id="resume-rec" class="carte"></div>
    <button class="primaire" data-action="valider-reception">Valider la réception</button>`;
}

function majReception() {
  const zl = $('#lignes-rec');
  const zf = $('#frais-rec');
  if (!zl || !zf) return;
  zl.innerHTML = S.rec.lignes.length ? S.rec.lignes.map((l, i) => {
    const a = article(l.article_id) || { designation: '?' };
    return `<div class="carte" style="margin-bottom:8px">
      <div class="titre">${esc(a.designation)}${stockable(a) ? '' : '<span class="tag">non stocké</span>'}${l.commandee ? `<span class="mini"> · commandé ${qte(l.commandee)}</span>` : ''}
        <button class="petit danger" style="float:right" data-action="retirer-rec" data-i="${i}">✕</button></div>
      <div class="grille2">
        <div><label>${estGaz(a) ? 'Pleines reçues' : 'Quantité reçue'}</label>${champNombre('qte-rec', i, l.quantite)}</div>
        <div><label>${estGaz(a) ? 'Prix recharge' : 'Prix d\'achat unitaire'}</label>${champNombre('prix-rec', i, l.prix)}</div>
        ${estGaz(a) ? `<div><label>Vides rendus au fournisseur</label>${champNombre('vides-rec', i, l.vides_rendus)}</div>
        <div><label>Prix d'une bouteille neuve</label>${champNombre('emb-rec', i, l.prix_emballage)}</div>` : ''}
      </div>${estGaz(a) ? '<div class="mini">Les bouteilles reçues sans vide rendu sont des bouteilles neuves achetées.</div>' : ''}</div>`;
  }).join('') : '<div class="carte"><div class="vide">Touchez un article pour l\'ajouter</div></div>';
  zf.innerHTML = S.rec.frais.map((x, i) => `
    <div class="carte" style="margin-bottom:8px">
      <div class="grille3">
        <div><label>Nature</label><select data-champ="nature-frais" data-i="${i}">${Object.entries(NATURES_FRAIS).map(([k, v]) => `<option value="${k}" ${x.nature === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
        <div><label>Montant</label>${champNombre('montant-frais', i, x.montant)}</div>
        <div><label>Détail</label><input data-champ="libelle-frais" data-i="${i}" value="${esc(x.libelle)}" placeholder="ex. camion"></div>
      </div>
      <button class="petit danger" data-action="retirer-frais" data-i="${i}">Retirer ce frais</button>
    </div>`).join('');
  majResumeReception();
}

function majResumeReception() {
  const z = $('#resume-rec');
  if (!z) return;
  const lignes = S.rec.lignes.filter((l) => l.quantite > 0);
  const bouteillesNeuves = (l) => (estGaz(article(l.article_id)) ? Math.max(l.quantite - (l.vides_rendus || 0), 0) * (l.prix_emballage || 0) : 0);
  const totalAchat = lignes.reduce((s, l) => s + l.quantite * l.prix + bouteillesNeuves(l), 0);
  const totalFrais = S.rec.frais.reduce((s, x) => s + (Number(x.montant) || 0), 0);
  const parts = repartir(lignes, totalFrais);
  const details = lignes.map((l, i) => {
    const a = article(l.article_id);
    if (!stockable(a)) return `<tr class="sous"><td>${esc(a.designation)} (passé en charge)</td><td>${argent(l.quantite * l.prix)}</td></tr>`;
    return `<tr class="sous"><td>${esc(a.designation)} : coût de revient / ${esc(a.unite)}</td><td>${argent(l.prix + parts[i] / l.quantite)}</td></tr>`
      + (bouteillesNeuves(l) ? `<tr class="sous"><td>dont ${qte(l.quantite - l.vides_rendus)} bouteille(s) neuve(s)</td><td>${argent(bouteillesNeuves(l))}</td></tr>` : '');
  }).join('');
  const sansStock = totalFrais > 0 && !lignes.some((l) => stockable(article(l.article_id)));
  z.innerHTML = `<table class="tableau">
    <tr><td>Total marchandises</td><td>${argent(totalAchat)}</td></tr>
    <tr><td>Frais d'approche</td><td>${argent(totalFrais)}</td></tr>
    ${details}
    <tr class="fort"><td>Coût total</td><td>${argent(totalAchat + totalFrais)}</td></tr></table>
    ${sansStock ? '<p class="mini">Aucun article stockable : les frais seront comptés en charges.</p>' : '<p class="mini">Les frais sont répartis sur les articles stockables selon leur valeur.</p>'}`;
}

function choisirCommande(id) {
  S.rec.commande_id = id;
  const c = S.commandes.find((x) => x.id === id);
  if (!c) { S.rec.lignes = []; majReception(); return; }
  S.rec.lignes = c.lignes.map((l) => {
    const r = { article_id: l.article_id, quantite: Math.max(l.quantite - l.quantite_recue, 0), prix: l.prix, commandee: l.quantite };
    if (estGaz(article(l.article_id))) Object.assign(r, { vides_rendus: r.quantite, videsAuto: true, prix_emballage: Number((stockDe(l.article_id) || {}).valeur_emballage) || 0 });
    return r;
  }).filter((l) => l.quantite > 0);
  const sel = $('#rec-four');
  if (sel && c.fournisseur_id) sel.value = c.fournisseur_id;
  majReception();
}

async function validerReception() {
  const lignes = S.rec.lignes.filter((l) => l.quantite > 0);
  if (!lignes.length) { toast('Ajoutez au moins un article reçu', true); return; }
  const frais = S.rec.frais.filter((x) => Number(x.montant) > 0).map((x) => ({ nature: x.nature, montant: Number(x.montant), libelle: x.libelle }));
  const fournisseurId = await lireFournisseur('rec-four');
  if (fournisseurId === null) return;
  const totalAchat = lignes.reduce((s, l) => s + l.quantite * l.prix + (estGaz(article(l.article_id)) ? Math.max(l.quantite - l.vides_rendus, 0) * l.prix_emballage : 0), 0);
  const totalFrais = frais.reduce((s, x) => s + x.montant, 0);
  if (lignes.some((l) => estGaz(article(l.article_id)) && l.vides_rendus > l.quantite)) { toast('Les vides rendus ne peuvent pas dépasser les pleines reçues', true); return; }
  await mettreEnFile('RECEPTION', { id: nouvelId('R'), filiale_id: filialeActive(), fournisseur_id: fournisseurId, commande_id: S.rec.commande_id || '', total_achat: totalAchat, total_frais: totalFrais,
    lignes: lignes.map((l) => (estGaz(article(l.article_id)) ? { article_id: l.article_id, quantite: l.quantite, prix: l.prix, vides_rendus: l.vides_rendus, prix_emballage: l.prix_emballage } : { article_id: l.article_id, quantite: l.quantite, prix: l.prix })), frais });
  toast('Réception enregistrée ✔ ' + argent(totalAchat + totalFrais));
  S.rec = { commande_id: '', lignes: [], frais: [] };
  rafraichirVue(true);
}

function vueCommande() {
  const ouvertes = commandesOuvertes();
  return `
    <div class="carte">${choixFournisseur('cmd-four')}</div>
    <input id="rech-cmd" type="search" placeholder="🔎 Article à commander…" autocomplete="off">
    <div id="liste-cmd" class="liste"></div>
    <h3>Articles commandés</h3>
    <div id="lignes-cmd" class="carte"></div>
    <div class="total"><span>Total</span><span id="total-cmd">${argent(0)}</span></div>
    <button class="primaire" data-action="valider-commande">Enregistrer le bon de commande</button>
    <h3>Bons de commande en cours</h3>
    ${ouvertes.length ? ouvertes.map((c) => `<div class="carte">
      <div class="titre">${esc(c.fournisseur_nom || 'Fournisseur')} <span class="etat ${c.statut === 'PARTIELLE' ? 'EN_ATTENTE' : 'A_LIVRER'}">${c.statut === 'PARTIELLE' ? 'Partiel' : 'Ouvert'}</span></div>
      <div class="sous">${jourCourt(c.date)} · ${argent(c.total)}</div>
      ${c.lignes.map((l) => `<div class="mini">${esc((article(l.article_id) || {}).designation || l.article_id)} : reçu ${qte(l.quantite_recue)} / ${qte(l.quantite)}</div>`).join('')}
    </div>`).join('') : '<div class="vide">Aucun bon de commande en cours</div>'}`;
}

function majCommande() {
  const zone = $('#lignes-cmd');
  if (!zone) return;
  zone.innerHTML = S.cmd.lignes.length ? S.cmd.lignes.map((l, i) => `
    <div class="ligne-panier"><div><div class="titre">${esc((article(l.article_id) || {}).designation)}</div>
      <div class="grille2"><div><label>Quantité</label>${champNombre('qte-cmd', i, l.quantite)}</div><div><label>Prix unitaire</label>${champNombre('prix-cmd', i, l.prix)}</div></div></div>
      <button class="petit danger" data-action="retirer-cmd" data-i="${i}">✕</button></div>`).join('') : '<div class="vide">Touchez un article pour l\'ajouter</div>';
  const t = $('#total-cmd');
  if (t) t.textContent = argent(S.cmd.lignes.reduce((s, l) => s + l.quantite * l.prix, 0));
}

async function validerCommande() {
  const lignes = S.cmd.lignes.filter((l) => l.quantite > 0);
  if (!lignes.length) { toast('Ajoutez au moins un article', true); return; }
  if (!$('#cmd-four').value) { toast('Choisissez le fournisseur', true); return; }
  const fournisseurId = await lireFournisseur('cmd-four');
  if (fournisseurId === null) return;
  await mettreEnFile('COMMANDE', { id: nouvelId('BC'), filiale_id: filialeActive(), fournisseur_id: fournisseurId, total: lignes.reduce((s, l) => s + l.quantite * l.prix, 0), lignes: lignes.map((l) => ({ article_id: l.article_id, quantite: l.quantite, prix: l.prix })) });
  toast('Bon de commande enregistré ✔');
  S.cmd = { lignes: [] };
  rafraichirVue(true);
}

function vueFraisApresCoup() {
  const recs = S.receptions.filter((r) => r.filiale_id === filialeActive()).slice().reverse();
  return `
    <p class="note">Pour une facture reçue après la réception (transporteur, douane…). Le montant est ajouté au coût du stock encore présent ; la part déjà vendue passe en charges.</p>
    <form id="form-frais" class="carte">
      <label>Réception concernée</label>
      <select name="reception_id" required><option value="">— choisir —</option>${recs.map((r) => `<option value="${esc(r.id)}">${jourCourt(r.date)} · ${esc(r.fournisseur_nom || 'sans fournisseur')} · ${argent(r.total_achat)}${r.total_frais ? ' (+' + argent(r.total_frais) + ' frais)' : ''}</option>`).join('')}</select>
      <div class="grille2">
        <div><label>Nature</label><select name="nature">${Object.entries(NATURES_FRAIS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></div>
        <div><label>Montant</label><input name="montant" type="number" inputmode="decimal" min="0" step="any" required></div>
      </div>
      <input name="libelle" placeholder="Détail (ex. facture transporteur n°…)">
      <button class="primaire" type="submit">Ajouter le frais</button>
    </form>`;
}

// ---------- Dépenses ----------
function vueDepenses() {
  const f = filialeActive();
  const debut = new Date(debutMois()).getTime() - 43200000;
  const liste = S.depenses.filter((x) => x.filiale_id === f).sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const totalMois = liste.filter((x) => new Date(x.date).getTime() >= debut).reduce((s, x) => s + x.montant, 0);
  const saisissables = Object.entries(CATEGORIES).filter(([k]) => !['ACHAT_NON_STOCKE', 'FRAIS_APPROCHE', 'PERTE_CAISSE'].includes(k));
  return `
    <h2>Dépenses · ${esc(nomFiliale(f))}</h2>
    <form id="form-depense" class="carte">
      <label>Catégorie</label>
      <select name="categorie">${saisissables.map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
      <label>Montant</label>
      <input name="montant" type="number" inputmode="decimal" min="0" step="any" required>
      <input name="libelle" placeholder="Libellé (ex. salaire novembre)">
      <input name="beneficiaire" placeholder="Bénéficiaire (ex. nom de l'employé)">
      ${aUneCaisse(f) ? '<label class="case"><input type="checkbox" name="caisse" checked> Payée avec l\'argent de ma caisse</label>' : ''}
      <button class="primaire" type="submit">Enregistrer la dépense</button>
    </form>
    ${typeFiliale(f) === 'MOBILE_MONEY' ? '<p class="note">Mobile money : la dépense est payée avec l\'argent des comptes ou de la caisse, donc le <b>fond de roulement baisse</b> du même montant (pas de faux manquant au prochain point).</p>'
      : '<p class="note">Salaires, loyer, électricité, carburant… Ces charges ne changent pas le coût du stock : elles comptent dans le résultat de la filiale. Le transport d\'une marchandise achetée se saisit plutôt dans la réception (frais d\'approche).</p>'}
    <h3>Ce mois-ci : ${argent(totalMois)}</h3>
    <div class="liste">${liste.slice(0, 40).map((x) => `<div class="element"><div><div class="titre">${esc(CATEGORIES[x.categorie] || x.categorie)}</div><div class="sous">${jourCourt(x.date)}${x.libelle ? ' · ' + esc(x.libelle) : ''}${x.beneficiaire ? ' · ' + esc(x.beneficiaire) : ''}${x.local ? ' · pas encore envoyée' : ''}</div></div><b>${argent(x.montant)}</b></div>`).join('') || '<div class="vide">Aucune dépense récente</div>'}</div>`;
}

// ---------- Livraisons ----------
function vueLivraisons() {
  const miennes = mesFiliales();
  const plusieurs = miennes.length > 1;
  if (!S.livFiltre || (S.livFiltre !== '*' && !miennes.includes(S.livFiltre))) S.livFiltre = plusieurs ? '*' : miennes[0];
  const filtre = plusieurs ? S.livFiltre : (miennes[0] || filialeActive());
  const liste = S.livraisons.filter((l) => l.statut !== 'LIVREE' && (filtre === '*' ? miennes.includes(l.filiale_id) : l.filiale_id === filtre))
    .sort((a, b) => String(a.date_vente).localeCompare(String(b.date_vente)));
  const libelles = { A_LIVRER: 'À livrer', EN_COURS: 'En cours', ECHEC: 'Échec', LIVREE: 'Livrée' };
  const compte = (id) => S.livraisons.filter((l) => l.statut !== 'LIVREE' && (id === '*' ? miennes.includes(l.filiale_id) : l.filiale_id === id)).length;
  return `<h2>Livraisons${filtre === '*' ? '' : ' · ' + esc(nomFiliale(filtre))}</h2>
    ${plusieurs ? `<div class="onglets">${[['*', 'Toutes mes filiales']].concat(miennes.map((id) => [id, nomFiliale(id)])).map(([k, n]) => `<button data-liv-filtre="${esc(k)}" class="${filtre === k ? 'actif' : ''}">${esc(n)} (${compte(k)})</button>`).join('')}</div>` : ''}
    ${liste.length ? liste.map((l) => `<div class="carte">
      <div style="display:flex;justify-content:space-between;gap:8px"><div class="titre">${esc(l.client_nom)}${filtre === '*' ? `<span class="tag">${esc(nomFiliale(l.filiale_id))}</span>` : ''}</div><span class="etat ${esc(l.statut)}">${libelles[l.statut] || esc(l.statut)}</span></div>
      <div class="sous">📍 ${esc(l.adresse || 'Adresse non précisée')}</div>
      ${l.telephone ? `<div class="sous">📞 <a href="tel:${esc(l.telephone)}">${esc(l.telephone)}</a></div>` : ''}
      <div class="sous">${dateCourte(l.date_vente)} · ${argent(l.total)}${l.local ? ' · pas encore synchronisée' : ''}</div>
      <div class="actions">
        ${l.statut === 'A_LIVRER' || l.statut === 'ECHEC' ? `<button class="petit" data-action="livraison" data-id="${esc(l.id)}" data-statut="EN_COURS">🛵 En route</button>` : ''}
        <button class="petit ok" data-action="livraison" data-id="${esc(l.id)}" data-statut="LIVREE">✔ Livrée</button>
        <button class="petit danger" data-action="livraison" data-id="${esc(l.id)}" data-statut="ECHEC">✖ Échec</button>
      </div></div>`).join('') : '<div class="vide">Aucune livraison en attente 🎉</div>'}`;
}

// ---------- Plus : synchro, résultat, compte, administration ----------
function vuePlus() {
  const u = user();
  const attente = enAttente();
  const erreurs = enErreur();
  const libelleType = { VENTE: 'Vente', RECEPTION: 'Réception', COMMANDE: 'Bon de commande', FRAIS: 'Frais', TRANSFERT: 'Transfert', DEPENSE: 'Dépense', AJUSTEMENT: 'Inventaire', CLIENT: 'Client', FOURNISSEUR: 'Fournisseur', LIVRAISON: 'Livraison' };
  const ligneOp = (o) => `<div class="element"><div>
      <div class="titre">${libelleType[o.type] || o.type} <span class="etat ${o.statut}">${o.statut === 'ERREUR' ? 'Refusée' : 'En attente'}</span></div>
      <div class="sous">${dateCourte(o.date)}${o.data.filiale_id ? ' · ' + esc(nomFiliale(o.data.filiale_id)) : ''}${o.data.total ? ' · ' + argent(o.data.total) : o.data.montant ? ' · ' + argent(o.data.montant) : ''}</div>
      ${o.erreur ? `<div class="alerte">${esc(o.erreur)}</div>` : ''}</div>
      ${o.statut === 'ERREUR' ? `<button class="petit danger" data-action="suppr-op" data-guid="${esc(o.guid)}">Supprimer</button>` : ''}</div>`;
  const autres = S.autresVues || [];
  return `${S.bulletin && role() !== 'admin' ? bulletin(S.bulletin) : ''}
    ${autres.length ? `<div class="raccourcis">${autres.map((v) => `<button data-vue="${v}">${icone(v)}<span>${VUES[v].nom}</span></button>`).join('')}</div>` : ''}
    <h2>${esc(u.nom)} <span class="badge">${esc(u.role)}</span></h2>
    <h3>Synchronisation</h3>
    <div class="carte">
      <div>Dernière synchro : <b>${S.derniereSynchro ? dateCourte(S.derniereSynchro) : 'jamais'}</b></div>
      <div>En attente d'envoi : <b>${attente.length}</b></div>
      ${S.erreurSynchro ? `<div class="alerte">${esc(S.erreurSynchro)}</div>` : ''}
      <div class="actions"><button class="ok" data-action="synchro">🔄 Synchroniser maintenant</button></div>
    </div>
    ${attente.length || erreurs.length ? `<div class="liste">${erreurs.concat(attente).map(ligneOp).join('')}</div>` : ''}
    <h3>Changer mon mot de passe</h3>
    <form id="form-mdp" class="carte">
      <input name="ancien" type="password" placeholder="Mot de passe actuel" autocomplete="current-password" required>
      <input name="nouveau" type="password" placeholder="Nouveau mot de passe (8 caractères min.)" autocomplete="new-password" minlength="8" required>
      <input name="confirmation" type="password" placeholder="Confirmer le nouveau mot de passe" autocomplete="new-password" required>
      <button class="primaire" type="submit">Changer le mot de passe</button>
    </form>
    ${carteNotifications()}
    ${role() !== 'admin' ? vueMesEcarts() : ''}
    ${role() === 'admin' ? vueAdminFiliales() + vueAdminUtilisateurs() : ''}
    <h3>Session</h3>
    <button class="danger" style="width:100%" data-action="deconnexion">Se déconnecter</button>
    <p class="note" style="text-align:center">Les données restent sur ce téléphone pour fonctionner hors ligne.</p>`;
}

function vueAdminFiliales() {
  return `
    <h3>Filiales / activités (admin)</h3>
    <div class="liste">${S.filiales.map((x) => `<div class="element"><div><div class="titre">${esc(x.nom)}</div><div class="sous">${esc(TYPES_FILIALE[x.type] || x.type)} · code ${esc(x.id)}</div></div></div>`).join('')}</div>
    <form id="form-filiale" class="carte" style="margin-top:10px">
      <div class="grille2"><div><input name="nom" placeholder="Nouvelle filiale" required></div>
      <div><select name="type">${Object.entries(TYPES_FILIALE).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></div></div>
      <button class="primaire" type="submit">Ajouter la filiale</button>
    </form>`;
}

function vueAdminUtilisateurs() {
  const e = S.editionUtilisateur;
  const liste = S.utilisateurs;
  return `
    <h3>Utilisateurs (admin)</h3>
    <div class="liste">${liste === null ? '<div class="vide"><button data-action="charger-utilisateurs">Afficher les utilisateurs</button></div>'
      : liste.map((x) => `<div class="element"><div>
          <div class="titre">${esc(x.nom)} ${x.actif ? '' : '<span class="etat ERREUR">désactivé</span>'}</div>
          <div class="sous">${esc(x.login)} · ${esc(x.role)} · ${x.role === 'admin' || !(x.filiales || []).length ? 'tout le groupe' : (x.filiales || []).map((id) => esc(nomFiliale(id))).join(', ')}</div></div>
          <button class="petit" data-action="editer-utilisateur" data-login="${esc(x.login)}">Modifier</button></div>`).join('')}</div>
    <form id="form-utilisateur" class="carte" style="margin-top:10px">
      <div class="titre" style="margin-bottom:6px">${e ? 'Modifier « ' + esc(e.login) + ' »' : 'Créer un utilisateur'}</div>
      <input name="login" placeholder="Identifiant (ex. awa.detail)" autocapitalize="none" required value="${e ? esc(e.login) : ''}" ${e ? 'readonly' : ''}>
      <input name="nom" placeholder="Nom affiché" value="${e ? esc(e.nom) : ''}">
      <label>Rôle</label><select name="role">${[['gestionnaire', 'Gestionnaire'], ['vendeur', 'Vendeur (vend et livre)'], ['livreur', 'Livreur seul'], ['admin', 'Admin (tout le groupe)']].map(([k, v]) => `<option value="${k}" ${e && e.role === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
      <label>Filiales (une ou plusieurs)</label>
      <div class="carte" style="margin:4px 0 10px;padding:6px 12px">${S.filiales.map((x) => `<label class="case" style="margin:6px 0"><input type="checkbox" name="filiales" value="${esc(x.id)}" ${e && (e.filiales || []).includes(x.id) ? 'checked' : ''}> ${esc(x.nom)}</label>`).join('')}
        <div class="mini">L'admin voit toujours tout le groupe : pas besoin de cocher.</div></div>
      <label>Salaire mensuel de base (pour la fiche de paie)</label>
      <input name="salaire" type="number" inputmode="decimal" min="0" step="any" value="${e && e.salaire ? esc(e.salaire) : ''}" placeholder="ex. 50000">
      <input name="password" type="password" autocomplete="new-password" placeholder="${e ? 'Nouveau mot de passe (laisser vide pour ne pas changer)' : 'Mot de passe (8 caractères min.)'}" minlength="8" ${e ? '' : 'required'}>
      ${e ? `<label class="case"><input type="checkbox" name="actif" ${e.actif ? 'checked' : ''}> Compte actif</label>` : ''}
      <button class="primaire" type="submit">${e ? 'Enregistrer' : 'Créer le compte'}</button>
      ${e ? '<div class="actions"><button type="button" data-action="annuler-edition">Annuler</button></div>' : ''}
    </form>
    <p class="note">Une personne peut travailler sur plusieurs filiales : elle choisit la filiale dans la barre verte, et un livreur voit les livraisons de toutes ses filiales. Gestionnaire : achats, réceptions, stock, transferts, dépenses et ventes de ses filiales. Vendeur : ventes, clients et livraisons (il peut livrer lui-même). Livreur seul : uniquement les livraisons.</p>`;
}

async function chargerUtilisateurs() {
  try { S.utilisateurs = (await apiConnecte({ action: 'listUsers' })).users; rafraichirVue(true); }
  catch (e) { toast(messageReseau(e), true); }
}

async function enregistrerUtilisateur(form) {
  const f = new FormData(form);
  const data = { login: f.get('login').trim().toLowerCase(), nom: f.get('nom').trim(), role: f.get('role'), filiales: f.getAll('filiales') };
  if (data.role !== 'admin' && !data.filiales.length) { toast('Cochez au moins une filiale', true); return; }
  if (f.get('password')) data.password = f.get('password');
  if (f.get('salaire') !== '') data.salaire = nombre(f.get('salaire'));
  if (S.editionUtilisateur) data.actif = !!form.querySelector('[name=actif]').checked;
  const b = form.querySelector('button[type=submit]');
  b.disabled = true;
  try {
    const r = await apiConnecte({ action: 'saveUser', data });
    toast(r.cree ? 'Compte créé ✔ Donnez l\'identifiant et le mot de passe à la personne.' : 'Utilisateur modifié ✔');
    S.editionUtilisateur = null;
    await chargerUtilisateurs();
  } catch (e) { toast(messageReseau(e), true); } finally { b.disabled = false; }
}

async function changerMotDePasse(form) {
  const f = new FormData(form);
  if (f.get('nouveau') !== f.get('confirmation')) { toast('Les deux nouveaux mots de passe sont différents', true); return; }
  try { await apiConnecte({ action: 'changePassword', ancien: f.get('ancien'), nouveau: f.get('nouveau') }); form.reset(); toast('Mot de passe changé ✔'); }
  catch (e) { toast(messageReseau(e), true); }
}

// ---------- Événements ----------
function ajouterLigne(liste, articleId, champPrix) {
  const a = article(articleId);
  if (!a || liste.find((l) => l.article_id === a.id)) return;
  const s = stockDe(a.id) || {};
  liste.push({ article_id: a.id, quantite: 1, prix: Number(s[champPrix]) || 0 });
}

document.addEventListener('click', async (ev) => {
  const nav = ev.target.closest('[data-vue]');
  if (nav) { S.vue = nav.dataset.vue; afficher(); window.scrollTo(0, 0); if (S.vue === 'tableau' && !S.tb.chargement) chargerTableau(); return; }
  const per = ev.target.closest('[data-periode]');
  if (per) { S.tb.periode = per.dataset.periode; if (S.tb.periode === 'perso') rafraichirVue(true); else chargerTableau(); return; }
  const pai = ev.target.closest('[data-paiement]');
  if (pai) { S.paiement = pai.dataset.paiement; document.querySelectorAll('[data-paiement]').forEach((b) => b.classList.toggle('actif', b === pai)); const m = pai.closest('.carte').querySelector('.mini'); if (m) m.textContent = S.paiement === 'MOBILE' ? 'Payé par mobile money : n\'entre pas dans votre caisse espèces.' : 'Payé en espèces : compté dans votre caisse.'; return; }
  const pe = ev.target.closest('[data-ecarts-periode]');
  if (pe) { S.ecarts.periode = pe.dataset.ecartsPeriode; chargerEcarts(); return; }
  const tch = ev.target.closest('[data-tiers]');
  if (tch) { S.tiersChoisi = tch.dataset.tiers; S.releve = null; rafraichirVue(true); return; }
  const lf = ev.target.closest('[data-liv-filtre]');
  if (lf) { S.livFiltre = lf.dataset.livFiltre; rafraichirVue(true); return; }
  const tbf = ev.target.closest('[data-tb-filiale]');
  if (tbf) { S.tb.filiale = tbf.dataset.tbFiliale; chargerTableau(); return; }
  const sous = ev.target.closest('[data-sous]');
  if (sous) { const [v, k] = sous.dataset.sous.split(':'); S.sous[v] = k; rafraichirVue(true); return; }
  const el = ev.target.closest('[data-action]');
  if (!el) return;
  const i = Number(el.dataset.i);
  const bloquer = async (fn) => { el.disabled = true; try { await fn(); } finally { el.disabled = false; } };
  switch (el.dataset.action) {
    case 'synchro': synchroniser(true); break;
    case 'actualiser-tableau': chargerTableau(); break;
    case 'valider-point': await bloquer(() => validerPoint(el.dataset.id)); break;
    case 'valider-caisse': await bloquer(() => validerPointCaisse(el.dataset.id)); break;
    case 'vente-oubliee': {
      const p = S.pointsCaisse.find((x) => x.id === el.dataset.id);
      if (!p) break;
      S.regul = p.id; S.panier = []; S.paiement = 'ESPECES';
      if (p.filiale_id !== filialeActive()) { S.filialeChoisie = p.filiale_id; await idb.put('kv', p.filiale_id, 'filialeChoisie'); }
      S.vue = 'vente'; afficher(); window.scrollTo(0, 0);
      break;
    }
    case 'annuler-regul': S.regul = null; S.panier = []; S.vue = 'caisse'; afficher(); break;
    case 'charger-ecarts': chargerEcarts(); break;
    case 'ouvrir-fiche': S.ecarts.fiche = S.ecarts.fiche === el.dataset.login ? '' : el.dataset.login; S.bulletin = null; rafraichirVue(true); majNetFiche(); break;
    case 'voir-bulletin': S.bulletin = trouverFiche(el.dataset.id); rafraichirVue(true); window.scrollTo(0, 0); break;
    case 'fermer-bulletin': S.bulletin = null; rafraichirVue(true); break;
    case 'whatsapp-bulletin': if (S.bulletin) window.open('https://wa.me/?text=' + encodeURIComponent(texteBulletin(S.bulletin)), '_blank'); break;
    case 'annuler-fiche': await bloquer(() => annulerFiche(el.dataset.id)); break;
    case 'tiers-confirmer': case 'tiers-annuler': S.tiersAction = { id: el.dataset.id, action: el.dataset.action === 'tiers-confirmer' ? 'CONFIRMER' : 'ANNULER' }; rafraichirVue(true); break;
    case 'tiers-fermer': S.tiersAction = null; rafraichirVue(true); break;
    case 'ordre-nouveau': S.ordreForm = !S.ordreForm; rafraichirVue(true); break;
    case 'ordre-modifier': S.ordreEdit = el.dataset.id; rafraichirVue(true); break;
    case 'ordre-fermer': S.ordreEdit = ''; rafraichirVue(true); break;
    case 'ordre-suspendre': case 'ordre-reprendre': case 'ordre-arreter': {
      const o = S.ordresTiers.find((x) => x.id === el.dataset.id);
      if (!o) break;
      const act = { 'ordre-suspendre': 'SUSPENDRE', 'ordre-reprendre': 'REPRENDRE', 'ordre-arreter': 'ARRETER' }[el.dataset.action];
      if (act === 'ARRETER' && !window.confirm(`Arrêter l'ordre « ${o.libelle} » ?\nAucune nouvelle échéance ne sera créée. Les échéances déjà créées restent à confirmer ou annuler.`)) break;
      if (act === 'REPRENDRE' && !window.confirm('Reprendre cet ordre ?\nLes fins de mois passées pendant la suspension ne seront pas rattrapées.')) break;
      await mettreEnFile('ORDRE_TIERS', { action: act, ordre_id: o.id });
      toast({ SUSPENDRE: 'Ordre suspendu', REPRENDRE: 'Ordre repris ✔', ARRETER: 'Ordre arrêté' }[act]);
      rafraichirVue(true);
      break;
    }
    case 'activer-notifications':
      try { await Notification.requestPermission(); } catch (e) { /* refusé */ }
      if (Notification.permission === 'granted') { toast('Notifications activées ✔'); S.notifies = []; await notifierTiers(); }
      rafraichirVue(true);
      break;
    case 'voir-vente': { const z = document.getElementById('art-' + el.dataset.id); if (z) z.hidden = !z.hidden; break; }
    case 'valider-achat': await bloquer(() => validerAchat(el.dataset.id, el.dataset.decision)); break;
    case 'imprimer-releve': window.print(); break;
    case 'whatsapp-releve': {
      const t = tiersDe(S.tiersChoisi);
      if (!t || !S.releve) break;
      const tel = String(t.telephone || '').replace(/\D/g, '');
      window.open('https://wa.me/' + (tel ? (tel.length <= 10 ? '229' + tel : tel) : '') + '?text=' + encodeURIComponent(texteReleve(t, S.releve.debut, S.releve.fin)), '_blank');
      break;
    }
    case 'ajouter-vente': {
      const a = article(el.dataset.id);
      const l = S.panier.find((x) => x.article_id === el.dataset.id && (!estGaz(a) || (x.mode === 'ECHANGE' && !x.article_vide_id)));
      if (l) l.quantite += 1;
      else if (estGaz(a)) { const s = stockDe(a.id) || {}; S.panier.push({ article_id: a.id, quantite: 1, prix: Number(s.prix_vente) || 0, mode: 'ECHANGE', prix_bouteille: Number(s.prix_bouteille) || 0 }); }
      else ajouterLigne(S.panier, el.dataset.id, 'prix_vente');
      majPanier(); break;
    }
    case 'plus': S.panier[i].quantite += 1; majPanier(); break;
    case 'moins': S.panier[i].quantite -= 1; if (S.panier[i].quantite <= 0) S.panier.splice(i, 1); majPanier(); break;
    case 'valider-vente': await bloquer(validerVente); break;
    case 'ajouter-reception': {
      ajouterLigne(S.rec.lignes, el.dataset.id, 'dernier_prix_achat');
      const l = S.rec.lignes[S.rec.lignes.length - 1];
      if (l && l.article_id === el.dataset.id && estGaz(article(l.article_id)) && l.vides_rendus === undefined) Object.assign(l, { vides_rendus: l.quantite, videsAuto: true, prix_emballage: Number((stockDe(l.article_id) || {}).valeur_emballage) || 0 });
      majReception(); break;
    }
    case 'retirer-rec': S.rec.lignes.splice(i, 1); majReception(); break;
    case 'ajouter-frais': S.rec.frais.push({ nature: 'TRANSPORT', montant: '', libelle: '' }); majReception(); break;
    case 'retirer-frais': S.rec.frais.splice(i, 1); majReception(); break;
    case 'valider-reception': await bloquer(validerReception); break;
    case 'ajouter-commande': ajouterLigne(S.cmd.lignes, el.dataset.id, 'dernier_prix_achat'); majCommande(); break;
    case 'retirer-cmd': S.cmd.lignes.splice(i, 1); majCommande(); break;
    case 'valider-commande': await bloquer(validerCommande); break;
    case 'ajouter-transfert': {
      const a = article(el.dataset.id);
      const dest = filiale(S.trf.dest);
      if (a && !S.trf.lignes.find((l) => l.article_id === a.id)) S.trf.lignes.push({ article_id: a.id, quantite: 1, convertir: !!(a.article_detail_id && dest && dest.type === 'DETAIL') });
      majTransfert(); break;
    }
    case 'retirer-trf': S.trf.lignes.splice(i, 1); majTransfert(); break;
    case 'valider-transfert': await bloquer(validerTransfert); break;
    case 'ajouter-catalogue': await bloquer(ajouterDuCatalogue); break;
    case 'editer-prix': S.editPrix = S.editPrix === el.dataset.id ? null : el.dataset.id; majListeStock(); break;
    case 'annuler-prix': S.editPrix = null; majListeStock(); break;
    case 'livraison': el.disabled = true; await mettreEnFile('LIVRAISON', { id: el.dataset.id, statut: el.dataset.statut });
      toast(el.dataset.statut === 'LIVREE' ? 'Livraison validée ✔' : el.dataset.statut === 'ECHEC' ? 'Échec enregistré' : 'En route 🛵'); rafraichirVue(true); break;
    case 'suppr-op': await idb.del('file', el.dataset.guid); S.file = S.file.filter((o) => o.guid !== el.dataset.guid); afficherStatut(); rafraichirVue(true); synchroniser(); break;
    case 'charger-utilisateurs': chargerUtilisateurs(); break;
    case 'editer-utilisateur': S.editionUtilisateur = (S.utilisateurs || []).find((u) => u.login === el.dataset.login) || null; rafraichirVue(true); $('#form-utilisateur').scrollIntoView({ behavior: 'smooth' }); break;
    case 'annuler-edition': S.editionUtilisateur = null; rafraichirVue(true); break;
    case 'deconnexion': seDeconnecter(); break;
  }
});

document.addEventListener('input', (ev) => {
  const t = ev.target;
  const rech = { 'rech-vente': ['liste-vente', 'vente'], 'rech-rec': ['liste-rec', 'reception'], 'rech-cmd': ['liste-cmd', 'commande'], 'rech-trf': ['liste-trf', 'transfert'] }[t.id];
  if (rech) majRecherche(t.id, rech[0], rech[1]);
  if (t.id === 'rech-stock') majListeStock();
  if (t.dataset.champ === 'point-solde') majResumePoint();
  if (t.dataset.champ === 'caisse') majResumeCaisse();
  if (t.dataset.champ === 'fiche') majNetFiche();
  if (t.id === 'rech-cat') majCatalogue();
  if (t.dataset.champ && t.dataset.champ.startsWith('cat-') && t.dataset.champ !== 'cat-coche') {
    const c = ligneCatalogue(t.dataset.id);
    c[{ 'cat-prix': 'prix_vente', 'cat-min': 'stock_min', 'cat-pb': 'prix_bouteille' }[t.dataset.champ]] = t.value;
    if (t.dataset.champ === 'cat-prix' && t.value !== '' && !c.coche) { c.coche = true; const k = document.querySelector(`[data-champ="cat-coche"][data-id="${t.dataset.id}"]`); if (k) k.checked = true; majBoutonCatalogue(); }
  }
  const i = Number(t.dataset.i);
  const v = Math.max(0, nombre(t.value));
  switch (t.dataset.champ) {
    case 'qte-panier': if (S.panier[i]) { S.panier[i].quantite = v; $('#total').textContent = argent(totalPanier()); $('#calcul-' + i).innerHTML = texteCalcul(S.panier[i]); } break;
    case 'supplement-gaz': if (S.panier[i]) { S.panier[i].supplement = v; $('#total').textContent = argent(totalPanier()); $('#calcul-' + i).innerHTML = texteCalcul(S.panier[i]); } break;
    case 'qte-rec': if (S.rec.lignes[i]) {
      const l = S.rec.lignes[i];
      l.quantite = v;
      if (l.videsAuto) { l.vides_rendus = v; const z = document.querySelector(`[data-champ="vides-rec"][data-i="${i}"]`); if (z) z.value = v; }
      majResumeReception();
    } break;
    case 'vides-rec': if (S.rec.lignes[i]) { S.rec.lignes[i].vides_rendus = v; S.rec.lignes[i].videsAuto = false; majResumeReception(); } break;
    case 'emb-rec': if (S.rec.lignes[i]) { S.rec.lignes[i].prix_emballage = v; majResumeReception(); } break;
    case 'prix-rec': if (S.rec.lignes[i]) { S.rec.lignes[i].prix = v; majResumeReception(); } break;
    case 'montant-frais': if (S.rec.frais[i]) { S.rec.frais[i].montant = v; majResumeReception(); } break;
    case 'libelle-frais': if (S.rec.frais[i]) S.rec.frais[i].libelle = t.value; break;
    case 'qte-cmd': if (S.cmd.lignes[i]) { S.cmd.lignes[i].quantite = v; $('#total-cmd').textContent = argent(S.cmd.lignes.reduce((s, l) => s + l.quantite * l.prix, 0)); } break;
    case 'prix-cmd': if (S.cmd.lignes[i]) { S.cmd.lignes[i].prix = v; $('#total-cmd').textContent = argent(S.cmd.lignes.reduce((s, l) => s + l.quantite * l.prix, 0)); } break;
    case 'qte-trf': if (S.trf.lignes[i]) {
      S.trf.lignes[i].quantite = v;
      const a = article(S.trf.lignes[i].article_id); const z = $('#conv-' + i);
      if (z && S.trf.lignes[i].convertir) z.innerHTML = '→ ' + quantiteUnite(v * a.facteur_detail, (article(a.article_detail_id) || {}).unite);
    } break;
  }
});

document.addEventListener('change', async (ev) => {
  const t = ev.target;
  if (t.id === 'choix-filiale') { S.filialeChoisie = t.value; await idb.put('kv', t.value, 'filialeChoisie'); viderSaisies(); S.cat = {}; afficher(); return; }
  if (t.id === 'client') {
    $('#nouveau-client').hidden = t.value !== '__nouveau';
    const c = client(t.value);
    if (c && c.adresse && !$('#adresse').value) $('#adresse').value = c.adresse;
  }
  if (t.id === 'livrer') $('#adresse').hidden = !t.checked;
  if (t.id === 'rec-four' || t.id === 'cmd-four') $('#' + t.id + '-nouveau').hidden = t.value !== '__nouveau';
  if (t.id === 'rec-commande') choisirCommande(t.value);
  if (t.id === 'type-article') {
    const gaz = t.value === 'GAZ';
    document.querySelectorAll('#form-article .seul-gaz').forEach((e) => { e.hidden = !gaz; });
    document.querySelectorAll('#form-article .pas-gaz').forEach((e) => { e.hidden = gaz; });
  }
  if (t.id === 'trf-dest') {
    S.trf.dest = t.value;
    const versDetail = (filiale(t.value) || {}).type === 'DETAIL';
    S.trf.lignes.forEach((l) => { l.convertir = !!(article(l.article_id).article_detail_id && versDetail); });
    majTransfert();
  }
  if (t.id === 'inv-article') {
    const s = stockDe(t.value);
    const a = article(t.value);
    $('#inv-vides').hidden = !estGaz(a);
    $('#inv-libelle-q').textContent = estGaz(a) ? '(bouteilles pleines)' : '';
    $('#inv-theorique').textContent = s ? 'Stock selon l\'application : ' + quantiteUnite(s.quantite, (a || {}).unite).replace(/<[^>]+>/g, '') + (estGaz(a) ? ' pleines · ' + qte(s.vides || 0) + ' vides' : '') : '';
  }
  if (t.dataset.champ === 'compte-actif') {
    try { await apiConnecte({ action: 'saveCompteMM', data: { id: t.dataset.id, nom: t.dataset.nom, actif: t.checked } }); toast(t.checked ? 'Compte visible au caissier ✔' : 'Compte retiré de la liste ✔'); await synchroniser(); }
    catch (e) { t.checked = !t.checked; toast(messageReseau(e), true); }
  }
  if (t.dataset.champ === 'cat-coche') { ligneCatalogue(t.dataset.id).coche = t.checked; majBoutonCatalogue(); }
  if (t.dataset.champ === 'mode-gaz' && S.panier[Number(t.dataset.i)]) { S.panier[Number(t.dataset.i)].mode = t.value; majPanier(); }
  if (t.dataset.champ === 'vide-gaz' && S.panier[Number(t.dataset.i)]) { Object.assign(S.panier[Number(t.dataset.i)], { article_vide_id: t.value, supplement: 0 }); majPanier(); }
  if (t.dataset.champ === 'supplement-gaz') setTimeout(() => { const p = $('#panier'); if (p && !p.contains(document.activeElement)) majPanier(); }, 0);
  if (t.dataset.champ === 'nature-frais' && S.rec.frais[Number(t.dataset.i)]) S.rec.frais[Number(t.dataset.i)].nature = t.value;
  if (t.dataset.champ === 'trf-conv' && S.trf.lignes[Number(t.dataset.i)]) { S.trf.lignes[Number(t.dataset.i)].convertir = t.checked; majTransfert(); }
  if (t.dataset.champ === 'qte-panier') setTimeout(() => { const p = $('#panier'); if (p && !p.contains(document.activeElement)) majPanier(); }, 0);
});

document.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const f = ev.target;
  const fd = new FormData(f);
  switch (f.id) {
    case 'form-connexion': seConnecter(f); break;
    case 'form-article': creerArticle(f); break;
    case 'form-prix': enregistrerPrix(f); break;
    case 'form-mdp': changerMotDePasse(f); break;
    case 'form-point': await enregistrerPoint(f); break;
    case 'form-caisse': await enregistrerPointCaisse(f); break;
    case 'form-fiche': await enregistrerFiche(f); break;
    case 'form-param-caisse': {
      const fond = nombre(fd.get('fond_caisse'));
      if (!(fond >= 0)) { toast('Montant invalide', true); return; }
      try { await apiConnecte({ action: 'saveParametresCaisse', data: { fond_caisse: fond, remise: fd.get('remise'), paiement_mobile: fd.getAll('paiement_mobile') } }); toast('Réglages de caisse enregistrés ✔'); await synchroniser(); }
      catch (e) { toast(messageReseau(e), true); }
      break;
    }
    case 'form-credit': {
      const paye = nombre(fd.get('montant_paye')), recu = nombre(fd.get('credit_recu'));
      if (!(paye > 0) || !(recu > 0)) { toast('Montant payé et crédit reçu obligatoires', true); return; }
      await mettreEnFile('ACHAT_CREDIT', { id: nouvelId('AC'), filiale_id: filialeActive(), compte_id: fd.get('compte_id'), montant_paye: paye, credit_recu: recu, note: fd.get('note').trim() });
      toast(role() === 'admin' ? 'Achat enregistré et validé ✔' : 'Achat enregistré ✔ en attente de validation');
      rafraichirVue(true);
      break;
    }
    case 'form-fond': {
      const montant = nombre(fd.get('montant'));
      if (!(montant > 0)) { toast('Montant invalide', true); return; }
      try { const r = await apiConnecte({ action: 'mouvementFond', data: { filiale_id: filialeActive(), type: fd.get('type'), montant, libelle: fd.get('libelle').trim() } }); toast('Fond de roulement : ' + argent(r.fond) + ' ✔'); await synchroniser(); }
      catch (e) { toast(messageReseau(e), true); }
      break;
    }
    case 'form-commission': {
      const montant = nombre(fd.get('montant'));
      if (!(montant > 0)) { toast('Montant invalide', true); return; }
      try { await apiConnecte({ action: 'saveCommission', data: { filiale_id: filialeActive(), compte_id: fd.get('compte_id'), montant, date: fd.get('date'), libelle: fd.get('libelle').trim() } }); toast('Commission enregistrée ✔'); await synchroniser(); }
      catch (e) { toast(messageReseau(e), true); }
      break;
    }
    case 'form-compte':
      try { await apiConnecte({ action: 'saveCompteMM', data: { filiale_id: filialeActive(), nom: fd.get('nom').trim() } }); toast('Compte ajouté ✔'); await synchroniser(); }
      catch (e) { toast(messageReseau(e), true); }
      break;
    case 'form-tiers': {
      const nom = fd.get('nom').trim();
      const existant = tiersDeLaFiliale().find((x) => normaliser(x.nom) === normaliser(nom));
      try { await apiConnecte({ action: 'saveTiers', data: { id: existant ? existant.id : '', filiale_id: filialeActive(), nom, telephone: fd.get('telephone').trim(), frais_mode: fd.get('frais_mode'), frais_valeur: nombre(fd.get('frais_valeur')) } }); toast(existant ? 'Tiers modifié ✔' : 'Tiers créé ✔'); await synchroniser(); }
      catch (e) { toast(messageReseau(e), true); }
      break;
    }
    case 'form-tiers-mvt': {
      const montant = nombre(fd.get('montant'));
      if (!(montant > 0) || !fd.get('libelle').trim()) { toast('Libellé et montant obligatoires', true); return; }
      const attente = fd.get('attente') === 'on';
      await mettreEnFile('TIERS_MVT', { id: nouvelId('TM'), tiers_id: S.tiersChoisi, type: fd.get('type'), date: fd.get('date'), libelle: fd.get('libelle').trim(), categorie: fd.get('categorie').trim(), montant, attente });
      toast((fd.get('type') === 'DEPOT' ? 'Dépôt' : 'Dépense') + (attente ? ' mis(e) en attente ✔ (pas compté dans le solde)' : ' enregistré(e) ✔'));
      rafraichirVue(true);
      break;
    }
    case 'form-tiers-confirmer': case 'form-tiers-annuler': {
      const m = S.tiersMouvements.find((x) => x.id === f.dataset.id);
      if (!m) return;
      const annuler = f.id === 'form-tiers-annuler';
      const montant = annuler ? m.montant : nombre(fd.get('montant'));
      if (!annuler && !(montant > 0)) { toast('Montant invalide', true); return; }
      await mettreEnFile('TIERS_CONFIRMER', annuler ? { mvt_id: m.id, action: 'ANNULER', motif: fd.get('motif').trim() }
        : { mvt_id: m.id, action: 'CONFIRMER', date: fd.get('date'), montant, motif: fd.get('motif').trim() });
      S.tiersAction = null;
      toast(annuler ? 'Opération annulée' : 'Opération confirmée ✔ ' + argent(montant) + ' · comptée dans le solde');
      rafraichirVue(true);
      break;
    }
    case 'form-ordre': {
      const montant = nombre(fd.get('montant'));
      const debut = fd.get('debut'), fin = fd.get('fin') || '';
      if (!(montant > 0) || !fd.get('libelle').trim()) { toast('Libellé et montant obligatoires', true); return; }
      if (fin && fin < debut) { toast('Le dernier mois doit être après le premier', true); return; }
      await mettreEnFile('ORDRE_TIERS', { action: 'CREER', id: nouvelId('OR'), tiers_id: S.tiersChoisi, type: fd.get('type'), libelle: fd.get('libelle').trim(), categorie: fd.get('categorie').trim(), montant, debut, fin });
      S.ordreForm = false;
      toast('Ordre permanent créé ✔ échéance chaque fin de mois');
      rafraichirVue(true);
      break;
    }
    case 'form-ordre-modifier': {
      const montant = nombre(fd.get('montant'));
      if (!(montant > 0)) { toast('Montant invalide', true); return; }
      await mettreEnFile('ORDRE_TIERS', { action: 'MODIFIER', ordre_id: f.dataset.id, montant, fin: fd.get('fin') || '' });
      S.ordreEdit = '';
      toast('Ordre modifié ✔ (pour les mois suivants)');
      rafraichirVue(true);
      break;
    }
    case 'form-param-tiers': {
      const j = nombre(fd.get('alerte_jours'));
      try { await apiConnecte({ action: 'saveParametresTiers', data: { alerte_jours: j, prevision_mois: nombre(fd.get('prevision_mois')) } }); toast('Réglage enregistré ✔'); await synchroniser(); }
      catch (e) { toast(messageReseau(e), true); }
      break;
    }
    case 'form-releve':
      S.releve = { tiers: S.tiersChoisi, debut: fd.get('debut'), fin: fd.get('fin') };
      rafraichirVue(true);
      setTimeout(() => { const z = $('#releve'); if (z) z.scrollIntoView({ behavior: 'smooth' }); }, 50);
      break;
    case 'form-periode':
      if (!fd.get('debut') || !fd.get('fin') || fd.get('fin') < fd.get('debut')) { toast('Vérifiez les dates', true); return; }
      S.tb.debut = fd.get('debut'); S.tb.fin = fd.get('fin'); chargerTableau(); break;
    case 'form-utilisateur': enregistrerUtilisateur(f); break;
    case 'form-filiale':
      try { await apiConnecte({ action: 'saveFiliale', data: { nom: fd.get('nom'), type: fd.get('type') } }); toast('Filiale ajoutée ✔'); await synchroniser(); }
      catch (e) { toast(messageReseau(e), true); }
      break;
    case 'form-depense': {
      const montant = nombre(fd.get('montant'));
      if (!(montant > 0)) { toast('Montant invalide', true); return; }
      await mettreEnFile('DEPENSE', { id: nouvelId('D'), filiale_id: filialeActive(), categorie: fd.get('categorie'), montant, libelle: fd.get('libelle').trim(), beneficiaire: fd.get('beneficiaire').trim(), caisse: fd.get('caisse') === 'on' });
      toast('Dépense enregistrée ✔ ' + argent(montant));
      rafraichirVue(true);
      break;
    }
    case 'form-frais': {
      const montant = nombre(fd.get('montant'));
      if (!fd.get('reception_id') || !(montant > 0)) { toast('Choisissez la réception et le montant', true); return; }
      await mettreEnFile('FRAIS', { id: nouvelId('FA'), reception_id: fd.get('reception_id'), nature: fd.get('nature'), montant, libelle: fd.get('libelle').trim() });
      toast('Frais enregistré ✔');
      rafraichirVue(true);
      break;
    }
    case 'form-inventaire': {
      const articleId = fd.get('article_id');
      if (!articleId) { toast('Choisissez l\'article', true); return; }
      const pleines = fd.get('quantite_comptee');
      const vides = fd.get('vides_comptees');
      if ((pleines === '' || pleines === null) && (vides === '' || vides === null)) { toast('Indiquez la quantité comptée', true); return; }
      if (pleines !== '' && pleines !== null) await mettreEnFile('AJUSTEMENT', { filiale_id: filialeActive(), article_id: articleId, quantite_comptee: nombre(pleines), motif: fd.get('motif').trim() });
      if (vides !== '' && vides !== null && estGaz(article(articleId))) await mettreEnFile('AJUSTEMENT', { filiale_id: filialeActive(), article_id: articleId, cible: 'VIDES', quantite_comptee: nombre(vides), motif: fd.get('motif').trim() });
      toast('Stock corrigé ✔');
      rafraichirVue(true);
      break;
    }
  }
});

window.addEventListener('online', () => synchroniser());
window.addEventListener('offline', () => { S.erreurSynchro = 'Hors ligne'; afficherStatut(); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') synchroniser(); });

// ---------- Démarrage ----------
(async function demarrer() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch((e) => console.warn('Service worker :', e));
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  await chargerEtat();
  afficher();
  if (S.vue === 'tableau' && S.session && !S.session.expiree) chargerTableau();
  synchroniser();
  window.addEventListener('resize', () => { if (S.vue === 'tableau') dessinerGraphe(); });
  setInterval(() => synchroniser(), (CFG.SYNC_SECONDES || 30) * 1000);
})();
