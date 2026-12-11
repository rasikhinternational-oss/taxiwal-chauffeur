// Taxi Wal — alerte plein écran « nouvelle course à accepter » + bandeau « prochaine course ».
// Inclus dans chauffeur.html et feuille-de-route.html. Fichier autonome : toute erreur reste ici
// (jamais d'exception vers la page). Réutilise le client `supabase` et la file TWHL de la page.
// Course en attente d'acceptation = statut "assignee" et accepte_chauffeur = false (comme chauffeur.html).
// Accepter  = mêmes champs que accepterCourse() : accepte_chauffeur=true, accepte_a=maintenant.
// Démarrer  = demarrerCourse() de chauffeur.html (statut "en_cours") ; depuis la feuille de route → redirection.
(function () {
  "use strict";
  try {
    if (window.__courseAlerteChargee) return;
    window.__courseAlerteChargee = true;
  } catch (e) { return; }

  var SUR_FEUILLE = /feuille-de-route/i.test(location.pathname || "");
  var POLL_MS = 20000;
  var CHAMPS = "id, date_heure, adresse_depart, adresse_arrivee, client_nom, passagers, prix, mode_tarification, notes, statut, accepte_chauffeur, chauffeur_id, depart_lat, depart_lon, arrivee_lat, arrivee_lon, distance_km";
  var uid = null, canal = null, enCours = false;
  var enAttente = [];          // courses à accepter
  var acceptees = [];          // courses acceptées pas encore démarrées
  var masqueJusqua = 0;        // « Masquer 2 min »
  var vues = {};               // ids déjà annoncés (son / vibration une seule fois)
  var overlay = null, overlayCourseId = null, overlayMode = null;

  function log(m, e) { try { console.warn("[course-alerte] " + m, e || ""); } catch (_) {} }
  function client() {
    try { if (typeof supabase !== "undefined" && supabase && typeof supabase.from === "function") return supabase; } catch (e) {}
    return null;
  }
  function horsLigne() {
    try { if (navigator.onLine === false) return true; if (window.TWHL && TWHL.horsLigne && TWHL.horsLigne()) return true; } catch (e) {}
    return false;
  }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; });
  }
  function heureHM(d) { return d.toLocaleTimeString("fr-BE", { hour: "2-digit", minute: "2-digit" }); }
  function jourHM(d) {
    var auj = new Date(), dem = new Date(); dem.setDate(auj.getDate() + 1);
    var j = d.toDateString() === auj.toDateString() ? "aujourd'hui"
      : d.toDateString() === dem.toDateString() ? "demain"
      : d.toLocaleDateString("fr-BE", { weekday: "long", day: "2-digit", month: "2-digit" });
    return j + " " + heureHM(d);
  }
  function minutesAvant(c) {
    var t = new Date(c.date_heure).getTime();
    return isFinite(t) ? Math.round((t - Date.now()) / 60000) : null;
  }
  function quand(c) {
    var m = minutesAvant(c);
    if (m === null) return { gros: "?", mention: "Heure inconnue", bientot: true };
    var d = new Date(c.date_heure);
    if (m <= 5) return { gros: heureHM(d), mention: "MAINTENANT", bientot: true };
    if (m <= 30) return { gros: heureHM(d), mention: "MAINTENANT · dans " + m + " min", bientot: true };
    if (m < 120) return { gros: heureHM(d), mention: "dans " + m + " min · " + jourHM(d), bientot: false };
    return { gros: heureHM(d), mention: "PLUS TARD : " + jourHM(d), bientot: false };
  }

  async function lireUid() {
    var sb = client(); if (!sb) return null;
    try {
      var r = await sb.auth.getSession();
      var s = r && r.data && r.data.session;
      if (s && s.user && s.user.id) return s.user.id;
    } catch (e) {}
    try { var u = window.TWHL && TWHL.utilisateurLocal && TWHL.utilisateurLocal(); if (u && u.id) return u.id; } catch (e) {}
    return null;
  }

  // ---------- Son / vibration (carillon doux, discret) ----------
  // Un seul AudioContext, débloqué au premier toucher sur la page (restrictions autoplay).
  var audioCtx = null, rappelSon = null, RAPPEL_MS = 30000;
  function contexteAudio() {
    try {
      if (!audioCtx) { var AC = window.AudioContext || window.webkitAudioContext; if (!AC) return null; audioCtx = new AC(); }
      if (audioCtx.state === "suspended" && audioCtx.resume) audioCtx.resume().catch(function () {});
      return audioCtx;
    } catch (e) { return null; }
  }
  function debloquerAudio() {
    try {
      var ctx = contexteAudio(); if (!ctx) return;
      var o = ctx.createOscillator(), g = ctx.createGain();   // son muet : valide le déblocage
      g.gain.value = 0.0001; o.connect(g); g.connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 0.02);
    } catch (e) {}
  }
  ["pointerdown", "touchstart", "keydown"].forEach(function (ev) {
    try { document.addEventListener(ev, debloquerAudio, { capture: true, passive: true }); } catch (e) {}
  });
  function carillon() {
    try {
      var ctx = contexteAudio(); if (!ctx || ctx.state !== "running") return;
      var t0 = ctx.currentTime + 0.02;
      [[659.25, 0], [880, 0.28]].forEach(function (n) {          // mi5 puis la5 : « ding-dong » montant
        var o = ctx.createOscillator(), g = ctx.createGain();
        o.type = "sine"; o.frequency.value = n[0];
        var t = t0 + n[1];
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.25, t + 0.03);      // attaque douce
        g.gain.exponentialRampToValueAtTime(0.0001, t + 1.1);     // extinction lente
        o.connect(g); g.connect(ctx.destination); o.start(t); o.stop(t + 1.15);
      });
    } catch (e) {}
  }
  // Sonnerie type « appel téléphonique » : ~10 s (trilles de 2 tons), s'arrête dès que l'alerte se ferme
  var SONNERIE_MS = 15000, notesSonnerie = [], finSonnerie = null;
  function arreterSonnerie() {
    try { notesSonnerie.forEach(function (o) { try { o.stop(); } catch (e) {} }); } catch (e) {}
    notesSonnerie = [];
    try { if (finSonnerie) clearTimeout(finSonnerie); } catch (e) {} finSonnerie = null;
    try { if (navigator.vibrate) navigator.vibrate(0); } catch (e) {}
  }
  function sonnerieAppel() {
    try {
      var ctx = contexteAudio(); if (!ctx || ctx.state !== "running") { carillon(); return; }
      arreterSonnerie();
      var t0 = ctx.currentTime + 0.05, cycle = 2.0, nb = Math.max(1, Math.floor(SONNERIE_MS / 1000 / cycle) + 1);
      for (var k = 0; k < nb; k++) {
        var debut = t0 + k * cycle;
        // 1,2 s de « dring » : 2 tons qui alternent vite (comme un téléphone), puis 0,8 s de silence
        for (var i = 0; i < 24; i++) {
          var t = debut + i * 0.05;
          var o = ctx.createOscillator(), g = ctx.createGain();
          o.type = "sine"; o.frequency.value = (i % 2) ? 784 : 659;
          g.gain.setValueAtTime(0.0001, t);
          g.gain.exponentialRampToValueAtTime(0.16, t + 0.015);
          g.gain.setValueAtTime(0.16, t + 0.038);
          g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
          o.connect(g); g.connect(ctx.destination); o.start(t); o.stop(t + 0.055);
          notesSonnerie.push(o);
        }
      }
      try { if (navigator.vibrate) { var v = []; for (var j = 0; j < nb; j++) v.push(1200, 800); navigator.vibrate(v); } } catch (e) {}
      finSonnerie = setTimeout(function () { notesSonnerie = []; finSonnerie = null; }, SONNERIE_MS + 500);
    } catch (e) { try { carillon(); } catch (_) {} }
  }
  function vibrer() { try { if (navigator.vibrate) navigator.vibrate([200, 120, 200]); } catch (e) {} }
  function alerter() {
    sonnerieAppel();
    arreterRappel();
    try {
      rappelSon = setInterval(function () {
        if (overlay && overlayMode === "accepter" && document.visibilityState === "visible") { sonnerieAppel(); }
        else arreterRappel();
      }, RAPPEL_MS);
    } catch (e) {}
  }
  function arreterRappel() { try { if (rappelSon) clearInterval(rappelSon); } catch (e) {} rappelSon = null; }

  // ---------- Overlay plein écran ----------
  function fermerOverlay() {
    try { if (overlay) overlay.remove(); } catch (e) {}
    arreterRappel();
    arreterSonnerie();
    overlay = null; overlayCourseId = null; overlayMode = null;
  }
  function bouton(txt, fond, taille) {
    var b = document.createElement("button");
    b.type = "button"; b.textContent = txt;
    b.style.cssText = "display:block; width:100%; padding:22px 14px; border:none; border-radius:18px; background:" + fond +
      "; color:#fff; font-size:" + (taille || "1.6rem") + "; font-weight:900; box-shadow:0 4px 16px rgba(0,0,0,.35); cursor:pointer; margin-top:14px;";
    return b;
  }
  function lien(txt) {
    var a = document.createElement("button");
    a.type = "button"; a.textContent = txt;
    a.style.cssText = "display:block; margin:18px auto 0; background:none; border:none; color:#bbb; font-size:.95rem; text-decoration:underline; cursor:pointer;";
    return a;
  }
  function ouvrirOverlay(c, mode) {
    // mode : "accepter" | "demarrer" | "plus-tard"
    fermerOverlay();
    var q = quand(c);
    var o = document.createElement("div");
    o.id = "course-alerte-overlay";
    o.setAttribute("role", "alertdialog"); o.setAttribute("aria-modal", "true");
    o.style.cssText = "position:fixed; inset:0; z-index:2147483000; background:#0d0d0d; color:#fff; overflow-y:auto; " +
      "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif; text-align:center; " +
      "padding:calc(env(safe-area-inset-top,0px) + 18px) 18px calc(env(safe-area-inset-bottom,0px) + 22px); box-sizing:border-box;";
    var titre = mode === "accepter" ? "🚖 NOUVELLE COURSE" : mode === "demarrer" ? "🚖 COURSE ACCEPTÉE" : "✅ COURSE ACCEPTÉE";
    var prix = c.mode_tarification === "taximetre" ? "Taximètre" : (c.prix != null && c.prix !== "" ? esc(c.prix) + " €" : "");
    var reste = enAttente.length > 1 && mode === "accepter" ? "<div style='margin-top:4px; font-size:.95rem; color:#f5c518;'>" + enAttente.length + " courses à accepter (une par une)</div>" : "";
    var lignes =
      "<div style='font-size:1.3rem; font-weight:900; letter-spacing:.5px; color:#f5c518;'>" + titre + "</div>" + reste +
      "<div style='font-size:4.2rem; font-weight:900; line-height:1.05; margin-top:10px;'>" + esc(q.gros) + "</div>" +
      "<div style='font-size:1.45rem; font-weight:900; margin-top:4px; color:" + (q.bientot ? "#ff5a5a" : "#7fd1ff") + ";'>" + esc(q.mention) + "</div>" +
      "<div style='text-align:left; background:#1d1d1d; border-radius:14px; padding:14px 16px; margin-top:16px; font-size:1.15rem; line-height:1.5;'>" +
        "<div>📍 <b>Départ :</b> " + esc(c.adresse_depart || "?") + "</div>" +
        "<div>🏁 <b>Destination :</b> " + esc(c.adresse_arrivee || "?") + "</div>" +
        (c.client_nom ? "<div>👤 <b>Client :</b> " + esc(c.client_nom) + "</div>" : "") +
        (c.passagers ? "<div>👥 <b>Passagers :</b> " + esc(c.passagers) + "</div>" : "") +
        (prix ? "<div>💶 <b>Prix :</b> " + prix + "</div>" : "") +
        (c.notes ? "<div style='margin-top:6px; color:#f5c518;'>⚠️ <b>Remarque :</b> " + esc(c.notes) + "</div>" : "") +
      "</div>";
    // v100 : km du chauffeur au client + km du trajet (comme Bolt), lus à voix haute
    var trajetKm = kmCourse(c);
    lignes += "<div id='ca-km' style='margin-top:12px; font-size:1.35rem; font-weight:900; color:#7fd1ff;'>"
      + (trajetKm ? "🛣️ Trajet ≈ " + trajetKm + " km" : "") + "</div>";
    var zone = document.createElement("div");
    zone.style.cssText = "max-width:520px; margin:0 auto;";
    zone.innerHTML = lignes;
    if (mode === "demarrer") { try { var sbv = client(); if (sbv) sbv.rpc("chauffeur_rappel_vu", { p_course: c.id }).then(function () {}, function () {}); } catch (e) {} }   // stoppe les rappels répétés
    if (mode === "accepter" || mode === "demarrer") {
      distanceVersClient(c).then(function (dk) {
        var el = zone.querySelector("#ca-km");
        var mn = dk != null ? minutesRoute(dk) : null;
        if (el) el.innerHTML = (dk != null ? "🚗 Client à " + dk + " km de toi (≈ " + mn + " min)" : "") + (dk != null && trajetKm ? "<br>" : "") + (trajetKm ? "🛣️ Trajet ≈ " + trajetKm + " km" : "");
        annoncerVoix(c, q, dk, trajetKm, mode);
      });
    }
    var msg = document.createElement("div");
    msg.style.cssText = "margin-top:10px; min-height:1.2em; font-weight:700; color:#ff8a8a;";

    if (mode === "accepter") {
      var bA = bouton("✅ ACCEPTER LA COURSE", "#1f8a4c", "1.75rem");
      bA.style.padding = "28px 14px";
      bA.addEventListener("click", function (e) {
        try { e.stopPropagation(); } catch (_) {}
        bA.disabled = true; bA.textContent = "⏳ …";
        accepter(c).then(function (ok) {
          if (!ok) { bA.disabled = false; bA.textContent = "✅ ACCEPTER LA COURSE"; msg.textContent = "Échec : réessaie (vérifie ta connexion)."; return; }
          enAttente = enAttente.filter(function (x) { return x.id !== c.id; });
          var m = minutesAvant(c);
          if (m === null || m <= 30) { try { localStorage.setItem("ca_rappel30_" + c.id, "1"); } catch (e) {} }
          ouvrirOverlay(c, m === null || m <= 30 ? "demarrer" : "plus-tard");
        }).catch(function (err) { log("accepter", err); bA.disabled = false; bA.textContent = "✅ ACCEPTER LA COURSE"; });
      });
      zone.appendChild(bA);
      var bR = bouton("❌ REFUSER", "#8a1c1c", "1.3rem");
      bR.addEventListener("click", function (e) {
        try { e.stopPropagation(); } catch (_) {}
        choisirMotifRefus(zone, function (motif) {
          bR.disabled = true; bR.textContent = "⏳ …";
          refuser(c, motif).then(function (ok) {
            if (!ok) { bR.disabled = false; bR.textContent = "❌ REFUSER"; msg.textContent = "Refus impossible : réessaie (vérifie ta connexion)."; return; }
            enAttente = enAttente.filter(function (x) { return x.id !== c.id; });
            fermerOverlay(); suiteOverlay();
          });
        });
      });
      zone.appendChild(bR);
      var lm = lien("Masquer 2 minutes");
      lm.addEventListener("click", function () { masqueJusqua = Date.now() + 120000; fermerOverlay(); });
      zone.appendChild(msg); zone.appendChild(lm);
    } else if (mode === "demarrer") {
      var bD = bouton("🚖 DÉMARRER LA COURSE", "#1f8a4c", "1.75rem");
      bD.style.padding = "28px 14px";
      bD.addEventListener("click", function () { fermerOverlay(); demarrer(c); });
      zone.appendChild(bD);
      var lp = lien("Plus tard");
      lp.addEventListener("click", function () { fermerOverlay(); suiteOverlay(); });
      zone.appendChild(lp);
    } else {
      var info = document.createElement("div");
      info.style.cssText = "margin-top:16px; font-size:1.3rem; font-weight:800;";
      var d = new Date(c.date_heure);
      info.textContent = "Course acceptée pour " + (isFinite(d.getTime()) ? jourHM(d) : "?");
      zone.appendChild(info);
      var bOk = bouton("OK", "#1d4f86", "1.6rem");
      bOk.addEventListener("click", function () { fermerOverlay(); suiteOverlay(); });
      zone.appendChild(bOk);
    }
    o.appendChild(zone);
    document.body.appendChild(o);
    overlay = o; overlayCourseId = c.id; overlayMode = mode;
  }
  function suiteOverlay() {
    // Courses suivantes en attente : une par une
    try { rafraichir(); } catch (e) {}
  }

  // ---------- Actions (même logique que chauffeur.html) ----------
  // ---------- v100 : distances, voix, refus ----------
  function kmEntre(a1, o1, a2, o2) {
    var r = Math.PI / 180, dA = (a2 - a1) * r, dO = (o2 - o1) * r;
    var x = Math.sin(dA / 2) * Math.sin(dA / 2) + Math.cos(a1 * r) * Math.cos(a2 * r) * Math.sin(dO / 2) * Math.sin(dO / 2);
    return 6371 * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
  }
  function arrondiKm(k) { return k < 10 ? Math.round(k * 10) / 10 : Math.round(k); }
  function kmCourse(c) {
    var d = Number(c.distance_km);
    if (d > 0) return arrondiKm(d);
    if (c.depart_lat != null && c.arrivee_lat != null) return arrondiKm(kmEntre(+c.depart_lat, +c.depart_lon, +c.arrivee_lat, +c.arrivee_lon) * 1.3);
    return null;
  }
  function distanceVersClient(c) {
    return new Promise(function (ok) {
      if (c.depart_lat == null || !navigator.geolocation) return ok(null);
      var fini = false, t = setTimeout(function () { if (!fini) { fini = true; ok(null); } }, 5000);
      try {
        navigator.geolocation.getCurrentPosition(function (p) {
          if (fini) return; fini = true; clearTimeout(t);
          ok(arrondiKm(kmEntre(p.coords.latitude, p.coords.longitude, +c.depart_lat, +c.depart_lon) * 1.3));
        }, function () { if (!fini) { fini = true; clearTimeout(t); ok(null); } }, { enableHighAccuracy: false, maximumAge: 120000, timeout: 4500 });
      } catch (e) { fini = true; clearTimeout(t); ok(null); }
    });
  }
  function nombreParle(n) { return String(n).replace(".", ","); }
  function minutesRoute(km) { return Math.max(2, Math.round(km / 40 * 60) + 2); }   // ≈ 40 km/h en moyenne + 2 min
  // iPhone : la voix ne part qu'après un toucher → si elle n'a pas pu parler, elle parle au prochain toucher
  var voixEnAttente = null;
  ["pointerdown", "touchstart"].forEach(function (ev) {
    document.addEventListener(ev, function () {
      if (!voixEnAttente || !window.speechSynthesis) return;
      var u = voixEnAttente; voixEnAttente = null;
      try { speechSynthesis.cancel(); speechSynthesis.speak(u); } catch (e) {}
    }, true);
  });
  function annoncerVoix(c, q, dk, tk, mode) {
    try {
      if (!window.speechSynthesis || localStorage.getItem("taxiwal_voix_off") === "1") return;
      var m = minutesAvant(c), d = new Date(c.date_heure);
      var hParle = isFinite(d.getTime()) ? d.getHours() + " heures" + (d.getMinutes() ? " " + d.getMinutes() : "") : "";
      var debut = mode === "demarrer"
        ? "Rappel. Prochaine course " + (m != null && m > 0 ? "dans " + m + " minutes, " : "maintenant, ") + "à " + hParle + ". "
        : "Nouvelle course. " + (q && q.mention ? q.mention.replace(/·/g, ",").toLowerCase() + ". " : "");
      var t = debut
        + "Départ : " + (c.adresse_depart || "inconnu") + ". Destination : " + (c.adresse_arrivee || "inconnue") + ". "
        + (dk != null ? "Le client est à " + nombreParle(dk) + " kilomètres, environ " + minutesRoute(dk) + " minutes de route. " : "")
        + (tk ? "Trajet d'environ " + nombreParle(tk) + " kilomètres." : "");
      var u = new SpeechSynthesisUtterance(t);
      u.lang = "fr-FR"; u.rate = 1;
      var voix = (speechSynthesis.getVoices() || []).filter(function (v) { return /^fr/i.test(v.lang); });
      if (voix.length) u.voice = voix.find(function (v) { return /fr-BE/i.test(v.lang); }) || voix[0];
      speechSynthesis.cancel();
      setTimeout(function () {
        try { speechSynthesis.speak(u); } catch (e) {}
        // pas parti (iPhone sans toucher récent) → au prochain toucher de l'écran
        setTimeout(function () { try { if (!speechSynthesis.speaking) voixEnAttente = u; } catch (e) {} }, 1200);
      }, 1800);   // après la sonnerie
    } catch (e) { log("voix", e); }
  }
  function choisirMotifRefus(zone, suite) {
    var anc = zone.querySelector(".ca-motifs"); if (anc) { anc.remove(); return; }
    var box = document.createElement("div"); box.className = "ca-motifs";
    box.style.cssText = "margin-top:12px; background:#1d1d1d; border-radius:14px; padding:12px;";
    box.innerHTML = "<div style='font-weight:800; margin-bottom:6px;'>Pourquoi tu refuses ?</div>";
    ["Trop loin", "Je suis déjà sur une course", "Fin de service / pause", "Voiture pas disponible", "Autre raison…"].forEach(function (m) {
      var b = bouton(m, "#333", "1.05rem"); b.style.padding = "14px"; b.style.marginTop = "8px";
      b.addEventListener("click", function (e) {
        try { e.stopPropagation(); } catch (_) {}
        if (m === "Autre raison…") { var t = prompt("Raison du refus :"); if (!t || t.trim().length < 2) return; suite(t.trim()); }
        else suite(m);
      });
      box.appendChild(b);
    });
    zone.appendChild(box);
    try { box.scrollIntoView({ behavior: "smooth", block: "center" }); } catch (e) {}
  }
  async function refuser(c, motif) {
    try {
      var sb = client(); if (!sb) return false;
      var r = await sb.rpc("chauffeur_refuser_course", { p_course: c.id, p_motif: motif });
      if (r && r.error) { log("refus", r.error); try { alert("❌ " + String(r.error.message || "").replace(/^[A-Z_]+: ?/, "")); } catch (e) {} return false; }
      return true;
    } catch (e) { log("refuser", e); return false; }
  }
  async function accepter(c) {
    try {
      if (!SUR_FEUILLE && typeof window.accepterCourse === "function") {
        await window.accepterCourse(c.id);             // fonction existante de l'app chauffeur
        var sb0 = client();
        try {
          var r0 = await sb0.from("courses").select("id, accepte_chauffeur").eq("id", c.id).maybeSingle();
          if (r0 && r0.data && r0.data.accepte_chauffeur) return true;
          // Écriture mise en file d'attente (réseau faible) : considérée comme faite, comme dans l'app
          try { if (window.TWHL && TWHL.enAttentePour && TWHL.enAttentePour("courses", c.id)) return true; } catch (e) {}
          if (r0 && r0.data) return false;
        } catch (e) {}
        return true;
      }
      var payload = { accepte_chauffeur: true, accepte_a: new Date().toISOString() };
      var res;
      if (window.TWHL && typeof TWHL.ecrire === "function") {
        res = await TWHL.ecrire({ table: "courses", op: "update", match: { id: c.id }, payload: payload,
          select: "id", verifier: true, optimiste: [{ id: c.id }], label: "Accepter la course" });
      } else {
        var sb = client(); if (!sb) return false;
        res = await sb.from("courses").update(payload).eq("id", c.id).select("id");
      }
      if (res && res.error) { log("acceptation refusée", res.error); return false; }
      // TWHL.ecrire (feuille de route) ne renvoie pas d'erreur quand le serveur refuse une course :
      // il la garde sur le téléphone (refusee:true) et renvoie la donnée « optimiste ».
      if (res && res.refusee) { log("acceptation refusée par le serveur", res); return false; }
      if (!res || !res.data || !res.data.length) { try { alert("❌ Course retirée par la centrale : elle n'est plus à toi."); } catch (e) {} return false; }
      return true;
    } catch (e) { log("accepter", e); return false; }
  }
  async function demarrer(c) {
    try {
      if (SUR_FEUILLE) { location.href = "chauffeur.html?ca_demarrer=" + encodeURIComponent(c.id); return; }
      // App chauffeur : on clique le vrai bouton « Démarrer » de la carte (même confirmation, même code)
      var btn = document.querySelector('#liste-courses [data-course-id="' + String(c.id).replace(/"/g, "") + '"] .btn-demarrer-course');
      if (btn) { btn.click(); return; }
      if (typeof window.demarrerCourse === "function") {
        var ok = typeof window.confirmerDansPage === "function"
          ? await window.confirmerDansPage("Avant de démarrer :\n\n1) Taximètre si besoin\n2) Complète ta feuille de route\n\nContinuer et démarrer la course ?", "▶️ Oui, démarrer", "Annuler")
          : confirm("Démarrer la course ?");
        if (ok) await window.demarrerCourse(c.id, false);
      }
    } catch (e) { log("demarrer", e); }
  }

  // ---------- Bandeau « prochaine course » ----------
  function majBandeau() {
    try {
      var b = document.getElementById("course-alerte-bandeau");
      var limite = Date.now() - 6 * 3600 * 1000;
      var proche = acceptees.filter(function (c) { var t = new Date(c.date_heure).getTime(); return isFinite(t) && t >= limite; })[0];
      if (!proche) { if (b) b.remove(); return; }
      if (!b) {
        b = document.createElement("div");
        b.id = "course-alerte-bandeau";
        b.setAttribute("role", "button"); b.tabIndex = 0;
        b.style.cssText = "position:relative; z-index:50; display:block; box-sizing:border-box; width:100%; background:#1f8a4c; color:#fff; " +
          "font:700 .95rem/1.3 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif; padding:calc(env(safe-area-inset-top,0px) + 8px) 12px 8px; " +
          "white-space:nowrap; overflow:hidden; text-overflow:ellipsis; cursor:pointer; text-align:left;";
        b.addEventListener("click", function () {
          try { var c = acceptees.filter(function (x) { return x.id === b.dataset.id; })[0]; if (c) ouvrirOverlay(c, "demarrer"); } catch (e) {}
        });
        document.body.insertBefore(b, document.body.firstChild);
      }
      b.dataset.id = proche.id;
      var d = new Date(proche.date_heure);
      b.textContent = "🚖 Prochaine course : " + heureHM(d) + (d.toDateString() !== new Date().toDateString() ? " (" + jourHM(d) + ")" : "") +
        " – " + (proche.adresse_depart || "?") + " → " + (proche.adresse_arrivee || "?");
    } catch (e) { log("bandeau", e); }
  }

  // ---------- Lecture des courses ----------
  async function rafraichir() {
    if (enCours) return;
    enCours = true;
    try {
      if (horsLigne()) return;                       // hors ligne : on n'affiche rien de nouveau
      var sb = client(); if (!sb) return;
      if (!uid) uid = await lireUid();
      if (!uid) return;
      abonner();
      var r = await sb.from("courses").select(CHAMPS).eq("chauffeur_id", uid).eq("statut", "assignee").order("date_heure", { ascending: true });
      if (!r || r.error || !Array.isArray(r.data)) return;
      var limiteAncienne = Date.now() - 6 * 3600 * 1000; // ignore les vieilles courses (> 6 h passées)
      enAttente = r.data.filter(function (c) { var t = new Date(c.date_heure).getTime(); return !c.accepte_chauffeur && (!isFinite(t) || t >= limiteAncienne); });
      acceptees = r.data.filter(function (c) { return !!c.accepte_chauffeur; });
      majBandeau();

      // Overlay courant devenu obsolète (acceptée ailleurs / retirée) : on le ferme
      if (overlay && overlayMode === "accepter" && !enAttente.some(function (c) { return c.id === overlayCourseId; })) fermerOverlay();
      if (overlay && overlayMode !== "accepter" && !acceptees.some(function (c) { return c.id === overlayCourseId; })) fermerOverlay();

      // v101 : rappel 30 min avant une course acceptée (sonnerie + voix + km), une seule fois par course
      if (!overlay && !enAttente.length) {
        var rap = acceptees.filter(function (x) { var mm = minutesAvant(x); return mm !== null && mm <= 30 && mm >= -10; })
          .filter(function (x) { try { return !localStorage.getItem("ca_rappel30_" + x.id); } catch (e) { return true; } })[0];
        if (rap) {
          try { localStorage.setItem("ca_rappel30_" + rap.id, "1"); } catch (e) {}
          ouvrirOverlay(rap, "demarrer"); sonnerieAppel(); vibrer();
        }
      }
      if (!overlay && enAttente.length && Date.now() >= masqueJusqua) {
        var c = enAttente[0];
        ouvrirOverlay(c, "accepter");
        if (!vues[c.id]) { vues[c.id] = 1; alerter(); }
      }
    } catch (e) { log("rafraichir", e); }
    finally { enCours = false; }
  }

  function abonner() {
    try {
      if (canal || !uid) return;
      var sb = client(); if (!sb || typeof sb.channel !== "function") return;
      canal = sb.channel("course-alerte-" + uid)
        .on("postgres_changes", { event: "*", schema: "public", table: "courses", filter: "chauffeur_id=eq." + uid },
          function () { setTimeout(rafraichir, 400); })
        .subscribe();
    } catch (e) { log("realtime", e); canal = null; }
  }

  // Arrivée depuis la feuille de route avec « Démarrer » : ?ca_demarrer=<id>
  async function demarrerDepuisUrl() {
    try {
      if (SUR_FEUILLE) return;
      var id = new URLSearchParams(location.search).get("ca_demarrer");
      if (!id) return;
      try { history.replaceState(null, "", location.pathname + location.hash); } catch (e) {}
      for (var i = 0; i < 20; i++) {                 // attend la connexion et la liste (max ~20 s)
        await new Promise(function (r) { setTimeout(r, 1000); });
        var sb = client(); if (!sb) continue;
        if (!uid) uid = await lireUid();
        if (!uid) continue;
        var r = await sb.from("courses").select(CHAMPS).eq("id", id).maybeSingle();
        if (r && r.data && r.data.statut === "assignee" && r.data.chauffeur_id === uid) {
          if (!document.querySelector('#liste-courses [data-course-id="' + String(id).replace(/"/g, "") + '"]') && i < 8) continue;
          ouvrirOverlay(r.data, "demarrer");
        }
        return;
      }
    } catch (e) { log("url", e); }
  }

  function demarrer_() {
    try {
      setTimeout(rafraichir, 2500);
      setInterval(rafraichir, POLL_MS);
      document.addEventListener("visibilitychange", function () { try { if (document.visibilityState === "visible") setTimeout(rafraichir, 500); } catch (e) {} });
      window.addEventListener("online", function () { setTimeout(rafraichir, 1500); });
      demarrerDepuisUrl();
    } catch (e) { log("init", e); }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", demarrer_);
  else demarrer_();
})();
