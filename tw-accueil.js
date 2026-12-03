/* Taxi Wal — accueil personnalisable (tuiles) + menu ☰ complet (v73)
   TWAccueil.installer({ app, grille, menu, items, defaut, uid, avantMenu })
   item = { id, label, icon, groupe, couleur, el (tuile existante, facultatif), action(), badge() }
   - Accueil : seules les tuiles épinglées sont visibles, dans l'ordre choisi (grille 2 colonnes).
   - Menu ☰ : TOUTES les fonctions, groupées ; 📌 épingler / retirer, ↑ ↓ pour l'ordre, « Réinitialiser l'accueil ».
   - Disposition gardée dans localStorage, par app et par utilisateur. */
(function () {
  if (window.TWAccueil) return;
  var CSS = ''
    + '.twa-tuile{position:relative;display:flex!important;flex-direction:column;align-items:center;justify-content:center;gap:4px;min-height:86px!important;padding:10px 6px!important;border-radius:16px!important;border:none!important;'
    + 'background:var(--twa-c,#178a46)!important;color:#fff!important;font-weight:800!important;font-size:.92rem!important;line-height:1.15!important;text-align:center;box-shadow:0 3px 10px rgba(0,0,0,.14)!important;cursor:pointer;-webkit-tap-highlight-color:transparent}'
    + '.twa-tuile:active{transform:scale(.97)}'
    + '.twa-tuile .twa-i{font-size:1.65rem;line-height:1}'
    + '.twa-tuile .twa-e{font-size:.68rem;font-weight:900;padding:1px 7px;border-radius:999px;background:rgba(255,255,255,.25)}'
    + '.twa-tuile .twa-b{position:absolute;top:6px;right:8px;min-width:22px;padding:2px 7px;border-radius:999px;background:#fff;color:#c81e2c;font-size:.78rem;font-weight:900;box-shadow:0 1px 4px rgba(0,0,0,.2)}'
    + '.twa-tuile .badge-msg,.twa-tuile .badge-demandes{position:absolute;top:6px;right:8px;margin:0!important;background:#fff!important;color:#c81e2c!important}'
    + 'body:not(.tw-externe) .twa-hors-accueil{display:none!important}'
    + '.twa-panneau{position:fixed;inset:0;z-index:2147482500;background:rgba(0,0,0,.45);display:flex;justify-content:flex-end}'
    + '.twa-panneau[hidden]{display:none}'
    + '.twa-feuille{width:min(420px,100%);height:100%;overflow-y:auto;-webkit-overflow-scrolling:touch;background:#f4f6f8;color:#111;padding:calc(env(safe-area-inset-top,0px) + 12px) 12px calc(env(safe-area-inset-bottom,0px) + 24px);box-sizing:border-box;font-family:inherit}'
    + '.twa-tete{display:flex;align-items:center;gap:10px;margin-bottom:10px}.twa-tete img{width:40px;height:40px;border-radius:10px}.twa-tete b{flex:1;font-size:1.1rem}'
    + '.twa-x{width:auto!important;margin:0!important;padding:9px 14px!important;border:none!important;border-radius:10px!important;background:#111!important;color:#fff!important;font-weight:800!important}'
    + '.twa-g{margin:14px 2px 6px;font-size:.76rem;font-weight:900;letter-spacing:.06em;text-transform:uppercase;color:#5a6472}'
    + '.twa-l{display:flex;align-items:center;gap:6px;background:#fff;border-radius:12px;margin-bottom:6px;padding:4px 4px 4px 0;box-shadow:0 1px 3px rgba(0,0,0,.06)}'
    + '.twa-l .twa-o{flex:1;min-width:0;display:flex;align-items:center;gap:10px;width:auto!important;margin:0!important;padding:11px 12px!important;border:none!important;background:transparent!important;color:#111!important;text-align:left;font-weight:700!important;font-size:.95rem!important;min-height:44px}'
    + '.twa-l .twa-o span{overflow:hidden;text-overflow:ellipsis}'
    + '.twa-l .twa-p,.twa-l .twa-m{flex:none;width:auto!important;margin:0!important;min-height:38px;padding:0 10px!important;border-radius:10px!important;border:1.5px solid #cfd4da!important;background:#fff!important;color:#333!important;font-weight:800!important;font-size:.78rem!important}'
    + '.twa-l .twa-p.on{background:#178a46!important;border-color:#178a46!important;color:#fff!important}'
    + '.twa-l .twa-m{padding:0 8px!important;font-size:.9rem!important}.twa-l .twa-m:disabled{opacity:.3}'
    + '.twa-reset{display:block;width:100%!important;margin:16px 0 8px!important;padding:12px!important;border-radius:12px!important;border:1.5px dashed #8a919c!important;background:transparent!important;color:#3a4250!important;font-weight:800!important}'
    + '.twa-aide{font-size:.8rem;color:#5a6472;margin:0 2px 6px}'
    + '.twa-ancien-menu{display:block!important;position:static!important;box-shadow:none!important;min-width:0!important;max-height:none!important;border-radius:12px!important;overflow:hidden;background:#fff!important;margin-top:6px}'
    + '.twa-ancien-menu > button:not([id*=deconnexion]){color:#111!important}';

  function installer(cfg) {
    if (!document.getElementById("twa-style")) { var st = document.createElement("style"); st.id = "twa-style"; st.textContent = CSS; document.head.appendChild(st); }
    var items = cfg.items.filter(Boolean), parId = {};
    items.forEach(function (it) { parId[it.id] = it; if (!it.action && it.el) it.action = function () { it.el.click(); }; });
    var uid = "anon", ordre = null;
    function cle() { return "tw_accueil_" + cfg.app + "_" + uid; }
    function charger() {
      var o = null; try { o = JSON.parse(localStorage.getItem(cle()) || "null"); } catch (e) {}
      // version de la disposition par défaut : une nouvelle version est appliquée UNE fois, puis reste personnalisable
      if (o && !Array.isArray(o) && o.ordre) o = (o.v || 0) >= (cfg.version || 0) ? o.ordre : null;
      else if (Array.isArray(o) && (cfg.version || 0) > 0) o = null;
      ordre = Array.isArray(o) ? o.filter(function (id) { return parId[id]; }) : cfg.defaut.filter(function (id) { return parId[id]; });
    }
    function sauver() { try { localStorage.setItem(cle(), JSON.stringify(cfg.version ? { v: cfg.version, ordre: ordre } : ordre)); } catch (e) {} }

    // Tuiles : élément existant (bouton d'onglet) ou tuile créée qui déclenche l'action d'origine
    items.forEach(function (it) {
      var t = it.el;
      if (!t) {
        t = document.createElement("button"); t.type = "button"; t.dataset.twa = it.id;
        t.innerHTML = '<span class="twa-i">' + it.icon + '</span><span>' + it.label + '</span>';
        t.addEventListener("click", function () { it.action(); });
        cfg.grille.appendChild(t);
      } else if (!t.querySelector(".twa-i")) {
        // on garde le contenu (pastilles comprises) ; l'icône passe au-dessus, sans doublon d'emoji
        var txt = null;
        t.childNodes.forEach(function (n) { if (n.nodeType === 3 && n.textContent.trim() && !txt) txt = n; });
        if (txt) txt.textContent = " " + it.label + " ";
        var i = document.createElement("span"); i.className = "twa-i"; i.textContent = it.icon; t.insertBefore(i, t.firstChild);
      }
      t.classList.add("twa-tuile"); if (it.petit) t.classList.add("twa-petite");
      t.style.setProperty("--twa-c", it.couleur || "#178a46");
      it.tuile = t;
      if (it.badge) { var b = document.createElement("span"); b.className = "twa-b"; b.style.display = "none"; t.appendChild(b); it.pastille = b; }
    });

    function appliquer() {
      items.forEach(function (it) {
        var k = ordre.indexOf(it.id);
        it.tuile.classList.toggle("twa-hors-accueil", k < 0 || !!(it.cache && it.cache()));
        it.tuile.style.order = k < 0 ? 999 : k;
      });
      // boutons d'onglet ajoutés par d'autres scripts (non listés) : jamais perdus → visibles en fin de grille
      if (cfg.grille) [].forEach.call(cfg.grille.children, function (c) { if (!c.classList.contains("twa-tuile")) c.style.order = 900; });
      if (panneau && !panneau.hidden) rendreMenu();
    }
    function badges() {
      items.forEach(function (it) {
        if (it.cache) it.tuile.classList.toggle("twa-hors-accueil", ordre.indexOf(it.id) < 0 || !!it.cache());
        if (it.etatTuile) { var e = it.tuile.querySelector(".twa-e"); if (!e) { e = document.createElement("small"); e.className = "twa-e"; it.tuile.appendChild(e); } var v = it.etatTuile(); if (e.textContent !== v) e.textContent = v; }
        if (!it.pastille) return;
        var n = 0; try { n = it.badge() || 0; } catch (e) {}
        it.pastille.textContent = n > 99 ? "99+" : String(n); it.pastille.style.display = n ? "" : "none";
      });
    }

    // Menu ☰ complet
    var panneau = document.createElement("div"); panneau.className = "twa-panneau"; panneau.hidden = true; panneau.id = "twa-menu-" + cfg.app;
    panneau.innerHTML = '<div class="twa-feuille" role="dialog" aria-label="Menu"></div>';
    document.body.appendChild(panneau);
    var feuille = panneau.firstChild;
    panneau.addEventListener("click", function (e) { if (e.target === panneau) fermer(); });
    function fermer() { panneau.hidden = true; }
    function ouvrir() { rendreMenu(); panneau.hidden = false; }
    function rendreMenu() {
      var groupes = [];
      items.forEach(function (it) { if (it.cache && it.cache()) return; if (groupes.indexOf(it.groupe) < 0) groupes.push(it.groupe); });
      var h = '<div class="twa-tete"><img src="logo-taxiwal-96.webp" onerror="this.onerror=null;this.src=\'icon-192.png\'" alt="Taxi Wal"><b>Taxi Wal — Menu</b><button type="button" class="twa-x" data-a="fermer">Fermer</button></div>'
        + '<p class="twa-aide">📌 = sur l\'accueil · ↑ ↓ = ordre des tuiles</p>';
      groupes.forEach(function (g) {
        h += '<div class="twa-g">' + g + '</div>';
        items.forEach(function (it) {
          if (it.groupe !== g || (it.cache && it.cache())) return;
          var k = ordre.indexOf(it.id), on = k >= 0;
          h += '<div class="twa-l"><button type="button" class="twa-o" data-o="' + it.id + '"><b style="font-size:1.2rem">' + it.icon + '</b><span>' + it.label + (it.etat ? ' <small style="font-weight:800;color:#5a6472">· ' + it.etat() + '</small>' : '') + '</span></button>'
            + (it.epinglable === false ? '' : '<button type="button" class="twa-p' + (on ? ' on' : '') + '" data-p="' + it.id + '" aria-pressed="' + on + '" title="' + (on ? "Retirer de l'accueil" : "Mettre sur l'accueil") + '">' + (on ? '📌 Accueil' : '＋ Accueil') + '</button>')
            + (on ? '<button type="button" class="twa-m" data-h="' + it.id + '" ' + (k === 0 ? 'disabled' : '') + ' aria-label="Monter">↑</button><button type="button" class="twa-m" data-b="' + it.id + '" ' + (k === ordre.length - 1 ? 'disabled' : '') + ' aria-label="Descendre">↓</button>' : '')
            + '</div>';
        });
      });
      h += '<button type="button" class="twa-reset" data-a="reset">↺ Réinitialiser l\'accueil</button><div id="twa-extra-' + cfg.app + '"></div>';
      feuille.innerHTML = h;
      // les anciennes entrées du menu (déconnexion, notifications…) restent en bas, inchangées
      if (cfg.menu) { var ex = feuille.querySelector("#twa-extra-" + cfg.app); cfg.menu.style.display = "block"; cfg.menu.classList.add("twa-ancien-menu"); ex.appendChild(cfg.menu); }
    }
    feuille.addEventListener("click", function (e) {
      var b = e.target.closest("button"); if (!b) return;
      e.stopPropagation();
      if (b.dataset.a === "fermer") return fermer();
      if (b.dataset.a === "reset") { ordre = cfg.defaut.filter(function (id) { return parId[id]; }); sauver(); appliquer(); return; }
      var id;
      if ((id = b.dataset.o)) { var it = parId[id]; if (it.garderMenu) { it.action(); rendreMenu(); } else { fermer(); it.action(); } return; }
      if ((id = b.dataset.p)) { var k = ordre.indexOf(id); if (k >= 0) ordre.splice(k, 1); else ordre.push(id); sauver(); appliquer(); return; }
      if ((id = b.dataset.h)) { var k2 = ordre.indexOf(id); if (k2 > 0) { ordre.splice(k2, 1); ordre.splice(k2 - 1, 0, id); sauver(); appliquer(); } return; }
      if ((id = b.dataset.b)) { var k3 = ordre.indexOf(id); if (k3 >= 0 && k3 < ordre.length - 1) { ordre.splice(k3, 1); ordre.splice(k3 + 1, 0, id); sauver(); appliquer(); } return; }
    });

    charger(); appliquer(); badges();
    setInterval(badges, 4000);
    if (cfg.uid) Promise.resolve().then(cfg.uid).then(function (u) { if (u && u !== uid) { uid = u; charger(); appliquer(); } }).catch(function () {});
    return { ouvrir: ouvrir, fermer: fermer, appliquer: appliquer, badges: badges, items: parId, menuOuvert: function () { return !panneau.hidden; },
      utilisateur: function (u) { if (u && u !== uid) { uid = u; charger(); appliquer(); } } };
  }
  window.TWAccueil = { installer: installer };
})();
