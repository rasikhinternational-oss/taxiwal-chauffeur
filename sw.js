// Service worker Taxi Wal — 3 rôles :
// 1) permet à Android/Chrome et aux ordinateurs de proposer "Installer l'application" ;
// 2) reçoit les vraies notifications push (même app fermée / téléphone verrouillé) ;
// 3) garde une copie de l'application sur le téléphone pour qu'elle s'ouvre SANS RÉSEAU.
//
// Mises à jour : les pages (.html) sont toujours demandées d'abord au serveur (GitHub) ; la copie
// n'est utilisée que s'il n'y a pas de réseau. Une mise à jour sur GitHub arrive donc tout de suite.
// Les données (Supabase) ne passent JAMAIS par ce cache : c'est la page qui les gère.
// Changer VERSION à chaque modification de ce fichier (les anciennes copies sont effacées).
const VERSION = "taxiwal-v142";
const ATTENTE_RESEAU_PAGE_MS = 1500; // v142 (57) : copie du téléphone affichée après 1,5 s max (avant 10 s = écran blanc sur 4G faible) ; la copie est mise à jour en arrière-plan et la page est prévenue (bandeau « Nouvelle version »)
// (avant v142 : 10000 ms) v108q : laisser le temps au réseau mobile de livrer la nouvelle version // v73 : page / script : au-delà de 0,9 s, la copie du téléphone est affichée (mise à jour en arrière-plan)
const CACHE_PAGES = VERSION + "-pages";
const CACHE_FICHIERS = VERSION + "-fichiers";
const SUPABASE_JS = "https://unpkg.com/@supabase/supabase-js@2.45.4/dist/umd/supabase.js";
// v106 (sw) : toutes les sources possibles de supabase-js (2e CDN + copie locale) gardées sur le téléphone
const LIBS_EXTERNES = [SUPABASE_JS, "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js"];

const PAGES_A_GARDER = ["./chauffeur.html", "./feuille-de-route.html", "./driver.html", "./index.html", "./", "./gps-natif.js", "./push-natif.js", "./rappel-uber.js", "./course-alerte.js", "./dispo-chauffeur.js", "./supabase-2.45.4.js", "./accueil-chauffeur.js", "./tw-accueil.js", "./promo-aeroports.js"];
const FICHIERS_A_GARDER = ["./manifest.json", "./manifest-admin.json", "./icon-192.png", "./icon-512.png", "./logo-taxiwal-96.webp"];

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil((async () => {
    // Chaque fichier séparément : un fichier manquant ne doit pas empêcher l'installation
    const pages = await caches.open(CACHE_PAGES);
    await Promise.all(PAGES_A_GARDER.map(async (u) => {
      try {
        const rep = await fetch(u, { cache: "no-store", credentials: "same-origin" });
        if (rep.ok) await pages.put(cleSansParametres(new URL(u, self.location.href).href), rep);
      } catch (e) {}
    }));
    const fichiers = await caches.open(CACHE_FICHIERS);
    await Promise.all(FICHIERS_A_GARDER.map(async (u) => {
      try { const rep = await fetch(u); if (rep.ok) await fichiers.put(u, rep); } catch (e) {}
    }));
    await Promise.all(LIBS_EXTERNES.map(async (u) => {
      try {
        if (await fichiers.match(u)) return;
        const rep = await fetch(u, { mode: "cors", credentials: "omit" });
        if (rep.ok) await fichiers.put(u, rep);
      } catch (e) {}
    }));
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const noms = await caches.keys();
    // v106 (sw) : ce que la nouvelle version n'a pas pu télécharger (pas de réseau) est repris des anciennes copies
    for (const n of noms) {
      if (n === CACHE_PAGES || n === CACHE_FICHIERS || n.startsWith("taxiwal-donnees")) continue;
      const cible = n.endsWith("-pages") ? CACHE_PAGES : n.endsWith("-fichiers") ? CACHE_FICHIERS : null;
      if (!cible) continue;
      try {
        const vieux = await caches.open(n), neuf = await caches.open(cible);
        for (const req of await vieux.keys()) { if (!(await neuf.match(req))) { const r = await vieux.match(req); if (r) await neuf.put(req, r); } }
      } catch (e) {}
    }
    // Efface les copies des anciennes versions (garde les données hors ligne gérées par les pages)
    await Promise.all(noms.filter((n) => n !== CACHE_PAGES && n !== CACHE_FICHIERS && !n.startsWith("taxiwal-donnees"))
      .map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

function cleSansParametres(url) { const u = new URL(url); u.search = ""; u.hash = ""; return u.href; }

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  // Supabase (données, connexion, temps réel) : jamais touché par le service worker
  if (url.hostname.endsWith(".supabase.co") || url.hostname.endsWith(".supabase.in")) return;

  // v108q : vérification de version demandée par la page → toujours le réseau (jamais la copie)
  if (url.searchParams.has("twfresh")) return;
  const memeSite = url.origin === self.location.origin;
  const estPage = memeSite && (req.mode === "navigate" || url.pathname.endsWith(".html") || url.pathname.endsWith("/"));
  // Scripts et manifest du site : comme les pages (réseau d'abord) pour que les mises à jour arrivent tout de suite
  const estCode = memeSite && (url.pathname.endsWith(".js") || url.pathname.endsWith(".json"));

  if (estPage || estCode) {
    // Réseau d'abord (mises à jour immédiates), copie du téléphone si pas de réseau
    event.respondWith((async () => {
      const cle = cleSansParametres(req.url);
      // La demande au serveur part tout de suite ; quand elle répond, la copie du téléphone est mise à jour
      let copieServie = null; // v142 (57) : copie du téléphone affichée à la place du réseau (pour prévenir la page si le réseau apporte une autre version)
      const reseau = fetch(req.url, { cache: "no-store", credentials: "same-origin" }).then((rep) => {
        if (rep && rep.ok) {
          const copie = rep.clone();
          const pourComparer = estPage ? rep.clone() : null;
          event.waitUntil(caches.open(CACHE_PAGES).then((c) => c.put(cle, copie)).then(async () => {
            if (!copieServie || !pourComparer) return;
            try {
              const [neuf, vieux] = await Promise.all([pourComparer.text(), copieServie.text()]);
              if (neuf === vieux) return;
              const fenetres = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
              for (const f of fenetres) { try { f.postMessage({ type: "tw-nouvelle-version", page: cle }); } catch (e) {} }
            } catch (e) {}
          }).catch(() => {}));
        }
        return rep;
      });
      event.waitUntil(reseau.catch(() => {}));
      // Pages (.html) : réseau très lent (pas de réponse en 4 s) et copie déjà sur le téléphone →
      // on affiche la copie sans attendre (la nouvelle version sera là à la prochaine ouverture)
      if (estPage || estCode) {
        const enCache = await caches.match(cle) || await caches.match(req, { ignoreSearch: true });
        // v108q : RÉSEAU D'ABORD pour de vrai — la copie n'est utilisée que hors ligne (ou si le réseau ne répond pas du tout en 10 s)
        if (enCache && self.navigator && self.navigator.onLine === false) return enCache;
        // v142 (57) : copie présente → réseau attendu 1,5 s au plus (réponse d'erreur du serveur → copie aussi)
        if (enCache) {
          let minuterie;
          const delai = new Promise((r) => { minuterie = setTimeout(() => r(null), ATTENTE_RESEAU_PAGE_MS); });
          try {
            const rep = await Promise.race([reseau, delai]);
            clearTimeout(minuterie);
            if (rep && rep.ok) return rep;
            if (estPage) { try { copieServie = enCache.clone(); } catch (e) {} }
            return enCache;
          } catch (e) { clearTimeout(minuterie); return enCache; }
        }
      }
      try {
        return await reseau;
      } catch (e) {
        const enCache = await caches.match(cle) || await caches.match(req, { ignoreSearch: true });
        if (enCache) return enCache;
        if (estCode) return Response.error();
        return new Response("<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width'><body style='font:17px Arial;padding:24px'>📴 Pas de réseau.<br><br>Cette page n'a encore jamais été ouverte avec du réseau sur ce téléphone. Réessaie quand le réseau revient.</body>",
          { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } });
      }
    })());
    return;
  }

  // Bibliothèques externes avec numéro de version exact (supabase-js) et polices : copie d'abord
  const versionne = (url.hostname === "unpkg.com" || url.hostname === "cdn.jsdelivr.net" || url.hostname === "cdnjs.cloudflare.com")
    && /@\d+\.\d+\.\d+/.test(url.pathname);
  const police = url.hostname === "fonts.gstatic.com" || url.hostname === "fonts.googleapis.com";
  if (versionne || police) {
    event.respondWith((async () => {
      const enCache = await caches.match(req.url, { ignoreSearch: true });
      if (enCache) return enCache;
      let rep;
      try { rep = await fetch(req); } catch (e) { return Response.error(); }
      if (rep && (rep.ok || rep.type === "opaque")) {
        const copie = rep.clone();
        event.waitUntil(caches.open(CACHE_FICHIERS).then((c) => c.put(req.url, copie)).catch(() => {}));
      }
      return rep;
    })());
    return;
  }

  // Fichiers du site (images, icônes) : copie tout de suite, mise à jour en arrière-plan
  if (memeSite) {
    event.respondWith((async () => {
      const enCache = await caches.match(req, { ignoreSearch: true });
      const reseau = fetch(req).then((rep) => {
        if (rep && rep.ok) {
          const copie = rep.clone();
          caches.open(CACHE_FICHIERS).then((c) => c.put(req, copie)).catch(() => {});
        }
        return rep;
      });
      if (enCache) { event.waitUntil(reseau.catch(() => {})); return enCache; }
      return reseau;
    })());
  }
  // Autres sites (cartes, adresses, QR…) : laissés tels quels (nécessitent du réseau)
});

// Réception d'une vraie notification push envoyée par le serveur (nouvelle course assignée,
// ou rappel 30 minutes avant une course).
self.addEventListener("push", (event) => {
  let donnees = { titre: "Taxi Wal", corps: "Nouvelle notification" };
  try { donnees = event.data.json(); } catch (e) {}

  event.waitUntil(
    (async () => {
      // 🔔 « Sonner le chauffeur » (la centrale demande d'accepter une course) : alerte haute priorité
      const sonnerie = donnees.type === "sonner-chauffeur";
      await self.registration.showNotification(donnees.titre || "Taxi Wal", sonnerie ? {
        body: donnees.corps || "",
        icon: "icon-192.png",
        badge: "icon-192.png",
        requireInteraction: true,
        renotify: true,
        silent: false,
        vibrate: [1000, 300, 1000, 300, 1000, 300, 1000, 300, 1000],
        tag: "sonner-" + (donnees.courseId || ""),
        data: { courseId: donnees.courseId || null, type: "sonner-chauffeur" }
      } : {
        body: donnees.corps || "",
        icon: "icon-192.png",
        badge: "icon-192.png",
        // 💚 Pourboire reçu : notification douce (pas d'écran bloquant, vibration courte)
        // 💚 pourboire / 🚦 disponibilité d'un chauffeur : notification douce (pas d'écran bloquant)
        requireInteraction: !["pourboire_recu", "dispo_chauffeur"].includes(donnees.type),
        ...(["pourboire_recu", "dispo_chauffeur"].includes(donnees.type) ? { vibrate: [120, 80, 120] } : {}),
        // une seule notification de disponibilité visible à la fois (la plus récente remplace l'ancienne)
        tag: donnees.type === "dispo_chauffeur" ? "dispo-chauffeur" : donnees.type === "question_dispo" ? "question-dispo" : "rappel-taxiwal-" + Date.now(),
        data: { type: donnees.type || null }
      });
      // Prévient toutes les pages Taxi Wal déjà ouvertes (même en arrière-plan) qu'il faut
      // recharger les courses tout de suite, sans attendre le prochain cycle automatique.
      const clientList = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of clientList) {
        client.postMessage(sonnerie ? { type: "sonner-chauffeur", courseId: donnees.courseId || null } : { type: donnees.type || "nouvelle-course" });
      }
    })()
  );
});

// Au clic sur la notification, ramène au premier plan un onglet déjà ouvert, sinon en ouvre un nouveau.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const d = event.notification.data || {};
  if (d.type === "sonner-chauffeur" && d.courseId) {
    // « 📢 ACCEPTE TA COURSE » : ouvre l'app chauffeur sur le bandeau de cette course
    event.waitUntil(
      self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
        const ch = clientList.find((c) => /chauffeur\.html|driver\.html/.test(c.url)) || clientList[0];
        if (ch && "focus" in ch) { ch.postMessage({ type: "sonner-ouvrir", courseId: d.courseId }); return ch.focus(); }
        if (self.clients.openWindow) return self.clients.openWindow("./chauffeur.html?sonnerie=" + encodeURIComponent(d.courseId));
      })
    );
    return;
  }
  // v90 : « Tu es disponible ? » → app chauffeur (la question s'affiche à l'ouverture)
  if (d.type === "question_dispo") {
    event.waitUntil(
      self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
        const ch = clientList.find((c) => /chauffeur\.html|driver\.html|feuille-de-route\.html/.test(c.url));
        if (ch && "focus" in ch) { ch.postMessage({ type: "question_dispo" }); return ch.focus(); }
        if (self.clients.openWindow) return self.clients.openWindow("./chauffeur.html");
      })
    );
    return;
  }
  // Notifications admin : 📸 capture Uber reçue → onglet Contrôle Uber ; 📋 feuille clôturée → feuilles de route
  // v90 : 🟢/🔴 disponibilité d'un chauffeur, ⏳ chauffeur à la gare → carte des chauffeurs
  const ONGLETS_ADMIN = { capture_uber_recue: "controle-uber", feuille_cloturee: "feuilles", dispo_chauffeur: "carte", dispo_gare_admin: "carte" };
  if (ONGLETS_ADMIN[d.type]) {
    const onglet = ONGLETS_ADMIN[d.type];
    event.waitUntil(
      self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
        const adm = clientList.find((c) => /admin\.html/.test(c.url));
        if (adm && "focus" in adm) { adm.postMessage({ type: "ouvrir-onglet-admin", onglet }); return adm.focus(); }
        if (self.clients.openWindow) return self.clients.openWindow("./admin.html?onglet=" + onglet);
      })
    );
    return;
  }
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ("focus" in client) return client.focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow("./");
    })
  );
});
