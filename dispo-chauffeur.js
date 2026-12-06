/* Taxi Wal — disponibilité du chauffeur (v90)
   Source de vérité : positions_chauffeurs.dispo_statut ('disponible' | 'occupe' | 'hors_service') — écrit par
   le chauffeur (bouton) ou par la base (course commencée → occupé ; feuille clôturée → hors service).
   Ce fichier (app chauffeur + feuille de route) :
   - lit / suit en direct le statut du chauffeur connecté (temps réel + relecture toutes les 30 s) ;
   - affiche la question « Tu es disponible ? ✅ Oui / ⏸️ Pas encore » quand la base la pose
     (dépose d'un client, voiture arrêtée à une gare alors que le chauffeur est « occupé ») ;
   - TWDispo.definir(statut) : change le statut (réessaie tout seul si le réseau est faible).
   Événement « tw-dispo » (document) à chaque changement : detail = { statut, depuis, question, motif, lieu }. */
(function () {
  if (window.TWDispo) return;
  var etat = { statut: null, depuis: null, question: null, motif: null, lieu: null, prive: false };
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
    annoncer(); verifierQuestion();
  }
  async function lire() {
    var s = sb(); if (!s) return null;
    var u = await utilisateur(); if (!u) return null;
    uid = u.id; brancherDirect();
    try {
      var r = await s.from("positions_chauffeurs").select("dispo_statut, disponible, dispo_depuis, dispo_question_at, dispo_question_motif, dispo_lieu, mode_prive").eq("chauffeur_id", u.id).maybeSingle();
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
  function definir(statut, source) {
    voulu = { statut: statut, t: Date.now() };
    etat.statut = statut; etat.depuis = new Date().toISOString();
    if (statut === "disponible") { etat.question = null; etat.motif = null; }
    try { localStorage.setItem("taxiwal_dispo_choix", JSON.stringify({ dispo: statut === "disponible", jour: new Date().toDateString() })); } catch (e) {}
    annoncer(); cacher();
    var maj = { dispo_statut: statut, disponible: statut === "disponible", dispo_source: source || "manuel" };
    if (statut === "disponible") { maj.dispo_question_at = null; maj.dispo_question_motif = null; }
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
    boite.innerHTML = '<div class="twq-c"><div class="twq-t"><img src="logo-taxiwal-96.webp" alt="Taxi Wal"><b>TAXI WAL</b></div>'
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
  function marquer(q) { if (!q) return; repondu[q] = 1; try { sessionStorage.setItem("tw_dispo_repondu", JSON.stringify(repondu)); } catch (e) {} }
  function cacher() { if (boite) { try { boite.remove(); } catch (e) {} boite = null; } }
  function verifierQuestion() {
    var poser = etat.question && etat.statut !== "disponible" && !etat.prive && !repondu[etat.question];
    if (poser && document.visibilityState !== "hidden") montrer();
    else if (!poser) cacher();
  }

  window.TWDispo = { lire: lire, definir: definir, etat: function () { return Object.assign({}, etat); }, _appliquer: appliquer };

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
