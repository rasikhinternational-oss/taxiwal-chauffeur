/* Taxi Wal — disponibilité du chauffeur (v90)
   Source de vérité : positions_chauffeurs.dispo_statut ('disponible' | 'occupe' | 'hors_service') — écrit par
   le chauffeur (bouton) ou par la base (course commencée → occupé ; feuille clôturée → hors service).
   Ce fichier (app chauffeur + feuille de route) :
   - lit / suit en direct le statut du chauffeur connecté (temps réel + relecture toutes les 30 s) ;
   - affiche la question « Tu es disponible ? ✅ Oui / ⏸️ Pas encore » quand la base la pose
     (dépose d'un client, voiture arrêtée à une gare alors que le chauffeur est « occupé ») ;
   - TWDispo.definir(statut) : change le statut (réessaie tout seul si le réseau est faible).
   v94 : à la dépose / clôture d'une course → « Et maintenant ? » : 🟢 disponible · ☕ pause · 🚕 autre course
   (Uber / Bolt / Autre + ville) — 1 touche (2 pour une autre course). Écrit dispo_detail / dispo_plateforme /
   dispo_destination avec dispo_source 'fin_course' (la base prévient toujours la centrale, sauf trajet privé).
   TWDispo.finCourse() : ouvre ce choix. Ignoré → se ferme tout seul ; la course est déjà clôturée de toute façon.
   Événement « tw-dispo » (document) à chaque changement : detail = { statut, depuis, question, motif, lieu }. */
(function () {
  if (window.TWDispo) return;
  var etat = { statut: null, depuis: null, question: null, motif: null, lieu: null, prive: false, detail: null, plateforme: null, destination: null };
  var uid = null, canal = null, repondu = {}, essai = null, voulu = null, boite = null;
  try { repondu = JSON.parse(sessionStorage.getItem("tw_dispo_repondu") || "{}") || {}; } catch (e) {}

  function sb() { try { if (typeof supabase !== "undefined" && supabase && typeof supabase.from === "function") return supabase; } catch (e) {} return null; }
  async function utilisateur() {
    var s = sb(); if (!s) return null;
    try { var r = await s.auth.getSession(); var u = r && r.data && r.data.session && r.data.session.user; if (u) return u; } catch (e) {}
    return null;
  }
  function annoncer() { try { document.dispatchEvent(new CustomEvent("tw-dispo", { detail: Object.assign({}, etat) })); } catch (e) {} }
  function appliquer(r) {
    if (!r) return;
    if (voulu && r.dispo_statut !== voulu.statut && Date.now() - voulu.t < 15000) return; // écriture en cours : on garde le choix du chauffeur
    etat.statut = r.dispo_statut || (r.disponible ? "disponible" : "hors_service");
    etat.depuis = r.dispo_depuis || null; etat.question = r.dispo_question_at || null;
    etat.motif = r.dispo_question_motif || null; etat.lieu = r.dispo_lieu || null; etat.prive = !!r.mode_prive;
    etat.detail = r.dispo_detail || null; etat.plateforme = r.dispo_plateforme || null; etat.destination = r.dispo_destination || null;
    annoncer(); verifierQuestion();
  }
  async function lire() {
    var s = sb(); if (!s) return null;
    var u = await utilisateur(); if (!u) return null;
    uid = u.id; brancherDirect();
    try {
      var r = await s.from("positions_chauffeurs").select("dispo_statut, disponible, dispo_depuis, dispo_question_at, dispo_question_motif, dispo_lieu, mode_prive, dispo_detail, dispo_plateforme, dispo_destination").eq("chauffeur_id", u.id).maybeSingle();
      if (r && r.data) appliquer(r.data);
    } catch (e) {}
    return etat;
  }
  function brancherDirect() {
    var s = sb(); if (canal || !s || !uid || typeof s.channel !== "function") return;
    try {
      canal = s.channel("dispo-" + uid)
        .on("postgres_changes", { event: "UPDATE", schema: "public", table: "positions_chauffeurs", filter: "chauffeur_id=eq." + uid },
          function (p) { if (p && p.new) appliquer(p.new); })
        .subscribe();
    } catch (e) { canal = null; }
  }
  async function ecrire(maj, n) {
    n = n || 0;
    if (essai) { clearTimeout(essai); essai = null; }
    try {
      var s = sb(); var u = await utilisateur(); if (!s || !u) throw new Error("pas connecté");
      var r = await s.from("positions_chauffeurs").update(maj).eq("chauffeur_id", u.id);
      if (r && r.error) throw r.error;
      return true;
    } catch (e) {
      if (n < 20) essai = setTimeout(function () { ecrire(maj, n + 1); }, Math.min(60000, 5000 * Math.pow(2, Math.min(n, 4))));
      return false;
    }
  }
  function definir(statut, source, extra) {
    // v108j : pendant une pause (feuille de route), jamais « disponible »
    if (statut === "disponible" && typeof window.TWEnPause === "function" && window.TWEnPause()) { statut = "occupe"; extra = Object.assign({}, extra || {}, { detail: "pause" }); }
    voulu = { statut: statut, t: Date.now() };
    etat.statut = statut; etat.depuis = new Date().toISOString();
    extra = extra || {};
    etat.detail = extra.detail || null; etat.plateforme = extra.plateforme || null; etat.destination = extra.destination || null;
    if (statut === "disponible") { etat.question = null; etat.motif = null; }
    try { localStorage.setItem("taxiwal_dispo_choix", JSON.stringify({ dispo: statut === "disponible", jour: new Date().toDateString() })); } catch (e) {}
    annoncer(); cacher();
    var maj = { dispo_statut: statut, disponible: statut === "disponible", dispo_source: source || "manuel",
      dispo_detail: etat.detail, dispo_plateforme: etat.plateforme, dispo_destination: etat.destination };
    if (statut === "disponible" || source === "fin_course") { maj.dispo_question_at = null; maj.dispo_question_motif = null; etat.question = null; etat.motif = null; }
    var v = voulu;
    return ecrire(maj).then(function (ok) { if (ok && voulu === v) voulu = null; return ok; });
  }

  // ---------- Question « Tu es disponible ? » ----------
  function css() {
    if (document.getElementById("tw-dispo-css")) return;
    var st = document.createElement("style"); st.id = "tw-dispo-css";
    st.textContent = ""
      + "#tw-dispo-q{position:fixed;inset:0;z-index:2147483000;background:rgba(10,20,15,.55);display:flex;align-items:flex-end;justify-content:center;padding:0 10px calc(env(safe-area-inset-bottom,0px) + 10px);box-sizing:border-box;font-family:inherit}"
      + "#tw-dispo-q .twq-c{width:min(460px,100%);background:#fff;border-radius:22px;padding:18px 16px 14px;box-shadow:0 -6px 30px rgba(0,0,0,.25);text-align:center;color:#111;animation:twqIn .22s ease-out}"
      + "@keyframes twqIn{from{transform:translateY(30px);opacity:0}to{transform:none;opacity:1}}"
      + "#tw-dispo-q .twq-t{display:flex;align-items:center;justify-content:center;gap:10px;margin-bottom:6px}"
      + "#tw-dispo-q .twq-t img{width:40px;height:40px;border-radius:10px}"
      + "#tw-dispo-q .twq-t b{font-size:1.05rem;letter-spacing:.04em;color:#178a46}"
      + "#tw-dispo-q .twq-m{font-size:.95rem;font-weight:700;color:#3a4250;margin:4px 0 2px}"
      + "#tw-dispo-q h2{font-size:1.5rem;margin:6px 0 14px;font-weight:900;color:#111}"
      + "#tw-dispo-q .twq-b{display:flex;gap:10px}"
      + "#tw-dispo-q button{flex:1;margin:0!important;min-height:64px;border:none!important;border-radius:16px!important;font-size:1.12rem!important;font-weight:900!important;cursor:pointer;width:auto!important}"
      + "#tw-dispo-q .twq-oui{background:#178a46!important;color:#fff!important;box-shadow:0 6px 16px rgba(23,138,70,.35)}"
      + "#tw-dispo-q .twq-non{background:#eef0f3!important;color:#3a4250!important}";
    document.head.appendChild(st);
  }
  function texteMotif() {
    var m = etat.motif || "";
    if (m === "depose") return "🏁 Client déposé";
    if (m.indexOf("gare:") === 0) return "🚉 Tu es à la " + m.slice(5);
    return "🚕 Taxi Wal";
  }
  function montrer() {
    if (boite || !document.body) return;
    css();
    var q = etat.question;
    boite = document.createElement("div"); boite.id = "tw-dispo-q"; boite.setAttribute("role", "dialog"); boite.setAttribute("aria-modal", "true");
    boite.innerHTML = '<div class="twq-c"><div class="twq-t"><img src="icon-192.png" alt="Taxi Wal"><b>TAXI WAL</b></div>'
      + '<div class="twq-m"></div><h2>Tu es disponible ?</h2>'
      + '<div class="twq-b"><button type="button" class="twq-oui">✅ Oui</button><button type="button" class="twq-non">⏸️ Pas encore</button></div></div>';
    boite.querySelector(".twq-m").textContent = texteMotif();
    boite.querySelector(".twq-oui").addEventListener("click", function () { marquer(q); definir("disponible", "reponse"); });
    boite.querySelector(".twq-non").addEventListener("click", function () {
      marquer(q); cacher();
      etat.question = null; etat.motif = null; annoncer();
      ecrire({ dispo_question_at: null, dispo_question_motif: null });
    });
    document.body.appendChild(boite);
    try { if (navigator.vibrate) navigator.vibrate([150, 80, 150]); } catch (e) {}
  }
  function marquer(q) { finFermeA = Date.now(); if (!q && etat.question) q = etat.question; if (!q) return; repondu[q] = 1; try { sessionStorage.setItem("tw_dispo_repondu", JSON.stringify(repondu)); } catch (e) {} }
  function cacher() { if (boite) { try { boite.remove(); } catch (e) {} boite = null; } }
  // v97 : pendant que le chauffeur remplit encore la course (pas clôturée) ou répond à une autre question,
  // on ne pose PAS « Et maintenant ? » : il arrivera une seule fois, juste après la clôture.
  function plusTard(dialoguesSeulement) {
    try { if (!dialoguesSeulement && typeof window.TWFinCoursePlusTard === "function" && window.TWFinCoursePlusTard()) return true; } catch (e) {}
    return !!document.querySelector(".modale-confirmer-dans-page, .tw-aide-dlg");
  }
  function verifierQuestion() {
    if (etat.motif === "depose" && etat.question && !etat.prive && !repondu[etat.question]) { if (plusTard()) return; if (finFermeA && (Date.parse(etat.question) || 0) < finFermeA + 120000) { marquer(etat.question); return; } if (document.visibilityState !== "hidden") finCourse({ question: etat.question }); return; }
    if (fin) return;
    var poser = etat.question && etat.statut !== "disponible" && !etat.prive && !repondu[etat.question];
    if (poser && document.visibilityState !== "hidden") montrer();
    else if (!poser) cacher();
  }

  // ---------- v94 : « Et maintenant ? » après une dépose ----------
  var VILLES = ["Mons", "Saint-Ghislain", "Boussu", "Quaregnon", "Frameries", "Jemappes", "Dour", "Hornu", "Colfontaine", "La Louvière"];
  var PLUS = ["Baudour", "Casteau", "Ciply", "Cuesmes", "Erbisoeul", "Flénu", "Ghlin", "Havré", "Hautrage", "Hyon", "Jurbise", "Maisières",
    "Mesvin", "Nimy", "Obourg", "Pâturages", "Saint-Symphorien", "Spiennes", "Tertre", "Wasmes", "Elouges", "Hensies", "Quiévrain",
    "Thulin", "Hainin", "Bernissart", "Saint-Ghislain gare", "Mons gare", "Aéroport de Charleroi", "Aéroport de Zaventem"]
    .sort(function (a, b) { return a.localeCompare(b, "fr", { sensitivity: "base" }); });
  var PLATS = { uber: "Uber", bolt: "Bolt", autre: "Autre" };
  var fin = null, finMinuteur = null, finFermeA = 0;
  function sansAccent(t) { return String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase(); }
  function esc(t) { return String(t == null ? "" : t).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function plateformeMemo() { try { var v = localStorage.getItem("tw_dispo_plateforme"); return PLATS[v] ? v : "autre"; } catch (e) { return "autre"; } }
  function cssFin() {
    if (document.getElementById("tw-fin-css")) return;
    var st = document.createElement("style"); st.id = "tw-fin-css";
    st.textContent = ""
      + "#tw-fin{position:fixed;inset:0;z-index:2147483001;background:rgba(10,20,15,.6);display:flex;align-items:flex-end;justify-content:center;padding:calc(env(safe-area-inset-top,0px) + 10px) 10px calc(env(safe-area-inset-bottom,0px) + 10px);box-sizing:border-box;font-family:inherit}"
      + "#tw-fin *{box-sizing:border-box}#tw-fin [hidden]{display:none!important}"
      + "#tw-fin .twf-c{width:min(480px,100%);max-height:100%;overflow-y:auto;-webkit-overflow-scrolling:touch;background:#fff;border-radius:24px;padding:14px 14px 14px;box-shadow:0 -6px 30px rgba(0,0,0,.3);color:#111;animation:twqIn .22s ease-out}"
      + "#tw-fin .twf-h{display:flex;align-items:center;gap:10px;margin-bottom:4px}"
      + "#tw-fin .twf-h img{width:38px;height:38px;border-radius:10px;flex:none}"
      + "#tw-fin .twf-h b{flex:1;font-size:1.02rem;letter-spacing:.05em;color:#178a46;font-weight:900}"
      + "#tw-fin .twf-x{flex:none;width:40px!important;height:40px;min-height:0!important;border-radius:50%!important;border:none!important;background:#eef0f3!important;color:#3a4250!important;font-size:1.1rem!important;font-weight:900;margin:0!important;padding:0!important;cursor:pointer}"
      + "#tw-fin .twf-m{font-size:.92rem;font-weight:700;color:#3a4250;margin:2px 0 0}"
      + "#tw-fin h2{font-size:1.45rem;margin:4px 0 12px;font-weight:900;color:#111;line-height:1.15}"
      + "#tw-fin button{font-family:inherit;cursor:pointer;-webkit-tap-highlight-color:transparent}"
      + "#tw-fin .twf-gros{display:flex;align-items:center;gap:14px;width:100%!important;min-height:76px;margin:0 0 10px!important;padding:12px 16px!important;border:none!important;border-radius:18px!important;font-size:1.2rem!important;font-weight:900!important;text-align:left;color:#fff!important}"
      + "#tw-fin .twf-gros span{font-size:1.9rem;line-height:1}"
      + "#tw-fin .twf-gros small{display:block;font-size:.8rem;font-weight:600;opacity:.9;margin-top:2px}"
      + "#tw-fin .twf-dispo{background:#178a46!important;box-shadow:0 6px 16px rgba(23,138,70,.35)}"
      + "#tw-fin .twf-pause{background:#8a5a2b!important}"
      + "#tw-fin .twf-autre{background:#1d2b3a!important}"
      + "#tw-fin .twf-gros:active,#tw-fin .twf-v:active{transform:scale(.98)}"
      + "#tw-fin .twf-retour{border:none!important;background:none!important;color:#178a46!important;font-weight:800!important;font-size:1rem!important;padding:6px 0!important;margin:0!important;width:auto!important;min-height:0!important}"
      + "#tw-fin .twf-seg{display:flex;background:#eef0f3;border-radius:16px;padding:4px;gap:4px;margin:0 0 12px}"
      + "#tw-fin .twf-seg button{flex:1;min-height:52px;margin:0!important;border:none!important;border-radius:12px!important;background:transparent!important;color:#3a4250!important;font-size:1.05rem!important;font-weight:900!important;width:auto!important;padding:0 4px!important}"
      + "#tw-fin .twf-seg button.on{background:#fff!important;color:#111!important;box-shadow:0 2px 8px rgba(0,0,0,.15)}"
      + "#tw-fin .twf-seg button.on.p-uber{background:#000!important;color:#fff!important}"
      + "#tw-fin .twf-seg button.on.p-bolt{background:#34d186!important;color:#06351f!important}"
      + "#tw-fin .twf-st{font-size:.82rem;font-weight:800;color:#5b6472;text-transform:uppercase;letter-spacing:.05em;margin:2px 0 6px}"
      + "#tw-fin .twf-g{display:grid;grid-template-columns:1fr 1fr;gap:8px}"
      + "#tw-fin .twf-v{min-height:58px;margin:0!important;padding:6px 8px!important;border:2px solid #d5e9dc!important;border-radius:14px!important;background:#f3faf5!important;color:#0f5c2e!important;font-size:1.06rem!important;font-weight:900!important;width:100%!important;line-height:1.15}"
      + "#tw-fin .twf-plus{width:100%!important;margin:10px 0 0!important;min-height:48px;border:2px dashed #b7c2cf!important;border-radius:14px!important;background:#fff!important;color:#3a4250!important;font-weight:800!important;font-size:1rem!important}"
      + "#tw-fin .twf-zone{margin-top:8px}"
      + "#tw-fin .twf-zone input{width:100%;min-height:48px;border:2px solid #d5d8dc;border-radius:12px;padding:0 12px;font-size:1rem;margin:0 0 8px}"
      + "#tw-fin .twf-chips{display:flex;flex-wrap:wrap;gap:6px}"
      + "#tw-fin .twf-chip{min-height:42px;margin:0!important;padding:0 12px!important;border:1px solid #cfd6de!important;border-radius:999px!important;background:#f6f7f9!important;color:#1d2b3a!important;font-size:.95rem!important;font-weight:700!important;width:auto!important}"
      + "#tw-fin .twf-bas{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:10px}"
      + "#tw-fin .twf-bas button{min-height:52px;margin:0!important;border:none!important;border-radius:14px!important;background:#eef0f3!important;color:#1d2b3a!important;font-size:.98rem!important;font-weight:800!important;width:100%!important}"
      + "#tw-fin .twf-libre{display:flex;gap:8px;margin-top:8px}"
      + "#tw-fin .twf-libre input{flex:1;min-width:0;min-height:52px;border:2px solid #178a46;border-radius:12px;padding:0 12px;font-size:1.05rem}"
      + "#tw-fin .twf-libre button{flex:none;width:auto!important;min-height:52px;margin:0!important;padding:0 18px!important;border:none!important;border-radius:12px!important;background:#178a46!important;color:#fff!important;font-weight:900!important}";
    document.head.appendChild(st);
  }
  function fermerFin() { if (finMinuteur) { clearTimeout(finMinuteur); finMinuteur = null; } if (fin) { try { fin.el.remove(); } catch (e) {} fin = null; } }
  function relancerMinuteur() { if (finMinuteur) clearTimeout(finMinuteur); finMinuteur = setTimeout(function () { if (fin) { marquer(fin.question); fermerFin(); } }, 180000); }
  function entete() {
    return '<div class="twf-h"><img src="icon-192.png" alt="Taxi Wal"><b>TAXI WAL</b><button type="button" class="twf-x" aria-label="Fermer">✕</button></div>';
  }
  function ecran1() {
    fin.ecran = 1;
    fin.el.querySelector(".twf-c").innerHTML = entete()
      + '<div class="twf-m">🏁 Course terminée</div><h2>Et maintenant ?</h2>'
      + '<button type="button" class="twf-gros twf-dispo" data-a="dispo"><span>🟢</span><div>Je suis disponible<small>Prêt pour une nouvelle course</small></div></button>'
      + '<button type="button" class="twf-gros twf-pause" data-a="pause"><span>☕</span><div>Je pars en pause<small>La pause commence sur ta feuille de route</small></div></button>'
      + '<button type="button" class="twf-gros twf-autre" data-a="autre"><span>🚕</span><div>J\'ai une autre course<small>Uber, Bolt ou autre client</small></div></button>';
  }
  function ecran2() {
    fin.ecran = 2;
    var pl = fin.plateforme;
    var seg = Object.keys(PLATS).map(function (k) {
      var ic = k === "uber" ? "🚕 " : k === "bolt" ? "🟢 " : "📞 ";
      return '<button type="button" class="p-' + k + (k === pl ? " on" : "") + '" data-p="' + k + '" aria-pressed="' + (k === pl) + '">' + ic + PLATS[k] + '</button>';
    }).join("");
    fin.el.querySelector(".twf-c").innerHTML = entete()
      + '<button type="button" class="twf-retour" data-a="retour">← Retour</button>'
      + '<h2>🚕 Autre course — vers où ?</h2>'
      + '<div class="twf-seg" role="group" aria-label="Plateforme">' + seg + '</div>'
      + '<div class="twf-st">Touche la ville</div>'
      + '<div class="twf-g">' + VILLES.map(function (v) { return '<button type="button" class="twf-v" data-v="' + esc(v) + '">' + esc(v) + '</button>'; }).join("") + '</div>'
      + '<button type="button" class="twf-plus" data-a="plus" aria-expanded="false">➕ Plus de villes</button>'
      + '<div class="twf-zone" hidden><input type="search" placeholder="🔎 Chercher une ville…" aria-label="Chercher une ville" autocomplete="off">'
      + '<div class="twf-chips">' + PLUS.map(function (v) { return '<button type="button" class="twf-chip" data-v="' + esc(v) + '">' + esc(v) + '</button>'; }).join("") + '</div></div>'
      + '<div class="twf-bas"><button type="button" data-a="libre">✏️ Autre ville…</button><button type="button" data-a="sais-pas">❓ Je ne sais pas encore</button></div>'
      + '<div class="twf-libre" hidden><input type="text" maxlength="60" placeholder="Nom de la ville" aria-label="Autre ville"><button type="button" data-a="libre-ok">OK</button></div>';
  }
  function choisirCourse(ville) {
    var pl = fin.plateforme; try { localStorage.setItem("tw_dispo_plateforme", pl); } catch (e) {}
    ville = String(ville || "").trim().slice(0, 60) || null;
    var det = "Course " + (pl === "autre" ? "autre" : PLATS[pl]) + (ville ? " → " + ville : "");
    var q = fin.question; marquer(q); fermerFin();
    definir("occupe", "fin_course", { detail: det, plateforme: pl, destination: ville });
  }
  function clic(ev) {
    var b = ev.target.closest("button"); if (!b || !fin) return;
    relancerMinuteur();
    if (b.classList.contains("twf-x")) { marquer(fin.question); fermerFin(); return; }
    var a = b.getAttribute("data-a"), q = fin.question;
    if (a === "dispo") { marquer(q); fermerFin(); definir("disponible", "fin_course", {}); return; }
    if (a === "pause") {
      marquer(q); fermerFin();
      try { if (typeof window.twDemarrerPause === "function") window.twDemarrerPause(); } catch (e) {}
      definir("occupe", "fin_course", { detail: "☕ Pause" }); return;
    }
    if (a === "autre") { ecran2(); return; }
    if (a === "retour") { ecran1(); return; }
    if (b.hasAttribute("data-p")) {
      fin.plateforme = b.getAttribute("data-p");
      fin.el.querySelectorAll(".twf-seg button").forEach(function (x) { var on = x === b; x.classList.toggle("on", on); x.setAttribute("aria-pressed", on); });
      return;
    }
    if (b.hasAttribute("data-v")) { choisirCourse(b.getAttribute("data-v")); return; }
    if (a === "plus") {
      var z = fin.el.querySelector(".twf-zone"); z.hidden = !z.hidden; b.setAttribute("aria-expanded", !z.hidden);
      b.textContent = z.hidden ? "➕ Plus de villes" : "➖ Moins de villes";
      if (!z.hidden) { try { z.scrollIntoView({ block: "nearest", behavior: "smooth" }); } catch (e) {} }
      return;
    }
    if (a === "libre") { var l = fin.el.querySelector(".twf-libre"); l.hidden = false; var i = l.querySelector("input"); i.focus(); try { l.scrollIntoView({ block: "nearest" }); } catch (e) {} return; }
    if (a === "libre-ok") { var t = fin.el.querySelector(".twf-libre input").value.trim(); if (t) choisirCourse(t); else fin.el.querySelector(".twf-libre input").focus(); return; }
    if (a === "sais-pas") { choisirCourse(null); return; }
  }
  function finCourse(opts) {
    opts = opts || {};
    if (etat.prive) return false;          // 🔒 trajet privé : on ne demande rien
    if (fin) return true;
    if (!opts._t0) opts = Object.assign({}, opts, { _t0: Date.now() });
    else if (finFermeA >= opts._t0) return false;   // v98 : déjà posée et répondue entre-temps → pas une 2e fois
    // v98 : après ~1 min d'attente, une autre course restée ouverte ne bloque plus la question (sinon elle était perdue) ;
    //       une fenêtre encore ouverte (question d'aide à la saisie…) la fait toujours attendre.
    if (plusTard((opts._essai || 0) >= 40)) { if ((opts._essai || 0) < 400) setTimeout(function () { finCourse(Object.assign({}, opts, { _essai: (opts._essai || 0) + 1 })); }, 1500); return false; }
    if (!document.body) return false;
    cacher(); css(); cssFin();
    var el = document.createElement("div"); el.id = "tw-fin"; el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true"); el.setAttribute("aria-label", "Et maintenant ?");
    el.innerHTML = '<div class="twf-c"></div>';
    fin = { el: el, ecran: 1, plateforme: plateformeMemo(), question: opts.question || etat.question || null };
    el.addEventListener("click", clic);
    el.addEventListener("input", function (ev) {
      if (!ev.target.matches || !ev.target.matches(".twf-zone input")) return;
      var t = sansAccent(ev.target.value.trim());
      el.querySelectorAll(".twf-chip").forEach(function (c) { c.hidden = !!t && sansAccent(c.textContent).indexOf(t) < 0; });
    });
    el.addEventListener("keydown", function (ev) { if (ev.key === "Enter" && ev.target.matches && ev.target.matches(".twf-libre input")) { ev.preventDefault(); var t = ev.target.value.trim(); if (t) choisirCourse(t); } });
    if (opts.ecran === 2) ecran2(); else ecran1();
    document.body.appendChild(el);
    relancerMinuteur();
    try { if (navigator.vibrate) navigator.vibrate([150, 80, 150]); } catch (e) {}
    return true;
  }

  window.TWDispo = { lire: lire, definir: definir, finCourse: finCourse, fermerFinCourse: fermerFin, etat: function () { return Object.assign({}, etat); }, _appliquer: appliquer };

  document.addEventListener("visibilitychange", function () { if (document.visibilityState === "visible") lire(); });
  try {
    if (navigator.serviceWorker) navigator.serviceWorker.addEventListener("message", function (ev) {
      var d = ev.data || {}; if (d.type === "question_dispo") lire();
    });
  } catch (e) {}
  setInterval(function () { if (document.visibilityState === "visible") lire(); }, 30000);
  var depart = function () { setTimeout(lire, 1200); };
  if (document.readyState === "complete") depart(); else window.addEventListener("load", depart);
})();
