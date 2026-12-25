/* Renderers for a single trip's pages.
   Every per-trip HTML page is thin boilerplate: it calls Trip.page(<section>) and
   everything below draws from that trip's data.json. Fix a bug here and every trip
   — past, present and template — picks it up. */
const Trip = (() => {
  const ROOT = "..";

  // One set of pages serves every trip; ?trip=<slug> says which. The slug names a
  // destination and its dates, so it stays in the address and never in the repo.
  const SLUG = new URLSearchParams(location.search).get("trip") || "";

  /** A link to another page of this trip: go("day.html?day=2"). */
  function go(page) {
    const [file, query] = page.split("?");
    return `${file}?trip=${encodeURIComponent(SLUG)}${query ? "&" + query : ""}`;
  }

  // Default cost buckets. A trip can override these in data.json via `costCategories`
  // (e.g. drop "fuel" for a trip with no rental car, add "tickets" for a rail trip).
  const DEFAULT_COST_LABELS = {
    transport: "Transport",
    fuel: "Fuel / Parking",
    food: "Food",
    sightseeing: "Sightseeing",
    misc: "Misc",
  };

  const SECTIONS = [
    { key: "index", label: "Overview", href: "index.html" },
    { key: "day", label: "Days", href: "day.html?day=1" },
    { key: "weather", label: "Weather", href: "weather.html" },
    { key: "budget", label: "Budget", href: "budget.html" },
    { key: "expenses", label: "Expenses", href: "expenses.html" },
    { key: "accommodation", label: "Accommodation", href: "accommodation.html" },
    { key: "transport", label: "Transport", href: "transport.html" },
    { key: "activities", label: "Activities", href: "activities.html" },
    { key: "todo", label: "To-do", href: "todo.html" },
    { key: "references", label: "References", href: "references.html" },
  ];

  const PAGE_TITLES = {
    index: null, // the trip's own name is title enough for its landing page
    day: "Day-by-day",
    weather: "Weather",
    budget: "Budget",
    expenses: "Expenses",
    accommodation: "Accommodation",
    transport: "Transport",
    activities: "Activities",
    todo: "To-do",
    references: "References",
  };

  // ---------------------------------------------------------------- helpers

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function multiline(text) {
    if (!text) return "";
    return escapeHtml(text).replace(/\n/g, "<br>");
  }

  /** Placeholder for a section the trip hasn't filled in yet. */
  function placeholder(what) {
    return `<div class="empty-state">No ${escapeHtml(what)} recorded for this trip yet.</div>`;
  }

  function has(list) {
    return Array.isArray(list) && list.length > 0;
  }

  function costLabels(trip) {
    return trip.costCategories || DEFAULT_COST_LABELS;
  }

  /** Money in the traveller's home currency (what everything settles into). */
  function home(amount, trip) {
    if (amount === null || amount === undefined || isNaN(amount)) return "—";
    return TravelSite.formatMoney(amount, trip.homeCurrency || "MYR");
  }

  /** Money in the destination's currency. */
  function local(amount, trip) {
    if (amount === null || amount === undefined || isNaN(amount)) return "—";
    return TravelSite.formatMoney(amount, trip.tripCurrency || trip.homeCurrency || "MYR");
  }

  /**
   * Convert destination currency into home currency.
   * `exchangeRate.rate` is home-currency units per `exchangeRate.per` foreign units,
   * so Japan quotes 3.305 MYR per 100 JPY, while Europe would quote 4.9 MYR per 1 EUR.
   */
  function toHome(amount, trip) {
    const fx = trip.exchangeRate;
    if (!fx || !fx.rate) return null;
    return (amount / (fx.per || 1)) * fx.rate;
  }

  /**
   * A figure in whatever currency it was paid, expressed in home currency. Home
   * and trip currency convert; a third currency (a bus booked in euros on a trip
   * priced in yen) cannot, so it is collected in `unconverted` and said out loud
   * rather than silently counted as zero.
   */
  function convertToHome(amount, currency, trip, unconverted) {
    if (amount == null) return null;
    const homeCur = trip.homeCurrency || "MYR";
    if (!currency || currency === homeCur) return amount;
    if (currency === trip.tripCurrency) {
      const v = toHome(amount, trip);
      if (v != null) return v;
    }
    if (unconverted) unconverted.push(`${currency} ${amount.toLocaleString()}`);
    return null;
  }

  /** Home currency back into the destination's — the inverse of toHome. */
  function toLocal(amountHome, trip) {
    const fx = trip.exchangeRate;
    if (!fx || !fx.rate) return null;
    return (amountHome / fx.rate) * (fx.per || 1);
  }

  /** Both currencies as two table cells, or one cell when no rate is defined. */
  function moneyCells(amountLocal, trip) {
    const converted = toHome(amountLocal, trip);
    const localCell = `<td class="num">${local(amountLocal, trip)}</td>`;
    if (converted === null) return localCell;
    return `${localCell}<td class="num">${home(converted, trip)}</td>`;
  }

  function moneyHeaders(trip) {
    const localHead = `<th class="num">${escapeHtml(trip.tripCurrency || "Cost")}</th>`;
    if (!trip.exchangeRate || !trip.exchangeRate.rate) return localHead;
    return `${localHead}<th class="num">${escapeHtml(trip.homeCurrency || "Home")}</th>`;
  }

  /** Sum every cost bucket across one day's activities. */
  function dayCosts(day) {
    const totals = {};
    let sum = 0;
    (day.items || []).forEach((it) => {
      Object.entries(it.costs || {}).forEach(([k, v]) => {
        totals[k] = (totals[k] || 0) + v;
        sum += v;
      });
    });
    return { totals, sum };
  }

  function cityName(value) {
    return (value || "").replace(/\n/g, " ");
  }

  /**
   * Recommended check-in time — how the trip home page answers "when do I need to
   * leave for the airport". Explicit `checkInTime` in data.json always wins; otherwise
   * it is derived by backing off `checkInLeadHours` (default 3) from departure.
   * Returns the clock time plus a day offset, since an early departure can push
   * check-in into the previous evening.
   */
  function checkIn(flight, defaultLeadHours = 3) {
    if (flight.checkInTime) return { time: flight.checkInTime, dayOffset: 0, derived: false };
    if (!flight.departTime) return null;

    const [h, m] = flight.departTime.split(":").map(Number);
    if (isNaN(h) || isNaN(m)) return null;

    const lead = flight.checkInLeadHours != null ? flight.checkInLeadHours : defaultLeadHours;
    let minutes = h * 60 + m - Math.round(lead * 60);
    let dayOffset = 0;
    while (minutes < 0) {
      minutes += 24 * 60;
      dayOffset -= 1;
    }
    const hh = String(Math.floor(minutes / 60)).padStart(2, "0");
    const mm = String(minutes % 60).padStart(2, "0");
    return { time: `${hh}:${mm}`, dayOffset, derived: true };
  }

  /**
   * Google Maps links. These use the public URL scheme, which needs no API key and
   * no billing — Maps itself works out the live route, time and tolls when opened.
   * Predicting duration or cost *inside* this page would need the Directions API,
   * whose key cannot be kept secret in a public static site, so stored estimates
   * (travel.duration / travel.cost) are shown as-is and the link covers the rest.
   */
  function mapsDirections(from, to, mode) {
    const params = new URLSearchParams({ api: "1", origin: from, destination: to });
    if (mode) params.set("travelmode", mode);
    return `https://www.google.com/maps/dir/?${params.toString()}`;
  }

  function mapsSearch(query) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
  }

  /**
   * A stay's name linked to Maps. The address is searched alongside the name when
   * there is one, since a property name on its own is often ambiguous. Shared by
   * the accommodation page and the overview's "Staying in" column so both resolve
   * a hotel the same way.
   */
  function hotelLink(stay) {
    if (!stay || !stay.name) return "";
    const query = stay.address ? `${stay.name}, ${stay.address}` : stay.name;
    return `<a href="${mapsSearch(query)}" target="_blank" rel="noopener noreferrer">${escapeHtml(
      stay.name
    )}</a>`;
  }

  /**
   * Directions through intermediate stops.
   *
   * Google Maps cannot route transit *with* waypoints — asking for both returns
   * "could not calculate transit directions". For a train or bus route the
   * interchanges are the plan's suggestion anyway, so we pass the two ends and
   * let Maps work out the live connection; the written line still names the
   * intended lines.
   */
  function mapsRoute(stops, mode, region) {
    const q = (s) => (region && !s.toLowerCase().includes(region.toLowerCase()) ? `${s}, ${region}` : s);
    const params = new URLSearchParams({
      api: "1",
      origin: q(stops[0]),
      destination: q(stops[stops.length - 1]),
    });
    const via = mode === "transit" ? [] : stops.slice(1, -1);
    if (via.length) params.set("waypoints", via.map(q).join("|"));
    if (mode) params.set("travelmode", mode);
    return `https://www.google.com/maps/dir/?${params.toString()}`;
  }

  // "Haneda -(Tokyo Monorail)> Hamamatsuchō Station -(Walk - 15 mins)> Hotel (500JPY)"
  const ROUTE_STEP = /\s*-\(([^)]*)\)>\s*/;

  /**
   * Pick a travel mode from the leg descriptions the route names. Checked in
   * priority order: a route that mixes a train with a walk to the station is a
   * transit route, while one that mixes a ropeway with a hike is best walked —
   * Google cannot route an aerial ropeway at all.
   */
  function routeMode(modes) {
    const all = modes.join(" ").toLowerCase();
    if (/\b(line|train|monorail|subway|metro|shinkansen|bus|ferry|tram)\b/.test(all)) return "transit";
    if (/\b(drive|driving|car|taxi)\b/.test(all)) return "driving";
    if (/\b(walk|hike|hiking|trek|trekking|foot)/.test(all)) return "walking";
    if (/\b(ropeway|cable ?car|gondola|funicular|lift)\b/.test(all)) return "transit";
    return null;
  }

  // Words a plan uses for "the place we are staying" rather than naming it.
  const STAY_WORD = /^(hotel|airbnb|hostel|ryokan|guest ?house|pension|apartment|accommodation|the hotel)$/i;

  // A plan says "Store" or "Restaurant" for the venue its own title already named.
  const VENUE_WORD = /^(store|shop|restaurant|cafe|café|venue|the store)$/i;

  /**
   * Which stay "Hotel" means at a given moment.
   *
   * On a moving day both are in play: the one being checked out of that morning and
   * the one being checked into that evening. Anything before the new place opens for
   * check-in still refers to the old one.
   */
  function stayAt(trip, day, time, arrivingPreferred) {
    const stays = trip.accommodation || [];
    const arriving = stays.find((a) => a.checkIn === day.date);
    const leaving = stays.find((a) => a.checkOut === day.date);
    // Heading *to* the hotel means tonight's, whatever the hour.
    if (arrivingPreferred && arriving) return arriving;
    if (arriving && leaving && time && arriving.checkInFrom && time < arriving.checkInFrom) {
      return leaving;
    }
    return arriving || leaving || stayOn(day.date, stays);
  }

  /** The place an activity's own wording names — "Dinner at Ichiran Ramen". */
  function venueFrom(proseLines) {
    for (const line of proseLines) {
      // Take the rest of the line and let cleanPlace find the sentence end, so
      // "at Mt. Otakamori" is not cut short at the abbreviation.
      const m = /\b(?:at|@)\s+(.+)$/i.exec(line);
      if (m) return cleanPlace(m[1]);
    }
    return null;
  }

  /**
   * Trim a place name out of the surrounding sentence.
   *
   * Drops a trailing "via …", anything after a sentence break, and a closing
   * bracket that holds opening hours or a price rather than a location — so
   * "Explore Aizu Bukeyashiki Museum (8.30am - 5pm, 850JPY)" keeps the museum but
   * "Hotel (Kinugawa Onsen)" keeps its town.
   */
  const ABBREVIATION = /(?:Mt|St|Jr|Sr|Dr|Ave|Rd|No)$/i;

  function cleanPlace(text) {
    let s = String(text || "");

    // Cut at the first sentence break. A full stop inside "Mt. Otakamori" or
    // "8.30am" is not one, or the place would come out as "Mt".
    for (let i = 0; i < s.length; i += 1) {
      if (s[i] !== ".") continue;
      if (i + 1 < s.length && !/\s/.test(s[i + 1])) continue;
      if (ABBREVIATION.test(s.slice(0, i).split(/[\s(]/).pop())) continue;
      s = s.slice(0, i);
      break;
    }

    s = s.replace(/\s+via\s+.*$/i, "");
    s = s.replace(/\s*\(([^)]*)\)\s*$/, (m, inner) =>
      /\d|jpy|yen|am\b|pm\b|free|alternative/i.test(inner) ? "" : m
    );
    return s.replace(/[\s,.;:?!-]+$/, "").trim();
  }

  // "Travel to Kitakata", "Explore Matsushima" — an activity that states where it is.
  const GOES_TO = /^\s*(?:travel|drive|head|go|walk|move)\s+(?:back\s+)?to\s+(.+)$/i;
  const HAPPENS_AT = /^\s*(?:explore|hike|hiking|trekking|visit|check[- ]?in(?:\s+at)?)\s+(.+)$/i;
  // Being somewhere at the start or end of a day means being at the accommodation.
  const AT_THE_STAY = /^\s*(?:wake up|sleep|breakfast|check[- ]?out|collect luggage|rest)\b/i;

  /**
   * Where an activity leaves the traveller.
   *
   * Used to infer the start of a journey the plan did not spell out: the previous
   * activity says where you are. Returns null rather than a guess when the wording
   * names no place — a wrong direction link is worse than none.
   */
  function placeOf(text, trip, day, time) {
    for (const line of String(text || "").split("\n")) {
      if (ROUTE_STEP.test(line)) continue;
      const goes = GOES_TO.exec(line);
      if (goes) return cleanPlace(goes[1]);
      const at = HAPPENS_AT.exec(line);
      if (at) return cleanPlace(at[1]);
      const venue = venueFrom([line]);
      if (venue) return venue;
      if (AT_THE_STAY.test(line)) {
        const stay = stayAt(trip, day, time);
        if (stay) return stay.address || stay.name;
      }
    }
    return null;
  }

  /**
   * Resolve a route stop to what to show and what to send Google.
   *
   * A stay word becomes the property in use at that hour; a venue word becomes the
   * place the activity named; an airport named loosely ("Haneda") becomes the airport
   * as the flight booking records it, terminal included when the voucher gave one.
   * The label stays readable while the query is precise.
   */
  function resolveStop(stop, trip, day, ctx) {
    // "Hotel", or a longer phrase like "Hotel (Kinugawa Onsen) - K's House Nikko".
    if (day && (STAY_WORD.test(stop) || /^hotel\b/i.test(stop))) {
      const stay = stayAt(trip, day, ctx && ctx.time, ctx && ctx.arriving);
      if (stay) return { label: stay.name || stop, query: stay.address || stay.name || stop };
    }

    if (VENUE_WORD.test(stop) && ctx && ctx.venue) {
      return { label: ctx.venue, query: ctx.venue };
    }

    // Match an airport on its own name or code — never on the city, or "Tokyo
    // Station" would be mistaken for Tokyo Haneda.
    const hay = stop.toLowerCase();
    for (const f of trip.flights || []) {
      for (const [port, terminal] of [[f.from, f.fromTerminal], [f.to, f.toTerminal]]) {
        if (!port) continue;
        const code = (/\(([A-Z]{3})\)/.exec(port) || [])[1];
        const name = port.replace(/\s*\([^)]*\)\s*$/, "").split(/\s+/).pop();
        const hit =
          (code && new RegExp(`\\b${code}\\b`, "i").test(stop)) ||
          (name && name.length > 3 && hay.includes(name.toLowerCase()));
        if (hit) {
          const full = terminal ? `${port} ${terminal}` : port;
          return { label: full, query: full };
        }
      }
    }
    return { label: stop, query: stop };
  }

  /**
   * Collapse an activity's route lines into one summary per journey.
   *
   * The written options all run between the same two points and mostly restate
   * what Maps returns live, so the page shows "A to B" with a link and keeps the
   * original wording on hover.
   */
  function activityRoutes(text, trip, day, time, earlier) {
    const lines = String(text || "").split("\n");
    const plain = lines.filter((l) => !ROUTE_STEP.test(l));
    // You set off from wherever the day last left you, and arrive at the place this
    // activity names — so an unnamed origin looks back, a destination does not.
    // Some activities ("Lunch (Ita Soba)") name nowhere, so keep looking back.
    const before = Array.isArray(earlier) ? earlier : earlier ? [earlier] : [];
    const lastKnownPlace = () => {
      for (const t of before) {
        const p = placeOf(t, trip, day, time);
        if (p) return p;
      }
      return null;
    };

    const venue = venueFrom(plain);
    const ctx = { time, venue, originVenue: lastKnownPlace() || venue };
    const routes = [];
    const byKey = new Map();

    lines.forEach((line) => {
      if (!ROUTE_STEP.test(line)) return;
      let body = line.replace(/^\s*\d+[.)]\s*/, "");
      const cost = /\s*(\([^()]*\))\s*$/.exec(body);
      if (cost && !ROUTE_STEP.test(cost[1])) body = body.slice(0, cost.index);

      const parts = body.split(ROUTE_STEP);
      const stops = parts.filter((_, i) => i % 2 === 0).map((s) => s.trim()).filter(Boolean);
      const modes = parts.filter((_, i) => i % 2 === 1).map((s) => s.trim());
      if (stops.length < 2) return;

      const from = resolveStop(stops[0], trip, day, { ...ctx, venue: ctx.originVenue });
      const to = resolveStop(stops[stops.length - 1], trip, day, ctx);
      const key = `${from.query}|${to.query}`;
      if (byKey.has(key)) {
        byKey.get(key).detail.push(line.trim());
        return;
      }
      const route = {
        from,
        to,
        url: mapsRoute(
          [from.query, ...stops.slice(1, -1), to.query],
          routeMode(modes),
          trip.destination
        ),
        detail: [line.trim()],
      };
      byKey.set(key, route);
      routes.push(route);
    });

    // No legs written out, but the activity says where it is going — a self-drive
    // plan mostly reads "Travel to Kitakata". Take the destination from its own
    // wording and the start from the previous activity, and link that.
    if (!routes.length) {
      const goes = plain.map((l) => GOES_TO.exec(l)).find(Boolean);
      const origin = lastKnownPlace();
      if (goes && origin) {
        const from = resolveStop(origin, trip, day, ctx);
        const to = resolveStop(cleanPlace(goes[1]), trip, day, { ...ctx, arriving: true });
        if (from.query && to.query && from.query.toLowerCase() !== to.query.toLowerCase()) {
          routes.push({
            from,
            to,
            url: mapsRoute([from.query, to.query], trip.defaultTravelMode || null, trip.destination),
            detail: [],
            inferred: true,
          });
        }
      }
    }

    return { plain, routes };
  }

  /** Activity text, with its travel legs collapsed into linked "A to B" summaries. */
  function activityHtml(text, trip, day, time, earlier) {
    if (!text) return "";
    const { plain, routes } = activityRoutes(text, trip, day, time, earlier);

    const prose = plain.map((l) => escapeHtml(l)).join("<br>");
    const legs = routes
      .map(
        (r) => `<div class="route-line" title="${escapeHtml(r.detail.join("\n"))}">
          <span class="route-ends">${escapeHtml(r.from.label)} to ${escapeHtml(r.to.label)}</span>
          <a href="${r.url}" target="_blank" rel="noopener noreferrer" class="travel-link">Directions ↗</a>
        </div>`
      )
      .join("");

    return prose + legs;
  }

  /** A "Tokyo to Kinugawa Onsen" style route string, split into its two ends. */
  function splitRoute(route) {
    const m = /^(.*?)\s+to\s+(.*)$/i.exec(route || "");
    if (!m) return null;
    const to = m[2].replace(/,?\s*and back$/i, "").trim();
    return to ? { from: m[1].trim(), to } : null;
  }

  /** Travel details attached to one activity, with a directions link. */
  function travelChip(travel, trip) {
    if (!travel || (!travel.from && !travel.to)) return "";
    const mode = travel.mode || (trip.transport && trip.transport.defaultMode) || "driving";
    const bits = [];
    if (travel.duration) bits.push(escapeHtml(travel.duration));
    if (travel.distance) bits.push(escapeHtml(travel.distance));
    if (travel.cost != null) bits.push(local(travel.cost, trip));

    const url =
      travel.from && travel.to ? mapsDirections(travel.from, travel.to, mode) : mapsSearch(travel.to || travel.from);

    return `<div class="travel-chip">
      <span class="travel-route">${escapeHtml(travel.from || "")}${
      travel.from && travel.to ? " → " : ""
    }${escapeHtml(travel.to || "")}</span>
      ${bits.length ? `<span class="travel-meta">${bits.join(" · ")}</span>` : ""}
      <a href="${url}" target="_blank" rel="noopener noreferrer" class="travel-link">Directions ↗</a>
    </div>`;
  }

  /** "13 Oct 2023 (Fri)" — the trip's canonical date format. */
  function longDate(iso) {
    if (!iso) return "";
    const date = TravelSite.formatDate(iso, { day: "numeric", month: "short", year: "numeric" });
    const weekday = TravelSite.formatDate(iso, { weekday: "short" });
    return `${date} (${weekday})`;
  }

  // ---------------------------------------------------------------- renderers

  function indexHtml(trip) {
    const stays = trip.accommodation || [];
    const nights = stays.reduce((s, a) => s + (a.nights || 0), 0);
    const flights = trip.flights || [];
    const short = (iso) => TravelSite.formatDate(iso, { day: "2-digit", month: "short", year: "numeric" });

    const facts = [
      { label: "Days", value: (trip.days || []).length || (trip.summary && trip.summary.totalDays) || "—" },
      // "Nights", not "Nights booked" — the stays list is the plan, and on a trip
      // still being planned none of them are booked yet.
      stays.length ? { label: "Nights", value: nights } : null,
    ].filter(Boolean);

    // The home page states the shape of the trip; the full flight cards — terminals,
    // check-in, notes and tickets — live on the transport page with the rest of the
    // booking detail, so a flight is described in one place.
    const flightSection = flights.length
      ? `<h2>Flights</h2>
         <div class="table-wrap">
           <table>
             <thead><tr><th>Flight</th><th>Route</th><th>Date</th><th>Departs</th><th>Arrives</th></tr></thead>
             <tbody>${flights
               .map(
                 (f) => `<tr>
                   <td><strong>${escapeHtml(f.type || "Flight")}</strong>${
                   f.flightNo ? ` <span class="stay-refs">${escapeHtml(f.flightNo)}</span>` : ""
                 }</td>
                   <td>${escapeHtml(f.from || "")} → ${escapeHtml(f.to || "")}</td>
                   <td>${short(f.date)}</td>
                   <td>${escapeHtml(f.departTime || "—")}</td>
                   <td>${escapeHtml(f.arriveTime || "—")}${
                   // A red-eye lands on the date after the one in the Date column.
                   f.arrivesNextDay ? ` <span class="stay-refs">(+1 day)</span>` : ""
                 }</td>
                 </tr>`
               )
               .join("")}</tbody>
           </table>
         </div>
         <p class="section-note">Terminals, check-in times, tickets and notes are on the
           <a href="${go("transport.html")}">transport page</a>.</p>`
      : "";

    const hotelSection = stays.length
      ? `<h2>Hotels</h2>
         <div class="table-wrap">
           <table>
             <thead><tr><th>Location</th><th>Hotel</th><th>Check-in</th><th>Check-out</th><th class="num">Nights</th></tr></thead>
             <tbody>${stays
               .map(
                 (a) => `<tr>
                   <td><strong>${escapeHtml(a.city || "")}</strong></td>
                   <td>${escapeHtml(a.name || "")}</td>
                   <td>${short(a.checkIn)}</td>
                   <td>${short(a.checkOut)}</td>
                   <td class="num">${a.nights || "—"}</td>
                 </tr>`
               )
               .join("")}</tbody>
             <tfoot><tr><td colspan="4">Total</td><td class="num">${nights}</td></tr></tfoot>
           </table>
         </div>
         <p class="section-note">Rates and per-person splits are on the
           <a href="${go("accommodation.html")}">accommodation page</a>.</p>`
      : "";

    return `
      <h1>${trip.emoji ? trip.emoji + " " : ""}${escapeHtml(trip.title)}</h1>
      <p class="subtitle">${longDate(trip.startDate)} – ${longDate(trip.endDate)}</p>

      <div class="fact-grid">
        ${facts
          .map((f) => `<div class="fact"><div class="label">${f.label}</div><div class="value">${f.value}</div></div>`)
          .join("")}
      </div>

      <div class="quick-links">
        ${SECTIONS.filter((s) => s.key !== "index")
          .map((s) => `<a href="${go(s.href)}">${s.label}</a>`)
          .join("")}
      </div>

      ${flightSection}
      ${hotelSection}
      ${trip.transport && trip.transport.mode ? `<h2>Getting around</h2><p>${escapeHtml(trip.transport.mode)}</p>` : ""}
      ${trip.notes ? `<h2>Notes</h2><p>${multiline(trip.notes)}</p>` : ""}

      ${peopleHtml(trip)}
      ${overviewHtml(trip, true)}
      ${trailHtml()}

      ${
        has(trip.days)
          ? `<h2>Jump to a day</h2>
             <div class="day-grid">${trip.days
               .map(
                 (d) =>
                   `<a href="${go(`day.html?day=${d.day}`)}"><span class="day-grid-n">Day ${d.day}</span><span class="day-grid-city">${escapeHtml(
                     cityName(d.city).split(" (")[0]
                   )}</span></a>`
               )
               .join("")}</div>`
          : ""
      }`;
  }

  // The trip's landing page and its day-by-day itinerary are one page: both say
  // what the trip is at a glance. It carries the itinerary's editable remarks, so
  // it needs the notes wiring the standalone overview page used to do.
  function renderIndex(trip) {
    const redraw = () => {
      const main = document.getElementById("main");
      if (main) main.innerHTML = indexHtml(trip);
    };
    setupStayNotes(trip, redraw);
    setupTrail(trip, redraw);
    setupPeople(trip, redraw);
    setTimeout(() => {
      const main = document.getElementById("main");
      if (main && !main.dataset.stayNotesWired) {
        main.dataset.stayNotesWired = "1";
        wireStayNotes(main);
        wirePeople(main);
      }
    }, 0);
    return indexHtml(trip);
  }

  /**
   * How far back a stand-in figure was borrowed from, in words.
   *
   * Normally "last year", but a trip more than a year out has no last year to
   * borrow from — planning Oct 2027 in Aug 2026, Oct 2026 has not happened
   * either, so the figures come from Oct 2025. Calling those "last year" would be
   * untrue, and the whole point of the tag is that it is honest about its source.
   */
  function historicalGap(forDate, basisDate) {
    if (!forDate || !basisDate) return "last year";
    const years = Number(forDate.slice(0, 4)) - Number(basisDate.slice(0, 4));
    return years > 1 ? `${years} years ago` : "last year";
  }

  /** The stay covering a given night: check-in on or before it, check-out after it. */
  function stayOn(isoDate, stays) {
    return (stays || []).find((a) => a.checkIn && a.checkOut && a.checkIn <= isoDate && isoDate < a.checkOut);
  }

  /**
   * Temperatures are stored as [{location, min, max, note}] in Celsius and render
   * as "City: 18 to 25 °C". "to" rather than a dash keeps a sub-zero low readable
   * ("Zao Onsen: -1 to 12 °C").
   */
  function temperatureLines(list) {
    if (!has(list)) return [];
    return list.map((t) => {
      const place = t.location ? `${escapeHtml(t.location)}: ` : "";
      if (t.min === null || t.max === null) {
        return `${place}${escapeHtml(t.note || "—")}`;
      }
      return `${place}${t.min} to ${t.max} °C`;
    });
  }

  // WMO weather codes, in the wording a traveller would use. Mirrors the table in
  // tools/fetch_weather.py so a live refresh reads the same as the baked-in data.
  const WMO = {
    0: "Clear", 1: "Mainly clear", 2: "Partly cloudy", 3: "Overcast",
    45: "Fog", 48: "Freezing fog",
    51: "Light drizzle", 53: "Drizzle", 55: "Heavy drizzle",
    56: "Freezing drizzle", 57: "Freezing drizzle",
    61: "Light rain", 63: "Rain", 65: "Heavy rain",
    66: "Freezing rain", 67: "Freezing rain",
    71: "Light snow", 73: "Snow", 75: "Heavy snow", 77: "Snow grains",
    80: "Light showers", 81: "Showers", 82: "Heavy showers",
    85: "Snow showers", 86: "Heavy snow showers",
    95: "Thunderstorm", 96: "Thunderstorm with hail", 99: "Thunderstorm with hail",
  };

  const DAILY_FIELDS =
    "weathercode,temperature_2m_max,temperature_2m_min," +
    "apparent_temperature_max,apparent_temperature_min,windspeed_10m_max,sunrise,sunset";

  function weatherCoords(trip, location) {
    return (trip.weatherPlaces || {})[location] || null;
  }

  /**
   * The forecast page a place name opens.
   *
   * A trip can pin an explicit URL per place in `weatherLinks` — that's how a
   * country's own service is used (Japan links to tenki.jp, which addresses by
   * prefecture area code, not coordinates). With no explicit link, a point-exact
   * page is built on yr.no from the stored coordinates — fast, ad-free, and it
   * works anywhere. Null when a place has neither, so its name shows unlinked.
   */
  function forecastPageLink(trip, location) {
    const explicit = (trip.weatherLinks || {})[location];
    if (explicit) return explicit;
    const coords = weatherCoords(trip, location);
    return coords ? `https://www.yr.no/en/forecast/daily-table/${coords.lat},${coords.lon}` : null;
  }

  // A refresh writes into localStorage, since a static page can't save back to
  // data.json. Keyed by trip slug; each value is {fetchedAt, byKey:{"place|date":{…}}}.
  function weatherCacheKey(trip) {
    return `weather:${trip.slug || trip.title || "trip"}`;
  }
  function readWeatherCache(trip) {
    try {
      return JSON.parse(localStorage.getItem(weatherCacheKey(trip))) || { byKey: {} };
    } catch (e) {
      return { byKey: {} };
    }
  }
  function writeWeatherCache(trip, cache) {
    try {
      localStorage.setItem(weatherCacheKey(trip), JSON.stringify(cache));
    } catch (e) {
      /* private mode or quota — the page still works from the baked data */
    }
  }

  /** Overlay any refreshed forecast held for this place and date onto the entry. */
  function withFreshWeather(trip, entry, date, cache) {
    const fresh = cache.byKey[`${entry.location}|${date}`];
    return fresh ? { ...entry, ...fresh } : entry;
  }

  /**
   * Re-fetch the forecast for every place in the trip and cache it. Runs in the
   * browser against Open-Meteo, which sends `Access-Control-Allow-Origin: *`, so no
   * key and no proxy are needed — the forecast endpoint for dates from today on, the
   * archive for dates already past.
   *
   * All places go in one request (Open-Meteo takes comma-separated coordinates and
   * returns an array in the same order): one round-trip per source rather than a
   * dozen, which also sidesteps the rate limit that dropped places when they were
   * fetched in parallel.
   *
   * Dates split by source the same way the offline tool does: archive for the past,
   * forecast for the next ~16 days, and — for anything further out, where no forecast
   * exists yet — the same dates a year ago, flagged as a stand-in.
   */
  const ARCHIVE_URL = "https://archive-api.open-meteo.com/v1/archive";
  const FORECAST_URL = "https://api.open-meteo.com/v1/forecast";

  function shiftYearIso(iso, delta) {
    const [y, m, d] = iso.split("-").map(Number);
    const date = new Date(Date.UTC(y + delta, m - 1, d));
    // Roll 29 Feb back to the 28th in a non-leap year.
    if (date.getUTCMonth() !== m - 1) date.setUTCDate(0);
    return date.toISOString().slice(0, 10);
  }

  async function refreshWeather(trip) {
    const names = Object.keys(trip.weatherPlaces || {});
    const days = trip.days || [];
    if (!names.length || !days.length) return { updated: 0 };

    const tz = trip.weatherTimezone || "auto";
    const lats = names.map((n) => trip.weatherPlaces[n].lat).join(",");
    const lons = names.map((n) => trip.weatherPlaces[n].lon).join(",");
    const today = new Date().toISOString().slice(0, 10);
    const horizon = (() => {
      const h = new Date();
      h.setUTCDate(h.getUTCDate() + 15);
      return h.toISOString().slice(0, 10);
    })();

    const wanted = [...new Set(days.map((d) => d.date))].sort();
    const past = wanted.filter((d) => d < today);
    const near = wanted.filter((d) => d >= today && d <= horizon);
    const far = wanted.filter((d) => d > horizon);

    const cache = readWeatherCache(trip);
    let updated = 0;

    // How many years to step back before the range is one the archive holds.
    // Usually one, but a trip more than a year out has no last year to borrow
    // from either — planning Oct 2027 in Aug 2026, Oct 2026 has not happened —
    // so step back until the range is genuinely past. Mirrors
    // years_back_to_archive() in tools/fetch_weather.py; the two must agree, or a
    // Refresh would silently disagree with the figures baked into data.json.
    function yearsBackToArchive(isoEnd) {
      const cutoff = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10);
      for (let delta = -1; delta >= -10; delta -= 1) {
        if (shiftYearIso(isoEnd, delta) < cutoff) return delta;
      }
      return -1;
    }

    // Fetch one contiguous range from one endpoint and store each day. Historical
    // rows are mapped forward onto the trip's own dates and keep the date they
    // actually came from in `basisDate`.
    async function pull(base, s, e, { historical = false, histShift = 1 } = {}) {
      const res = await fetch(
        `${base}?latitude=${lats}&longitude=${lons}` +
          `&start_date=${s}&end_date=${e}` +
          `&daily=${DAILY_FIELDS}&timezone=${encodeURIComponent(tz)}`
      );
      if (!res.ok) return; // 400 beyond horizon etc. — leave the baked data
      const results = await res.json();
      (Array.isArray(results) ? results : [results]).forEach((r, idx) => {
        const name = names[idx];
        const d = r.daily;
        (d.time || []).forEach((date, i) => {
          if (d.temperature_2m_max[i] === null) return;
          const key = historical ? shiftYearIso(date, histShift) : date;
          cache.byKey[`${name}|${key}`] = {
            min: Math.round(d.temperature_2m_min[i] * 10) / 10,
            max: Math.round(d.temperature_2m_max[i] * 10) / 10,
            feelsMin: Math.round(d.apparent_temperature_min[i] * 10) / 10,
            feelsMax: Math.round(d.apparent_temperature_max[i] * 10) / 10,
            condition: WMO[d.weathercode[i]] || `code ${d.weathercode[i]}`,
            wind: Math.round(d.windspeed_10m_max[i] * 10) / 10,
            sunrise: d.sunrise[i].slice(11, 16),
            sunset: d.sunset[i].slice(11, 16),
            note: null,
            ...(historical ? { basis: "historical", basisDate: date } : { basis: null, basisDate: null }),
          };
          updated += 1;
        });
      });
    }

    if (past.length) await pull(ARCHIVE_URL, past[0], past[past.length - 1]);
    if (near.length) await pull(FORECAST_URL, near[0], near[near.length - 1]);
    if (far.length) {
      const delta = yearsBackToArchive(far[far.length - 1]);
      await pull(ARCHIVE_URL, shiftYearIso(far[0], delta), shiftYearIso(far[far.length - 1], delta), {
        historical: true,
        histShift: -delta,
      });
    }

    cache.fetchedAt = new Date().toISOString();
    writeWeatherCache(trip, cache);
    return { updated };
  }

  function overviewHtml(trip, embedded) {
    const heading = embedded
      ? `<h2>Day by day</h2>`
      : `<h1>High-level itinerary</h1>
         <p class="subtitle">The whole trip at a glance — click a day for the detailed plan.</p>`;
    if (!has(trip.overview)) return `${heading}${placeholder("itinerary")}`;

    const SLOTS = [
      { key: "morning", label: "Morning", cls: "slot-morning" },
      { key: "afternoon", label: "Afternoon", cls: "slot-afternoon" },
      { key: "evening", label: "Evening", cls: "slot-evening" },
    ];

    const rows = trip.overview
      .map((o) => {
        const stay = stayOn(o.date, trip.accommodation);
        const location = stay ? stay.city : cityName(o.city);
        const temps = temperatureLines(o.temperature);
        // One remarks row per day, private like every other note: it exists only
        // when signed in, so a signed-out visitor sees no remarks at all. Signed
        // in it is always there, since a day with nothing written yet would
        // otherwise offer nowhere to write it.
        const noteKey = dayNoteKey(o);
        const signedIn = stayNotesState.signedIn && !stayNotesState.denied;
        const noteText = stayNotesMap()[noteKey];
        const span = 3 + (signedIn ? 1 : 0);

        // The column answers "where do I sleep tonight", so it follows the stay
        // whenever one covers the date — the day's own `city` is where the day is
        // *spent*, which on a day trip is somewhere else entirely. A stay with no
        // name yet still knows its town, so an unbooked trip gets the right answer
        // here rather than falling back to wherever the day went.
        const stayingIn = `
          ${stay
            ? `${escapeHtml(location)}${
                stay.name ? `<span class="stay-hotel">${hotelLink(stay)}</span>` : ""
              }`
            : escapeHtml(cityName(o.city))}
          ${
            temps.length
              ? `<div class="stay-temp"><span class="stay-temp-label">Temperature:</span>
                   ${temps.map((t) => `<span class="stay-temp-val">${t}</span>`).join("")}</div>`
              : ""
          }`;

        const slotRows = SLOTS.map((slot, i) => {
          const lead =
            i === 0
              ? `<td rowspan="${span}" class="ov-day">
                   <a href="${go(`day.html?day=${o.day}`)}"><strong>Day ${o.day}</strong></a><br>
                   <span class="ov-date">${TravelSite.formatDate(o.date, {
                     day: "2-digit",
                     month: "short",
                     year: "numeric",
                   })}<br>${escapeHtml(o.weekday || "")}</span>
                 </td>
                 <td rowspan="${span}" class="ov-stay">${stayingIn}</td>`
              : "";
          return `<tr class="${slot.cls}${i === 0 ? " ov-day-start" : ""}">
            ${lead}
            <td class="ov-slot">${slot.label}</td>
            <td class="ov-activity">${multiline(o[slot.key])}</td>
          </tr>`;
        }).join("");

        const noteRow = signedIn
          ? `<tr class="ov-note-row">
               <td colspan="2">
                 <div class="stay-note ov-note-edit" data-stay-key="${escapeHtml(
                   noteKey
                 )}" data-stay-label="Day ${o.day}">
                   <span class="ov-note-label">Remarks</span>
                   <span class="stay-note-text">${
                     noteText
                       ? multiline(noteText)
                       : `<span class="attach-empty">No remarks yet.</span>`
                   }</span>
                   <button type="button" class="todo-edit-btn" data-stay-note-edit>Edit</button>
                 </div>
               </td>
             </tr>`
          : "";

        return slotRows + noteRow;
      })
      .join("");

    return `
      ${heading}
      <div class="table-wrap">
        <table class="overview-table">
          <thead><tr>
            <th>Day</th><th>Staying in</th>
            <th colspan="2">Activity</th>
          </tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>`;
  }

  /** The panel for one day: heading, pager, plan and costs. */
  function dayPanel(trip, day) {
    const idx = trip.days.indexOf(day);
    const prev = trip.days[idx - 1];
    const next = trip.days[idx + 1];
    const { totals, sum } = dayCosts(day);
    const labels = costLabels(trip);

    // The first and last days simply have no previous or next — an empty slot keeps
    // "All days" centred without leaving a dead button behind.
    const pager = `
      <div class="day-pager">
        <div class="pager-slot">${
          prev ? `<a href="${go(`day.html?day=${prev.day}`)}" data-day="${prev.day}">← Day ${prev.day}</a>` : ""
        }</div>
        <a href="${go("index.html")}">All days</a>
        <div class="pager-slot end">${
          next ? `<a href="${go(`day.html?day=${next.day}`)}" data-day="${next.day}">Day ${next.day} →</a>` : ""
        }</div>
      </div>`;

    const planRows = has(day.items)
      ? day.items
          .map(
            (it, i) => `
        <tr>
          <td class="plan-time">${escapeHtml(it.time || "")}</td>
          <td class="plan-activity">
            <div class="timeline-activity">${activityHtml(
              it.activity,
              trip,
              day,
              it.time,
              day.items.slice(0, i).map((p) => p.activity).reverse()
            )}</div>
            ${it.remarks ? `<div class="timeline-meta">${multiline(it.remarks)}</div>` : ""}
            ${travelChip(it.travel, trip)}
            ${
              Object.keys(it.costs || {}).length
                ? `<div class="cost-tags">${Object.entries(it.costs)
                    .map(
                      ([k, v]) =>
                        `<span class="cost-tag">${escapeHtml(labels[k] || k)}: ${local(v, trip)}</span>`
                    )
                    .join("")}</div>`
                : ""
            }
          </td>
        </tr>`
          )
          .join("")
      : "";

    const costRows = Object.entries(totals)
      .map(([k, v]) => `<tr><td>${escapeHtml(labels[k] || k)}</td>${moneyCells(v, trip)}</tr>`)
      .join("");

    // One row per place the day passes through. A planner only ever has a forecast,
    // so there is a single set of figures rather than a comparison. Rainfall totals
    // are left out — "Light rain" or "Rain" is what a plan turns on. Any forecast
    // pulled by the Refresh button (held in localStorage) is overlaid here.
    const cache = readWeatherCache(trip);
    const entries = (day.temperature || []).map((t) => withFreshWeather(trip, t, day.date, cache));
    const anyDetail = entries.some((t) => t.condition || t.wind || t.sunrise);
    const anyHistorical = entries.some((t) => t.basis === "historical");
    const canRefresh = Object.keys(trip.weatherPlaces || {}).length > 0;

    const weatherRows = entries
      .map((t) => {
        // A forecast this far out doesn't exist yet, so the same date in the most
        // recent year the archive covers stands in — flagged with how far back it
        // came from, and never passed off as a forecast.
        const lastYear =
          t.basis === "historical"
            ? `<span class="weather-note weather-lastyear">${historicalGap(day.date, t.basisDate)}${
                t.basisDate
                  ? ` · ${TravelSite.formatDate(t.basisDate, { day: "2-digit", month: "short", year: "numeric" })}`
                  : ""
              }</span>`
            : "";
        const range =
          t.min === null || t.min === undefined || t.max === null || t.max === undefined
            ? `<span class="weather-note">${escapeHtml(t.note || "—")}</span>`
            : `${t.min} to ${t.max} °C${
                t.feelsMin !== undefined && t.feelsMin !== null
                  ? `<span class="weather-note">feels ${t.feelsMin} to ${t.feelsMax}</span>`
                  : ""
              }${lastYear}`;
        const purl = t.location ? forecastPageLink(trip, t.location) : null;
        const place = !t.location
          ? "—"
          : purl
          ? `<a href="${purl}" target="_blank" rel="noopener noreferrer">${escapeHtml(t.location)}</a>`
          : escapeHtml(t.location);
        return `<tr${t.basis === "historical" ? ' class="is-historical"' : ""}>
          <td>${place}</td>
          <td>${range}</td>
          ${
            anyDetail
              ? `<td>${t.condition ? escapeHtml(t.condition) : "—"}</td>
                 <td class="num">${t.wind ? `${t.wind} km/h` : "—"}</td>
                 <td class="weather-note">${
                   t.sunrise ? `${escapeHtml(t.sunrise)}–${escapeHtml(t.sunset)}` : "—"
                 }</td>`
              : ""
          }
        </tr>`;
      })
      .join("");

    // The later of the baked-in fetch date and any browser Refresh — string
    // compare works on ISO dates.
    const updatedIso = [cache.fetchedAt && cache.fetchedAt.slice(0, 10), trip.weatherUpdated]
      .filter(Boolean)
      .sort()
      .pop();
    const updatedAt = updatedIso
      ? ` (updated ${TravelSite.formatDate(updatedIso, { day: "2-digit", month: "short" })})`
      : "";

    const weather = has(day.temperature)
      ? `<div class="weather-head">
           <h2>Weather</h2>
           ${
             canRefresh
               ? `<button type="button" class="weather-refresh" data-weather-refresh>↻ Refresh</button>`
               : ""
           }
         </div>
         <div class="table-wrap">
           <table class="weather-table">
             <thead><tr>
               <th>Place</th><th>Temperature</th>
               ${anyDetail ? `<th>Conditions</th><th class="num">Wind</th><th>Daylight</th>` : ""}
             </tr></thead>
             <tbody>${weatherRows}</tbody>
           </table>
         </div>
         <p class="section-note">Forecast data from
           <a href="https://open-meteo.com" target="_blank" rel="noopener noreferrer">Open-Meteo</a>${updatedAt}.
           Each place name opens its local forecast.${
             anyHistorical
               ? " Tagged rows show what that date did in the most recent year on record, standing in until the forecast is available (~16 days out) — the tag says how far back, and Refresh nearer the trip replaces it."
               : ""
           }</p>`
      : "";

    return `
      <h1>Day ${day.day}${day.city ? " · " + escapeHtml(cityName(day.city)) : ""}</h1>
      <p class="subtitle">${TravelSite.formatDate(day.date)}</p>
      ${day.summary ? `<p class="section-note">${multiline(day.summary)}</p>` : ""}

      ${pager}

      <h2>Plan</h2>
      ${
        planRows
          ? `<div class="table-wrap">
               <table class="plan-table">
                 <thead><tr><th>Time</th><th>Activity</th></tr></thead>
                 <tbody>${planRows}</tbody>
               </table>
             </div>`
          : placeholder("activities")
      }

      ${weather}

      ${
        sum > 0
          ? `<h2>Estimated cost for the day</h2>
             <div class="table-wrap">
               <table>
                 <thead><tr><th>Category</th>${moneyHeaders(trip)}</tr></thead>
                 <tbody>${costRows}</tbody>
                 <tfoot><tr><td>Total</td>${moneyCells(sum, trip)}</tr></tfoot>
               </table>
             </div>`
          : ""
      }`;
  }

  /** The day list that sits alongside the plan. */
  function dayList(trip, current) {
    return `
      <nav class="day-picker" aria-label="Jump to a day">
        ${trip.days
          .map(
            (d) =>
              `<a href="${go(`day.html?day=${d.day}`)}" data-day="${d.day}" class="${
                d.day === current.day ? "current" : ""
              }"${d.day === current.day ? ' aria-current="page"' : ""} title="${escapeHtml(
                cityName(d.city)
              )}">
                <span class="day-picker-n">Day ${d.day} (${TravelSite.formatDate(d.date, {
                weekday: "short",
              })})</span>
                <span class="day-picker-date">${TravelSite.formatDate(d.date, {
                  day: "2-digit",
                  month: "short",
                  year: "numeric",
                })}</span>
              </a>`
          )
          .join("")}
      </nav>`;
  }

  function dayFromUrl(trip) {
    const requested = parseInt(new URLSearchParams(location.search).get("day"), 10);
    return trip.days.find((d) => d.day === requested) || trip.days[0];
  }

  /**
   * Swap the panel without reloading, so flipping through days keeps the list in
   * place. Links keep their href, so opening one in a new tab still works and the
   * page is usable if this script never runs.
   */
  function showDay(trip, day, push) {
    const panel = document.getElementById("day-panel");
    if (!panel) return;
    panel.innerHTML = dayPanel(trip, day);
    document.title = `Day ${day.day} — ${trip.title}`;
    document
      .querySelectorAll(".day-picker a")
      .forEach((a) => {
        const on = Number(a.dataset.day) === day.day;
        a.classList.toggle("current", on);
        if (on) a.setAttribute("aria-current", "page");
        else a.removeAttribute("aria-current");
      });
    if (push) history.pushState({ day: day.day }, "", go(`day.html?day=${day.day}`));
    revealCurrentDay();
  }

  /** Keep the selected day visible in a long list without moving the page. */
  function revealCurrentDay() {
    const side = document.querySelector(".day-side");
    const current = document.querySelector(".day-picker a.current");
    if (!side || !current) return;
    // Only the list scrolls; on mobile it scrolls sideways instead.
    const vertical = side.scrollHeight > side.clientHeight;
    if (vertical) {
      const target = current.offsetTop - side.clientHeight / 2 + current.offsetHeight / 2;
      side.scrollTop = Math.max(0, target);
    } else if (side.scrollWidth > side.clientWidth) {
      side.scrollLeft = Math.max(0, current.offsetLeft - side.clientWidth / 2);
    }
  }

  function renderDay(trip) {
    if (!has(trip.days)) return `<h1>Day-by-day</h1>${placeholder("days")}`;

    const day = dayFromUrl(trip);
    document.title = `Day ${day.day} — ${trip.title}`;

    // Wired up after the markup lands in the document.
    setTimeout(() => {
      const main = document.getElementById("main");
      if (!main || main.dataset.dayNav) return;
      main.dataset.dayNav = "1";

      main.addEventListener("click", (e) => {
        const link = e.target.closest("a[data-day]");
        if (link && !e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0) {
          const target = trip.days.find((d) => d.day === Number(link.dataset.day));
          if (!target) return;
          e.preventDefault();
          showDay(trip, target, true);
          document.getElementById("day-panel").scrollIntoView({ block: "start" });
          return;
        }

        const refresh = e.target.closest("[data-weather-refresh]");
        if (refresh) {
          e.preventDefault();
          if (refresh.disabled) return;
          refresh.disabled = true;
          refresh.textContent = "Refreshing…";
          refreshWeather(trip)
            .then(({ updated }) => {
              showDay(trip, dayFromUrl(trip), false);
              const btn = document.querySelector("[data-weather-refresh]");
              if (btn && !updated) {
                btn.textContent = "No forecast yet";
                setTimeout(() => (btn.textContent = "↻ Refresh"), 2500);
              }
            })
            .catch(() => {
              const btn = document.querySelector("[data-weather-refresh]");
              if (btn) {
                btn.disabled = false;
                btn.textContent = "Couldn't refresh — retry";
              }
            });
        }
      });

      window.addEventListener("popstate", () => showDay(trip, dayFromUrl(trip), false));
      revealCurrentDay();
    }, 0);

    return `
      <div class="day-layout">
        <aside class="day-side">${dayList(trip, day)}</aside>
        <div class="day-panel" id="day-panel">${dayPanel(trip, day)}</div>
      </div>`;
  }

  /**
   * The whole trip's weather in one table — one row per place, aggregated across
   * every day it's visited, for packing and planning. The per-day breakdown lives
   * on the Days page; this is the overview. Each place links to a monthly outlook
   * for the month it falls in.
   */
  function weatherHtml(trip) {
    const cache = readWeatherCache(trip);

    // Gather every temperature entry by place, keeping the order places first appear.
    const order = [];
    const byPlace = new Map();
    (trip.days || []).forEach((day) => {
      (day.temperature || []).forEach((t0) => {
        if (!t0.location) return;
        const t = withFreshWeather(trip, t0, day.date, cache);
        let rec = byPlace.get(t.location);
        if (!rec) {
          rec = { location: t.location, dates: [], mins: [], maxs: [], conditions: [], note: null, historical: false, gap: null };
          byPlace.set(t.location, rec);
          order.push(t.location);
        }
        rec.dates.push(day.date);
        if (t.min != null && t.max != null) {
          rec.mins.push(t.min);
          rec.maxs.push(t.max);
        } else if (t.note && !rec.note) {
          rec.note = t.note;
        }
        if (t.condition && !rec.conditions.includes(t.condition)) rec.conditions.push(t.condition);
        if (t.basis === "historical") {
          rec.historical = true;
          if (!rec.gap) rec.gap = historicalGap(day.date, t.basisDate);
        }
      });
    });

    if (!order.length) return `<h1>Weather</h1>${placeholder("weather")}`;

    const short = (iso) => TravelSite.formatDate(iso, { day: "2-digit", month: "short" });
    // "13 Oct, 28–29 Oct" — group only the consecutive dates, so a place visited at
    // the start and end of a trip doesn't read as one long stay.
    const compactDates = (isoList) => {
      const uniq = [...new Set(isoList)].sort();
      const runs = [];
      uniq.forEach((iso) => {
        const last = runs[runs.length - 1];
        const prevDay = last && new Date(last[1] + "T00:00:00");
        if (prevDay && new Date(iso + "T00:00:00") - prevDay === 86400000) last[1] = iso;
        else runs.push([iso, iso]);
      });
      return runs
        .map(([a, b]) =>
          a === b
            ? short(a)
            : `${TravelSite.formatDate(a, { day: "2-digit" })}–${short(b)}`
        )
        .join(", ");
    };
    const anyHistorical = order.some((p) => byPlace.get(p).historical);
    const canRefresh = Object.keys(trip.weatherPlaces || {}).length > 0;

    const rows = order
      .map((name) => {
        const r = byPlace.get(name);
        const dates = [...r.dates].sort();
        const when = compactDates(dates);
        const temp = r.mins.length
          ? `${Math.min(...r.mins)} to ${Math.max(...r.maxs)} °C${
              r.historical
                ? `<span class="weather-note weather-lastyear">${escapeHtml(r.gap || "last year")}</span>`
                : ""
            }`
          : `<span class="weather-note">${escapeHtml(r.note || "—")}</span>`;
        const url = forecastPageLink(trip, name);
        const link = url
          ? `<a href="${url}" target="_blank" rel="noopener noreferrer">${escapeHtml(name)}</a>`
          : escapeHtml(name);
        return `<tr${r.historical ? ' class="is-historical"' : ""}>
          <td>${link}</td>
          <td class="weather-note">${when}</td>
          <td>${temp}</td>
          <td>${r.conditions.length ? escapeHtml(r.conditions.join(", ")) : "—"}</td>
        </tr>`;
      })
      .join("");

    const updatedIso = [cache.fetchedAt && cache.fetchedAt.slice(0, 10), trip.weatherUpdated]
      .filter(Boolean)
      .sort()
      .pop();
    const updatedAt = updatedIso
      ? ` (updated ${TravelSite.formatDate(updatedIso, { day: "2-digit", month: "short" })})`
      : "";

    return `
      <div class="weather-head">
        <h1>Weather</h1>
        ${canRefresh ? `<button type="button" class="weather-refresh" data-weather-refresh>↻ Refresh</button>` : ""}
      </div>
      <p class="subtitle">Every place on the trip, for packing and planning — the day-by-day is on the
        <a href="${go("day.html?day=1")}">Days page</a>.</p>
      <div class="table-wrap">
        <table class="weather-table weather-trip">
          <thead><tr><th>Place</th><th>When</th><th>Temperature</th><th>Conditions</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <p class="section-note">Forecast data from
        <a href="https://open-meteo.com" target="_blank" rel="noopener noreferrer">Open-Meteo</a>${updatedAt}.
        Each place name opens its local forecast — tenki.jp in Japan, yr.no elsewhere.${
          anyHistorical
            ? " Tagged ranges use the same dates in the most recent year on record until the forecast is in range (~16 days out); the tag says how far back."
            : ""
        }</p>`;
  }

  function renderWeather(trip) {
    // The Refresh button re-fetches into localStorage, then re-renders this page.
    setTimeout(() => {
      const main = document.getElementById("main");
      if (!main || main.dataset.wxWired) return;
      main.dataset.wxWired = "1";
      main.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-weather-refresh]");
        if (!btn || btn.disabled) return;
        e.preventDefault();
        btn.disabled = true;
        btn.textContent = "Refreshing…";
        refreshWeather(trip)
          .then(() => {
            main.innerHTML = weatherHtml(trip);
          })
          .catch(() => {
            const b = document.querySelector("[data-weather-refresh]");
            if (b) {
              b.disabled = false;
              b.textContent = "Couldn't refresh — retry";
            }
          });
      });
    }, 0);
    return weatherHtml(trip);
  }

  function budgetHtml(trip) {
    const categories = (trip.budget && trip.budget.categories) || [];
    const fx = trip.exchangeRate || {};

    let head = `<h1>Budget${has(trip.settle) ? " &amp; settle-up" : ""}</h1>`;
    if (trip.summary && trip.summary.note) head += `<p class="subtitle">${escapeHtml(trip.summary.note)}</p>`;
    if (!categories.length && !has(trip.settle)) return head + placeholder("budget");

    let out = head;

    if (categories.length) {
      const { rows, totalBudget, totalActual } = TravelSite.computeBudgetSummary(categories);
      const days = (trip.days || []).length || (trip.summary && trip.summary.totalDays) || 0;

      out += `
        <div class="fact-grid">
          <div class="fact"><div class="label">Budgeted</div><div class="value">${home(totalBudget, trip)}</div></div>
          <div class="fact"><div class="label">Actual</div><div class="value">${
            totalActual ? home(totalActual, trip) : "—"
          }</div></div>
          <div class="fact"><div class="label">Difference</div><div class="value">${
            totalActual ? home(totalBudget - totalActual, trip) : "—"
          }</div></div>
          ${
            days
              ? `<div class="fact"><div class="label">Avg / day</div><div class="value">${home(
                  (totalActual || totalBudget) / days,
                  trip
                )}</div></div>`
              : ""
          }
        </div>

        <h2>Budget vs actual by category</h2>
        <div class="table-wrap">
          <table>
            <thead><tr>
              <th>Category</th><th class="num">Per day</th>
              <th class="num">Budget</th><th class="num">% of budget</th>
              <th class="num">Actual</th><th class="num">% of actual</th><th class="num">Difference</th>
            </tr></thead>
            <tbody>${rows
              .map(
                (c) => `<tr>
                  <td>${escapeHtml(c.category)}</td>
                  <td class="num">${c.perDay ? home(c.perDay, trip) : "—"}</td>
                  <td class="num">${home(c.budget, trip)}</td>
                  <td class="num">${TravelSite.formatPercent(c.pctOfBudget)}</td>
                  <td class="num">${c.actual === null || c.actual === undefined ? "—" : home(c.actual, trip)}</td>
                  <td class="num">${
                    c.actual === null || c.actual === undefined ? "—" : TravelSite.formatPercent(c.pctOfActual)
                  }</td>
                  <td class="num">${c.actual === null || c.actual === undefined ? "—" : home(c.diff, trip)}</td>
                </tr>`
              )
              .join("")}</tbody>
            <tfoot><tr>
              <td>Total</td><td class="num"></td>
              <td class="num">${home(totalBudget, trip)}</td><td class="num">100.0%</td>
              <td class="num">${totalActual ? home(totalActual, trip) : "—"}</td>
              <td class="num">${totalActual ? "100.0%" : "—"}</td>
              <td class="num">${totalActual ? home(totalBudget - totalActual, trip) : "—"}</td>
            </tr></tfoot>
          </table>
        </div>
        <p class="section-note">Categories showing “—” for actual have not been tallied.</p>`;

      const people = peopleFor(trip);
      if (people.length) {
        // A category's share is its cost over whoever it is split between, so it
        // follows both the figures and the traveller list rather than being kept
        // separately and going stale.
        const perHead = people.map(() => 0);
        const rowsHtml = categories
          .map((c) => {
            const cost = c.actual != null ? c.actual : c.budget;
            const who = budgetSplitFor(c.category, trip);
            const share = cost != null && who.length ? cost / who.length : null;
            const cells = people
              .map((t, i) => {
                if (splitState.editing) {
                  return `<td class="num"><input type="checkbox" class="split-check attach-check"
                    data-split-scope="budget" data-split-key="${escapeHtml(c.category)}"
                    data-traveller="${escapeHtml(t)}"${who.indexOf(t) > -1 ? " checked" : ""}
                    aria-label="${escapeHtml(t)} shares ${escapeHtml(c.category)}" /></td>`;
                }
                if (who.indexOf(t) < 0) return `<td class="num">N/A</td>`;
                if (share != null) perHead[i] += share;
                return `<td class="num">${share != null ? home(share, trip) : "—"}</td>`;
              })
              .join("");
            return `<tr data-split-item="${escapeHtml(c.category)}" data-split-scope="budget">
              <td>${escapeHtml(c.category)}</td>
              <td class="num">${cost != null ? home(cost, trip) : "—"}</td>
              ${cells}
            </tr>`;
          })
          .join("");
        out += `
          <h2 class="split-head">Split per traveller ${splitEditControls()}</h2>
          <p class="section-note">${
            splitState.editing
              ? "Tick whoever shares each category, then Save — each share is the cost divided between them."
              : "Actual where it has been tallied, budget otherwise. N/A — that traveller doesn't share this cost."
          }</p>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Category</th><th class="num">Cost</th>${people
                .map((t) => `<th class="num">${escapeHtml(t)}</th>`)
                .join("")}</tr></thead>
              <tbody>${rowsHtml}</tbody>
              <tfoot><tr><td>Total</td>
                <td class="num">${home(
                  categories.reduce((sum, c) => sum + (c.actual != null ? c.actual : c.budget || 0), 0),
                  trip
                )}</td>
                ${perHead.map((v) => `<td class="num">${home(v, trip)}</td>`).join("")}
              </tr></tfoot>
            </table>
          </div>`;
      }
    }

    if (has(trip.settle) && has(peopleFor(trip))) {
      out += `
        <h2>Settle-up between travellers</h2>
        <div class="table-wrap">
          <table>
            <thead><tr><th></th>${peopleFor(trip)
              .map((t) => `<th class="num">${escapeHtml(t)}</th>`)
              .join("")}<th>Remarks</th></tr></thead>
            <tbody>${trip.settle
              .map(
                (r) => `<tr>
                  <td>${escapeHtml(r.label)}</td>
                  ${peopleFor(trip)
                    .map(
                      (t) =>
                        `<td class="num">${
                          r.amounts[t] === null || r.amounts[t] === undefined ? "—" : home(r.amounts[t], trip)
                        }</td>`
                    )
                    .join("")}
                  <td style="color:var(--text-dim);font-size:.85rem">${multiline(r.remarks)}</td>
                </tr>`
              )
              .join("")}</tbody>
          </table>
        </div>`;
    }

    // Planned spend rolled up from the day-by-day plan.
    const dayRows = (trip.days || [])
      .map((d) => ({ day: d.day, city: d.city, amount: dayCosts(d).sum }))
      .filter((d) => d.amount > 0);

    if (dayRows.length) {
      const planned = dayRows.reduce((s, d) => s + d.amount, 0);
      out += `
        <h2>Planned spend from the itinerary</h2>
        <p class="section-note">Rolled up from every costed activity in the day-by-day plan — group total, before splitting.</p>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Day</th><th>Where</th>${moneyHeaders(trip)}</tr></thead>
            <tbody>${dayRows
              .map(
                (d) => `<tr>
                  <td><a href="${go(`day.html?day=${d.day}`)}">Day ${d.day}</a></td>
                  <td>${escapeHtml(cityName(d.city))}</td>
                  ${moneyCells(d.amount, trip)}</tr>`
              )
              .join("")}</tbody>
            <tfoot><tr><td colspan="2">Total planned</td>${moneyCells(planned, trip)}</tr></tfoot>
          </table>
        </div>`;
    }

    out += estimatedRateHtml(trip);

    return out;
  }

  // ------------------------------------------------- estimated exchange rate
  //
  // Today's rate for a currency against this trip's home currency, looked up
  // live. Strictly a sanity check for what a money changer offers — every figure
  // on the site converts with `exchangeRate` from data.json, which is the rate
  // actually obtained, and nothing here touches it.
  //
  // Not from Google: it publishes no fetchable rates endpoint, and its search
  // page cannot be read from a browser on another origin. The same reason the
  // weather comes from Open-Meteo and travel times link out rather than being
  // computed — a public static site can keep no API key secret.
  const FX_CURRENCIES = [
    "JPY", "USD", "EUR", "GBP", "SGD", "THB", "IDR", "PHP", "VND", "TWD", "KRW",
    "CNY", "HKD", "MOP", "BND", "KHR", "LAK", "MMK", "INR", "LKR", "NPR", "AED",
    "SAR", "AUD", "NZD", "CHF", "CAD", "TRY", "ZAR", "EGP", "MXN", "BRL",
  ];

  const fxState = {
    from: null,
    to: null,
    rate: null,
    asOf: null,
    source: null,
    loading: false,
    error: null,
    pending: null, // the newest in-flight lookup, so a slower earlier one can't win
    rerender: null,
  };

  function fxCacheKey(from, to) {
    return `fxRate:${from}:${to}`;
  }
  function fxReadCache(from, to) {
    try {
      const raw = window.localStorage.getItem(fxCacheKey(from, to));
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null; // private browsing, or storage full — just fetch instead
    }
  }
  function fxWriteCache(from, to, data) {
    try {
      window.localStorage.setItem(fxCacheKey(from, to), JSON.stringify(data));
    } catch (e) {
      /* nothing worth failing the page over */
    }
  }

  /**
   * One rate, from whichever keyless source publishes it. The ECB's own figures
   * come first — dated, and the reference everyone else quotes — but it only
   * publishes 30 currencies, missing much of south-east Asia (TWD, VND, KHR,
   * LAK, MMK, BND, MOP), so those fall through to a second free source.
   */
  async function fetchFxRate(from, to) {
    try {
      const r = await fetch(
        `https://api.frankfurter.dev/v1/latest?base=${encodeURIComponent(from)}&symbols=${encodeURIComponent(to)}`
      );
      if (r.ok) {
        const d = await r.json();
        const v = d && d.rates && d.rates[to];
        if (v) return { rate: v, asOf: d.date, source: "the European Central Bank" };
      }
    } catch (e) {
      /* fall through to the second source */
    }
    const r2 = await fetch(`https://open.er-api.com/v6/latest/${encodeURIComponent(from)}`);
    if (!r2.ok) throw new Error("both rate sources refused");
    const d2 = await r2.json();
    const v2 = d2 && d2.rates && d2.rates[to];
    if (!v2) throw new Error(`no published rate for ${from} to ${to}`);
    return {
      rate: v2,
      asOf: (d2.time_last_update_utc || "").slice(5, 16),
      source: "exchangerate-api.com",
    };
  }

  /**
   * How many units to quote. A rate of 0.0258 reads as nothing useful; the
   * spreadsheet's own habit was "per 100 JPY", so follow it and go to 10,000
   * for a currency like the dong.
   */
  function fxPer(rate) {
    if (rate >= 0.5) return 1;
    if (rate >= 0.005) return 100;
    return 10000;
  }

  /** The ECB dates in ISO; the fallback already reads "08 Aug 2026". House style is day-first. */
  function fxAsOf(asOf) {
    if (!asOf) return "";
    return /^\d{4}-\d{2}-\d{2}$/.test(asOf)
      ? TravelSite.formatDate(asOf, { day: "2-digit", month: "short", year: "numeric" })
      : asOf;
  }

  function estimatedRateHtml(trip) {
    const to = trip.homeCurrency || "MYR";
    const from = fxState.from || trip.tripCurrency || (to === "USD" ? "EUR" : "USD");
    const options = [...new Set([trip.tripCurrency, ...FX_CURRENCIES].filter(Boolean))].filter(
      (c) => c !== to
    );

    let figure;
    if (fxState.error) {
      figure = `<span class="fx-error">Couldn't reach a rate source — ${escapeHtml(
        fxState.error
      )}.</span>`;
    } else if (fxState.rate == null) {
      figure = `<span class="attach-empty">${
        fxState.loading ? "Looking up today's rate…" : "No rate loaded yet."
      }</span>`;
    } else {
      const per = fxPer(fxState.rate);
      figure = `<strong class="fx-rate">${per.toLocaleString()} ${escapeHtml(
        fxState.from
      )} = ${TravelSite.formatMoney(fxState.rate * per, to)}</strong>`;
    }

    // The rate this trip's own figures were converted at, for comparison — the
    // whole point of looking today's up.
    const fx = trip.exchangeRate || {};
    const booked =
      fx.rate && trip.tripCurrency === fxState.from
        ? `<p class="section-note">This trip's own figures convert at
             <strong>${fx.rate} ${escapeHtml(to)} per ${fx.per || 1} ${escapeHtml(
            trip.tripCurrency
          )}</strong> — the rate actually obtained. Nothing on the site is converted
             with the estimate above.</p>`
        : "";

    return `
      <h2 class="fx-head">Estimated exchange rate
        <span class="cost-actions">
          <button type="button" class="todo-edit-btn" data-fx-refresh${
            fxState.loading ? " disabled" : ""
          }>${fxState.loading ? "Refreshing…" : "Refresh"}</button>
        </span>
      </h2>
      <div class="fx-row">
        <label class="fx-label" for="fx-from">Rate for</label>
        <select id="fx-from" class="cost-input" data-fx-from aria-label="Currency to price">
          ${options
            .map(
              (c) =>
                `<option value="${escapeHtml(c)}"${c === from ? " selected" : ""}>${escapeHtml(
                  c
                )}</option>`
            )
            .join("")}
        </select>
        <span class="fx-against">against ${escapeHtml(to)}</span>
        ${figure}
      </div>
      <p class="section-note">${
        fxState.rate != null && !fxState.error
          ? `Mid-market rate${
              fxState.asOf ? ` as at ${escapeHtml(fxAsOf(fxState.asOf))}` : ""
            }, from ${escapeHtml(fxState.source || "its source")}. A money changer or
             card will give you less — treat this as the benchmark to judge their
             offer against, not as what you will get.`
          : "Looked up live from the European Central Bank, falling back to exchangerate-api.com for the currencies it doesn't publish. Both are free and keyless, which is what a public static site can use."
      }</p>
      ${booked}`;
  }

  function setupEstimatedRate(trip, rerender) {
    const to = trip.homeCurrency || "MYR";
    fxState.rerender = rerender;
    fxState.to = to;
    fxState.from = trip.tripCurrency || (to === "USD" ? "EUR" : "USD");
    fxState.error = null;
    fxState.loading = false;
    const cached = fxReadCache(fxState.from, to);
    if (cached) {
      fxState.rate = cached.rate;
      fxState.asOf = cached.asOf;
      fxState.source = cached.source;
    } else {
      fxState.rate = null;
    }
    // A rate more than half a day old is worth replacing on its own; anything
    // fresher waits to be asked, so opening the page is not a burst of requests.
    const stale = !cached || Date.now() - (cached.fetchedAt || 0) > 12 * 3600 * 1000;
    if (stale) loadFxRate(trip, fxState.from);
  }

  function loadFxRate(trip, from) {
    const to = trip.homeCurrency || "MYR";
    if (from !== fxState.from) {
      // Never leave the previous currency's figure on screen under a new label —
      // a stale number wearing the wrong name is worse than no number.
      fxState.rate = null;
      fxState.asOf = null;
      fxState.source = null;
    }
    fxState.from = from;
    fxState.loading = true;
    fxState.error = null;
    // Flipping the selector twice quickly can land the answers out of order, so
    // only the newest request is allowed to write.
    const token = {};
    fxState.pending = token;
    if (fxState.rerender) fxState.rerender();
    fetchFxRate(from, to)
      .then((d) => {
        fxWriteCache(from, to, { ...d, fetchedAt: Date.now() });
        if (fxState.pending !== token) return;
        fxState.rate = d.rate;
        fxState.asOf = d.asOf;
        fxState.source = d.source;
      })
      .catch((e) => {
        if (fxState.pending !== token) return;
        fxState.rate = null;
        fxState.error = e.message || "request failed";
      })
      .then(() => {
        if (fxState.pending !== token) return;
        fxState.loading = false;
        if (fxState.rerender) fxState.rerender();
      });
  }

  function wireEstimatedRate(main, trip) {
    main.addEventListener("change", (e) => {
      const sel = e.target.closest("[data-fx-from]");
      if (!sel) return;
      const to = trip.homeCurrency || "MYR";
      const cached = fxReadCache(sel.value, to);
      if (cached) {
        // Show what is already known at once, then refresh it behind that.
        fxState.from = sel.value;
        fxState.rate = cached.rate;
        fxState.asOf = cached.asOf;
        fxState.source = cached.source;
        fxState.error = null;
        if (fxState.rerender) fxState.rerender();
        if (Date.now() - (cached.fetchedAt || 0) <= 12 * 3600 * 1000) return;
      }
      loadFxRate(trip, sel.value);
    });
    main.addEventListener("click", (e) => {
      if (!e.target.closest("[data-fx-refresh]")) return;
      const sel = main.querySelector("[data-fx-from]");
      loadFxRate(trip, (sel && sel.value) || fxState.from);
    });
  }

  function renderBudget(trip) {
    const redraw = () => {
      const main = document.getElementById("main");
      if (main) main.innerHTML = budgetHtml(trip);
    };
    setupPeople(trip, redraw);
    setupSplits(trip, redraw, "who shares each budget category");
    setupEstimatedRate(trip, redraw);
    setTimeout(() => {
      const main = document.getElementById("main");
      if (main && !main.dataset.budgetWired) {
        main.dataset.budgetWired = "1";
        wireSplits(main);
        wireEstimatedRate(main, trip);
      }
    }, 0);
    return budgetHtml(trip);
  }

  // --------------------------------------------------------------- expenses
  // What was actually spent, entered on a phone as it happens. Each expense is its own
  // Firestore document, expenses/<slug>/items/<id>, unlike the one-document lists
  // elsewhere: two people adding one at the same moment must never overwrite each other.
  //   { kind: "expense" | "payment", what, category, date, amount, currency,
  //     homeAmount, homeEstimated, paidBy, shares: [{ name, amount }], by, at }
  // A share's amount is null for an equal split. A payment is one traveller paying
  // another back. Balances are never stored; settle.js works them out on every draw.
  const expState = {
    trip: null,
    items: null, // null until the first answer arrives
    signedIn: false,
    error: null, // "permission-denied" | "other"
    draft: null, // the open form, as typed
    message: "",
    unsub: null,
  };

  function expensePath(trip) {
    return `expenses/${trip.slug || trip.title || "trip"}/items`;
  }
  function homeCurrencyOf(trip) {
    return trip.homeCurrency || "MYR";
  }
  /** Whether the trip itself knows how to turn this currency into home currency. */
  function hasTripRate(currency, trip) {
    return convertToHome(1, currency, trip) != null;
  }
  /** What an expense comes to in home currency; what was really charged comes first. */
  function expenseHome(e, trip) {
    return e.homeAmount != null ? e.homeAmount : convertToHome(e.amount, e.currency, trip);
  }
  function expenseCents(e, trip) {
    const v = Number(expenseHome(e, trip));
    return expenseHome(e, trip) != null && isFinite(v) ? Math.round(v * 100) : null;
  }
  function fromCents(cents, trip) {
    return home(cents / 100, trip);
  }

  /** Today where the phone is. toISOString() would still say yesterday on a morning in Japan. */
  function todayIso() {
    const d = new Date();
    const two = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
  }

  /**
   * A typed amount: "6400", "6,400" or "12.50". null for an empty box and NaN for
   * anything else, "12,50" included, because guessing there could be out a hundredfold.
   */
  function parseAmount(text) {
    const t = String(text == null ? "" : text).trim();
    if (!t) return null;
    if (!/^(\d+|\d{1,3}(,\d{3})+)?(\.\d{1,2})?$/.test(t)) return NaN;
    return Number(t.replace(/,/g, ""));
  }

  function expenseCategories(trip) {
    const names = ((trip.budget && trip.budget.categories) || []).map((c) => c.category).filter(Boolean);
    const list = names.length ? names : ["Food", "Transport", "Accommodation", "Sightseeing"];
    if (!list.some((n) => /shop|souvenir/i.test(n))) list.push("Shopping");
    if (!list.some((n) => /misc|other/i.test(n))) list.push("Other");
    return list;
  }

  // Whoever paid last on this phone is probably whoever is holding it.
  function lastPayer(trip) {
    try {
      const name = window.localStorage.getItem("expensePayer:" + trip.slug);
      return peopleFor(trip).includes(name) ? name : "";
    } catch (e) {
      return "";
    }
  }
  function rememberPayer(trip, name) {
    try {
      window.localStorage.setItem("expensePayer:" + trip.slug, name);
    } catch (e) {
      /* only a convenience */
    }
  }

  function blankExpense(trip) {
    const today = todayIso();
    const away = today >= trip.startDate && today <= trip.endDate;
    const categories = expenseCategories(trip);
    return {
      id: null,
      kind: "expense",
      what: "",
      category: categories.find((c) => /food/i.test(c)) || categories[0],
      date: today,
      amount: "",
      // Before leaving, bookings are mostly paid from home; once there, they aren't.
      currency: (away && trip.tripCurrency) || homeCurrencyOf(trip),
      homeAmount: "",
      rate: null, // looked up, for a currency the trip has no rate for
      paidBy: lastPayer(trip),
      among: null, // null: everyone, however many that turns out to be
      byAmount: false,
      amounts: {},
      to: "",
    };
  }
  function blankPayment(trip, from, to, cents) {
    return {
      ...blankExpense(trip),
      kind: "payment",
      currency: homeCurrencyOf(trip),
      paidBy: from || "",
      to: to || "",
      amount: cents ? (cents / 100).toFixed(2) : "",
    };
  }
  /** A saved expense, put back into the shape of the form. */
  function draftFrom(e) {
    const shares = e.shares || [];
    const estimated = e.homeEstimated && e.homeAmount != null;
    return {
      id: e.id,
      kind: e.kind || "expense",
      what: e.what || "",
      category: e.category || "",
      date: e.date || "",
      amount: String(e.amount),
      currency: e.currency,
      homeAmount: e.homeAmount != null && !estimated ? String(e.homeAmount) : "",
      rate: estimated ? { currency: e.currency, value: e.homeAmount / e.amount } : null,
      paidBy: e.paidBy || "",
      among: shares.map((s) => s.name),
      byAmount: shares.some((s) => s.amount != null),
      amounts: Object.fromEntries(shares.filter((s) => s.amount != null).map((s) => [s.name, String(s.amount)])),
      to: (shares[0] && shares[0].name) || "",
    };
  }

  /** The names a form offers: the traveller list, and anyone this expense already names. */
  function draftPeople(d, trip) {
    return [...new Set([...peopleFor(trip), d.paidBy, d.kind === "payment" ? d.to : "", ...(d.among || [])])].filter(
      Boolean
    );
  }
  function draftSharing(d, trip) {
    return d.among || peopleFor(trip);
  }

  /** The form's contents as a document to save, or { problem } saying what is missing. */
  function expenseFromDraft(d, trip) {
    const homeCur = homeCurrencyOf(trip);
    const amount = parseAmount(d.amount);
    if (amount === null) return { problem: "Enter the amount." };
    if (!(amount > 0)) return { problem: "That amount can't be read. Type it like 6400 or 12.50." };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date)) return { problem: "Choose the date." };
    if (!d.paidBy) return { problem: "Choose who paid." };

    let homeAmount = null;
    let homeEstimated = false;
    if (d.currency !== homeCur) {
      homeAmount = parseAmount(d.homeAmount);
      if (homeAmount !== null && !(homeAmount > 0)) {
        return { problem: `The amount charged in ${homeCur} can't be read. Type it like 211.50.` };
      }
      if (homeAmount === null && !hasTripRate(d.currency, trip)) {
        if (!d.rate || d.rate.currency !== d.currency || !d.rate.value) {
          return { problem: `There's no rate for ${d.currency}. Type what it came to in ${homeCur}.` };
        }
        homeAmount = Math.round(amount * d.rate.value * 100) / 100;
        homeEstimated = true;
      }
    }

    let shares;
    if (d.kind === "payment") {
      if (!d.to) return { problem: "Choose who was paid back." };
      if (d.to === d.paidBy) return { problem: "Choose two different people." };
      shares = [{ name: d.to, amount: null }];
    } else {
      if (d.byAmount) {
        const typed = draftPeople(d, trip).map((name) => ({ name, amount: parseAmount(d.amounts[name]) }));
        const bad = typed.find((s) => Number.isNaN(s.amount));
        if (bad) return { problem: `${bad.name}'s amount can't be read.` };
        shares = typed.filter((s) => s.amount > 0);
        const left = Math.round((amount - shares.reduce((sum, s) => sum + s.amount, 0)) * 100) / 100;
        if (left) {
          return {
            problem: `The shares are ${TravelSite.formatMoney(Math.abs(left), d.currency)} ${
              left > 0 ? "short of" : "over"
            } the total.`,
          };
        }
      } else {
        shares = draftSharing(d, trip).map((name) => ({ name, amount: null }));
        if (!shares.length) return { problem: "Choose who shares it." };
      }
    }

    return {
      expense: {
        kind: d.kind,
        what: d.kind === "payment" ? "" : d.what.trim() || d.category,
        category: d.kind === "payment" ? "" : d.category,
        date: d.date,
        amount,
        currency: d.currency,
        homeAmount,
        homeEstimated,
        paidBy: d.paidBy,
        shares,
        by: (TravelSite.currentUser() && TravelSite.currentUser().email) || "",
        at: new Date().toISOString(),
      },
    };
  }

  /** The two lines that follow the typing: what it converts to, and how it divides. */
  function draftHomeHint(d, trip) {
    const homeCur = homeCurrencyOf(trip);
    const amount = parseAmount(d.amount);
    if (hasTripRate(d.currency, trip)) {
      return amount > 0
        ? `Leave empty to use the trip's rate: ${home(convertToHome(amount, d.currency, trip), trip)}.`
        : "Leave empty to use the trip's rate.";
    }
    if (!d.rate || d.rate.currency !== d.currency) return `Looking up a rate for ${d.currency}…`;
    if (!d.rate.value) return `No rate found for ${d.currency}. Type what it came to in ${homeCur}.`;
    return amount > 0
      ? `Leave empty to use an estimated rate: ${home(amount * d.rate.value, trip)}.`
      : "Leave empty to use an estimated rate.";
  }
  function draftShareHint(d, trip) {
    const amount = parseAmount(d.amount);
    if (d.byAmount) {
      if (!(amount > 0)) return "Enter the total above first.";
      const typed = draftPeople(d, trip).reduce((sum, n) => sum + (parseAmount(d.amounts[n]) || 0), 0);
      const left = Math.round((amount - typed) * 100) / 100;
      if (!left) return "The shares add up to the total.";
      return `${TravelSite.formatMoney(Math.abs(left), d.currency)} ${left > 0 ? "still to share out" : "too much"}.`;
    }
    const n = draftSharing(d, trip).length;
    if (!n) return "Choose who shares it.";
    if (n === 1) return `All of it is ${draftSharing(d, trip)[0]}'s.`;
    return amount > 0 ? `${TravelSite.formatMoney(amount / n, d.currency)} each, between ${n}.` : `Shared between ${n}.`;
  }

  function expenseFormHtml(trip) {
    const d = expState.draft;
    if (!d) return "";
    const homeCur = homeCurrencyOf(trip);
    const people = draftPeople(d, trip);
    const isPayment = d.kind === "payment";
    const currencies = [...new Set([trip.tripCurrency, homeCur, d.currency, ...FX_CURRENCIES].filter(Boolean))];
    const categories = [...new Set([...expenseCategories(trip), d.category].filter(Boolean))];
    const options = (list, chosen) =>
      list
        .map((v) => `<option value="${escapeHtml(v)}"${v === chosen ? " selected" : ""}>${escapeHtml(v)}</option>`)
        .join("");
    const picks = (type, field, chosen) =>
      `<div class="exp-picks">${people
        .map(
          (n) => `<label class="exp-pick"><input type="${type}" name="exp-${field}" data-exp-${field}
            value="${escapeHtml(n)}"${chosen.includes(n) ? " checked" : ""} /><span>${escapeHtml(n)}</span></label>`
        )
        .join("")}</div>`;

    const shareBox = d.byAmount
      ? `<div class="exp-amounts">${people
          .map(
            (n) => `<label><span>${escapeHtml(n)}</span>
              <input type="text" inputmode="decimal" autocomplete="off" data-exp-share="${escapeHtml(n)}"
                value="${escapeHtml(d.amounts[n] || "")}" placeholder="0" /></label>`
          )
          .join("")}</div>`
      : picks("checkbox", "among", draftSharing(d, trip));

    return `
      <form class="exp-form" data-exp-form novalidate>
        <h2>${d.id ? "Edit" : isPayment ? "Record a" : "Add an"} ${isPayment ? "payment" : "expense"}</h2>
        <div class="exp-row">
          <label class="exp-field exp-amount">Amount
            <input type="text" inputmode="decimal" autocomplete="off" data-exp="amount"
              value="${escapeHtml(d.amount)}" placeholder="0" /></label>
          <label class="exp-field">Currency
            <select data-exp="currency">${options(currencies, d.currency)}</select></label>
        </div>
        ${
          d.currency !== homeCur
            ? `<label class="exp-field">Charged in ${escapeHtml(homeCur)}, if you know it
                 <input type="text" inputmode="decimal" autocomplete="off" data-exp="homeAmount"
                   value="${escapeHtml(d.homeAmount)}" /></label>
               <p class="exp-hint" data-exp-home-hint>${escapeHtml(draftHomeHint(d, trip))}</p>`
            : ""
        }
        ${
          isPayment
            ? ""
            : `<label class="exp-field">What for (optional)
                 <input type="text" autocomplete="off" data-exp="what" value="${escapeHtml(d.what)}"
                   placeholder="Dinner" /></label>`
        }
        <div class="exp-row">
          ${
            isPayment
              ? ""
              : `<label class="exp-field">Category
                   <select data-exp="category">${options(categories, d.category)}</select></label>`
          }
          <label class="exp-field">Date
            <input type="date" data-exp="date" value="${escapeHtml(d.date)}" /></label>
        </div>
        <fieldset><legend>${isPayment ? "Who paid" : "Paid by"}</legend>${picks("radio", "paid-by", [d.paidBy])}</fieldset>
        ${
          isPayment
            ? `<fieldset><legend>Who received it</legend>${picks("radio", "to", [d.to])}</fieldset>`
            : `<fieldset><legend>Shared by</legend>${shareBox}
                 <p class="exp-hint" data-exp-share-hint>${escapeHtml(draftShareHint(d, trip))}</p>
                 <label class="exp-switch"><input type="checkbox" data-exp-by-amount${
                   d.byAmount ? " checked" : ""
                 } /> Split by amount instead of equally</label></fieldset>`
        }
        <p class="exp-problem" role="alert" data-exp-problem></p>
        <div class="exp-buttons">
          <button type="submit" class="exp-main-btn">Save</button>
          <button type="button" class="exp-btn" data-exp-cancel>Cancel</button>
          ${d.id ? `<button type="button" class="exp-btn exp-remove" data-exp-remove>Remove</button>` : ""}
        </div>
      </form>`;
  }

  function expenseItemHtml(e, trip) {
    const shares = e.shares || [];
    const isPayment = e.kind === "payment";
    const everyone = peopleFor(trip);
    const names = shares.map((s) => s.name);
    const all = everyone.length > 1 && names.length === everyone.length && everyone.every((n) => names.includes(n));
    const who = isPayment
      ? "Payment"
      : `${e.category || "Other"} · ${e.paidBy} paid · ${
          all ? "shared by everyone" : names.length === 1 ? `for ${names[0]}` : `shared by ${names.join(", ")}`
        }${shares.some((s) => s.amount != null) ? ", by amount" : ""}`;
    const homeCur = homeCurrencyOf(trip);
    const cents = expenseCents(e, trip);
    return `<li class="exp-item">
      <div class="exp-item-main">
        <strong>${escapeHtml(isPayment ? `${e.paidBy} paid ${names[0] || "—"}` : e.what || "—")}</strong>
        <span class="exp-dim">${escapeHtml(who)}</span>
        ${e.pending ? `<span class="exp-pending">Not saved online yet</span>` : ""}
      </div>
      <div class="exp-item-money">
        <strong>${escapeHtml(TravelSite.formatMoney(e.amount, e.currency))}</strong>
        ${
          e.currency === homeCur
            ? ""
            : `<span class="exp-dim">${
                cents == null ? "no rate" : `${fromCents(cents, trip)}${e.homeEstimated ? " est." : ""}`
              }</span>`
        }
      </div>
      <button type="button" class="exp-btn" data-exp-edit="${escapeHtml(e.id)}"
        aria-label="Edit ${escapeHtml(e.what || "payment")}">Edit</button>
    </li>`;
  }

  /** Everything below the form. Redrawn on each change without touching what is being typed. */
  function expenseBodyHtml(trip) {
    if (!expState.signedIn) return `<div class="empty-state">Sign in to see and add expenses.</div>`;
    if (expState.error === "permission-denied") {
      return `<div class="empty-state">${
        TravelSite.isOwner()
          ? "Expenses aren't switched on yet. Publish the latest firestore.rules in the Firebase console, then refresh."
          : "Expenses aren't switched on for this trip yet. Ask the trip's owner."
      }</div>`;
    }
    if (expState.error) {
      return `<div class="empty-state">Couldn't load the expenses. Check your connection and refresh.</div>`;
    }
    if (!expState.items) return `<div class="empty-state">Loading…</div>`;

    const people = peopleFor(trip);
    const alone = people.length < 2;
    const sum = Settle.ledger(expState.items, people, (e) => expenseCents(e, trip));
    let out = alone
      ? `<p class="section-note">Costs are split between the people on the trip. Add them on the
           <a href="${go("index.html")}">Overview</a> page, under Travelling.</p>`
      : "";
    if (!expState.items.length) return out + `<div class="empty-state">No expenses yet.</div>`;

    if (sum.skipped.length) {
      out += `<p class="exp-problem">Not counted below, because the amount can't be converted or nobody is
        named: ${sum.skipped.map((e) => escapeHtml(e.what || "a payment")).join(", ")}. Edit to fix.</p>`;
    }

    if (sum.rows.length > 1) {
      const pays = Settle.payments(sum.rows);
      out += `<h2>Settle up</h2>`;
      out += pays.length
        ? `<ul class="exp-list">${pays
            .map(
              (p) => `<li class="exp-item">
                <div class="exp-item-main"><span><strong>${escapeHtml(p.from)}</strong> pays
                  <strong>${escapeHtml(p.to)}</strong></span></div>
                <div class="exp-item-money"><strong>${fromCents(p.cents, trip)}</strong></div>
                <button type="button" class="exp-btn" data-exp-settle data-from="${escapeHtml(p.from)}"
                  data-to="${escapeHtml(p.to)}" data-cents="${p.cents}">Mark paid</button>
              </li>`
            )
            .join("")}</ul>`
        : `<p class="section-note">Nobody owes anything.</p>`;

      out += `<h2>Balances</h2><ul class="exp-list">${sum.rows
        .map((r) => {
          const parts = [`paid ${fromCents(r.paid, trip)}`, `share ${fromCents(r.share, trip)}`];
          if (r.sent) parts.push(`paid back ${fromCents(r.sent, trip)}`);
          if (r.received) parts.push(`received ${fromCents(r.received, trip)}`);
          return `<li class="exp-item">
            <div class="exp-item-main"><strong>${escapeHtml(r.name)}</strong>
              <span class="exp-dim">${parts.join(" · ")}</span></div>
            <div class="exp-item-money">${
              r.balance
                ? `<strong>${fromCents(Math.abs(r.balance), trip)}</strong>
                   <span class="exp-dim">${r.balance > 0 ? "to get back" : "to pay"}</span>`
                : `<span class="exp-dim">settled</span>`
            }</div></li>`;
        })
        .join("")}</ul>`;
    }

    out += `<h2>Spent so far</h2>
      <div class="table-wrap"><table class="exp-cats">
        <tbody>${[...sum.byCategory]
          .sort((a, b) => b[1] - a[1])
          .map(([c, v]) => `<tr><td>${escapeHtml(c)}</td><td class="num">${fromCents(v, trip)}</td></tr>`)
          .join("")}</tbody>
        <tfoot><tr><td>Total, whole group</td><td class="num">${fromCents(sum.spent, trip)}</td></tr></tfoot>
      </table></div>`;

    // Newest day first, and within a day the last one entered first.
    const byDay = new Map();
    [...expState.items]
      .sort((a, b) => (b.date || "").localeCompare(a.date || "") || (b.at || "").localeCompare(a.at || ""))
      .forEach((e) => byDay.set(e.date, [...(byDay.get(e.date) || []), e]));
    out += `<h2>All expenses</h2>`;
    byDay.forEach((list, date) => {
      out += `<h3 class="exp-day">${escapeHtml(date ? longDate(date) : "No date")}</h3>
        <ul class="exp-list">${list.map((e) => expenseItemHtml(e, trip)).join("")}</ul>`;
    });

    const fx = trip.exchangeRate;
    if (fx && fx.rate && trip.tripCurrency && trip.tripCurrency !== homeCurrencyOf(trip)) {
      out += `<p class="section-note">${escapeHtml(trip.tripCurrency)} is converted at the trip's rate,
        ${escapeHtml(homeCurrencyOf(trip))} ${fx.rate} per ${fx.per || 1} ${escapeHtml(trip.tripCurrency)}, except
        where the amount charged was typed in. If the trip's rate changes, so do these figures.</p>`;
    }
    return out;
  }

  function drawExpenseForm() {
    const host = document.getElementById("exp-form");
    if (!host) return;
    host.innerHTML = expenseFormHtml(expState.trip);
    drawExpenseActions();
  }
  function drawExpenseActions() {
    const host = document.getElementById("exp-actions");
    if (!host) return;
    const ready = expState.signedIn && !expState.error && expState.items && !expState.draft;
    host.innerHTML = ready
      ? `<button type="button" class="exp-main-btn" data-exp-add>+ Add expense</button>${
          peopleFor(expState.trip).length > 1
            ? `<button type="button" class="exp-btn" data-exp-pay>Record a payment</button>`
            : ""
        }`
      : "";
  }
  function drawExpenseBody() {
    const body = document.getElementById("exp-body");
    if (body) body.innerHTML = expenseBodyHtml(expState.trip);
    const note = document.getElementById("exp-message");
    if (note) note.textContent = expState.message;
    drawExpenseActions();
  }

  function openExpenseForm(draft) {
    expState.draft = draft;
    expState.message = "";
    drawExpenseForm();
    drawExpenseBody();
    lookUpDraftRate();
    const form = document.querySelector("[data-exp-form]");
    form.scrollIntoView({ block: "start" });
    if (!draft.amount) form.querySelector('[data-exp="amount"]').focus({ preventScroll: true });
  }
  function closeExpenseForm() {
    expState.draft = null;
    drawExpenseForm();
  }

  /** A currency the trip has no rate for needs one looked up before it can be split. */
  async function lookUpDraftRate() {
    const d = expState.draft;
    const trip = expState.trip;
    const currency = d.currency;
    if (hasTripRate(currency, trip) || (d.rate && d.rate.currency === currency && d.rate.value)) return;
    d.rate = null;
    let value = null;
    try {
      value = (await fetchFxRate(currency, homeCurrencyOf(trip))).rate;
    } catch (e) {
      /* the form says no rate was found and asks for the amount instead */
    }
    if (d.currency !== currency) return; // changed again while waiting
    d.rate = { currency, value };
    updateDraftHints();
  }
  function updateDraftHints() {
    const d = expState.draft;
    if (!d) return;
    const homeHint = document.querySelector("[data-exp-home-hint]");
    const shareHint = document.querySelector("[data-exp-share-hint]");
    if (homeHint) homeHint.textContent = draftHomeHint(d, expState.trip);
    if (shareHint) shareHint.textContent = draftShareHint(d, expState.trip);
  }

  function saveExpense() {
    const { trip, draft } = expState;
    const { problem, expense } = expenseFromDraft(draft, trip);
    if (problem) {
      document.querySelector("[data-exp-problem]").textContent = problem;
      return;
    }
    const isPayment = expense.kind === "payment";
    const label =
      (isPayment ? `${expense.paidBy} to ${expense.shares[0].name}` : expense.what) +
      ", " +
      TravelSite.formatMoney(expense.amount, expense.currency);
    const id = draft.id || newExtraId();
    if (!isPayment) rememberPayer(trip, expense.paidBy);
    // The list shows it at once, marked until the server has it. With no signal this
    // promise simply waits, so nothing here may depend on it finishing.
    TravelSite.writeDoc(`${expensePath(trip)}/${id}`, expense)
      .then(() => logAction(trip, `${draft.id ? "edited" : "added"} ${expense.kind}`, label))
      .catch((e) => {
        console.warn("Couldn't save the expense:", e);
        expState.message = `Couldn't save ${label}. Try again.`;
        if (!expState.draft) {
          expState.draft = draft; // give back what was typed
          drawExpenseForm();
        }
        drawExpenseBody();
      });
    closeExpenseForm();
  }

  function removeExpense() {
    const { trip, draft } = expState;
    const label = draft.kind === "payment" ? `${draft.paidBy} to ${draft.to}` : draft.what || draft.category;
    if (!window.confirm(`Remove ${label}?`)) return;
    TravelSite.deleteDocument(`${expensePath(trip)}/${draft.id}`)
      .then(() => logAction(trip, `removed ${draft.kind}`, `${label}, ${draft.currency} ${draft.amount}`))
      .catch((e) => {
        console.warn("Couldn't remove the expense:", e);
        expState.message = `Couldn't remove ${label}. Try again.`;
        drawExpenseBody();
      });
    closeExpenseForm();
  }

  function wireExpenses(main) {
    main.addEventListener("click", (e) => {
      const on = (sel) => e.target.closest(sel);
      const trip = expState.trip;
      if (on("[data-exp-add]")) return openExpenseForm(blankExpense(trip));
      if (on("[data-exp-pay]")) return openExpenseForm(blankPayment(trip));
      if (on("[data-exp-cancel]")) return closeExpenseForm();
      if (on("[data-exp-remove]")) return removeExpense();
      const settle = on("[data-exp-settle]");
      const edit = on("[data-exp-edit]");
      if (!settle && !edit) return;
      if (expState.draft && !window.confirm("Discard what you're typing in the form?")) return;
      if (settle) {
        const { from, to, cents } = settle.dataset;
        return openExpenseForm(blankPayment(trip, from, to, Number(cents)));
      }
      const item = (expState.items || []).find((x) => x.id === edit.dataset.expEdit);
      if (item) openExpenseForm(draftFrom(item));
    });

    main.addEventListener("submit", (e) => {
      if (!e.target.closest("[data-exp-form]")) return;
      e.preventDefault();
      saveExpense();
    });

    main.addEventListener("input", (e) => {
      const d = expState.draft;
      const el = e.target;
      if (!d || !el.closest("[data-exp-form]")) return;
      document.querySelector("[data-exp-problem]").textContent = "";
      if (el.dataset.exp) {
        d[el.dataset.exp] = el.value;
        if (el.dataset.exp === "currency") {
          d.homeAmount = ""; // it was the old currency's
          drawExpenseForm();
          lookUpDraftRate();
        }
      } else if (el.dataset.expShare !== undefined) {
        d.amounts[el.dataset.expShare] = el.value;
      } else if (el.dataset.expPaidBy !== undefined) {
        d.paidBy = el.value;
      } else if (el.dataset.expTo !== undefined) {
        d.to = el.value;
      } else if (el.dataset.expAmong !== undefined) {
        d.among = [...main.querySelectorAll("[data-exp-among]:checked")].map((x) => x.value);
      } else if (el.dataset.expByAmount !== undefined) {
        d.byAmount = el.checked;
        drawExpenseForm();
      }
      updateDraftHints();
    });

    // Closing the page is the one way to lose an expense entered with no signal.
    window.addEventListener("beforeunload", (e) => {
      if ((expState.items || []).some((x) => x.pending)) e.preventDefault();
    });
  }

  function setupExpenses(trip) {
    expState.trip = trip;
    TravelSite.onAuthChange((user) => {
      if (expState.unsub) expState.unsub();
      Object.assign(expState, { signedIn: !!user, items: null, error: null, draft: null, message: "", unsub: null });
      if (user) {
        expState.unsub = TravelSite.watchCollection(
          expensePath(trip),
          (items) => {
            expState.items = items;
            expState.error = null;
            drawExpenseBody();
          },
          (err) => {
            expState.error = err.code === "permission-denied" ? err.code : "other";
            drawExpenseBody();
          }
        );
      }
      drawExpenseForm();
      drawExpenseBody();
    });
  }

  function renderExpenses(trip) {
    setupPeople(trip, () => {
      drawExpenseForm();
      drawExpenseBody();
    });
    setupExpenses(trip);
    setTimeout(() => {
      const main = document.getElementById("main");
      if (main && !main.dataset.expensesWired) {
        main.dataset.expensesWired = "1";
        wireExpenses(main);
      }
      drawExpenseBody();
    }, 0);
    return `<h1>Expenses</h1>
      <div class="exp-buttons" id="exp-actions"></div>
      <p class="exp-problem" role="alert" id="exp-message"></p>
      <div id="exp-form"></div>
      <div id="exp-body"></div>`;
  }

  // ---------------------------------------------------------- editable records
  //
  // The activities page proved the shape: a record lives in data.json, where a
  // booking confirmation put it, and anything typed on the page is kept as a
  // per-field override beside it rather than as a copy. Stays, flights, car hires
  // and public-transport legs work the same way here, sharing one document:
  //
  //   recordEdits/<slug> = { accommodation: { <key>: {field: value} }, flights: …,
  //                          carRental: …, publicTransport: … }
  //
  // Storing only what differs is the whole point: data.json stays authoritative
  // wherever it has not been contradicted, so a confirmation transcribed into it
  // later still comes through on every field nobody has overridden.
  //
  // `remarks` is deliberately absent from every field list — each of these cards
  // already carries the editable note box, and one place to write is enough.
  // `perPerson` is absent too: who shares a cost is the split's job.
  const RECORD_TYPES = {
    accommodation: {
      label: "stay",
      key: (x) => stayAttachKey(x),
      fields: [
        { f: "name", label: "Hotel", type: "text" },
        { f: "city", label: "Place", type: "text" },
        { f: "address", label: "Address", type: "text" },
        { f: "phone", label: "Phone", type: "text" },
        { f: "checkIn", label: "Check-in date", type: "date" },
        { f: "checkOut", label: "Check-out date", type: "date" },
        { f: "nights", label: "Nights", type: "int" },
        { f: "total", label: "Total", type: "money" },
        { f: "pricePerNight", label: "Per night", type: "money" },
        { f: "reservationSite", label: "Booked with", type: "text" },
        { f: "bookingNo", label: "Booking No", type: "text" },
        { f: "rooms", label: "Rooms", type: "int" },
        { f: "persons", label: "Pax", type: "int" },
        { f: "roomType", label: "Room type", type: "text" },
        { f: "checkInFrom", label: "Check-in from", type: "time" },
        { f: "checkInTo", label: "Check-in until", type: "time" },
        { f: "checkOutUntil", label: "Check-out until", type: "time" },
        { f: "laundry", label: "Laundry", type: "text" },
        { f: "meal", label: "Meal", type: "text" },
        { f: "parking", label: "Parking", type: "text" },
        { f: "parkingNote", label: "Parking note", type: "text" },
        { f: "prepaid", label: "Prepaid", type: "yesno" },
        { f: "payAtProperty", label: "Pay at property", type: "text" },
        { f: "cancellation", label: "Cancellation", type: "text" },
      ],
    },
    flights: {
      label: "flight",
      key: (x) => flightAttachKey(x),
      fields: [
        { f: "type", label: "Leg", type: "text" },
        { f: "airline", label: "Airline", type: "text" },
        { f: "flightNo", label: "Flight No", type: "text" },
        { f: "date", label: "Date", type: "date" },
        { f: "from", label: "From", type: "text" },
        { f: "fromTerminal", label: "From terminal", type: "text" },
        { f: "departTime", label: "Departs", type: "time" },
        { f: "to", label: "To", type: "text" },
        { f: "toTerminal", label: "To terminal", type: "text" },
        { f: "arriveTime", label: "Arrives", type: "time" },
        { f: "arrivesNextDay", label: "Arrives next day", type: "yesno" },
        { f: "duration", label: "Duration", type: "text" },
        { f: "cost", label: "Fare", type: "moneyCur" },
      ],
    },
    carRental: {
      label: "car hire",
      key: (x) => carRentalKey(x),
      // The running costs have their own editor and `costs` is left to it.
      fields: [
        { f: "company", label: "Company", type: "text" },
        { f: "vehicle", label: "Vehicle", type: "text" },
        { f: "reservationSite", label: "Booked with", type: "text" },
        { f: "bookingNo", label: "Booking No", type: "text" },
        { f: "pickUpPlace", label: "Pick-up place", type: "text" },
        { f: "pickUpDate", label: "Pick-up date", type: "date" },
        { f: "pickUpTime", label: "Pick-up time", type: "time" },
        { f: "dropOffPlace", label: "Drop-off place", type: "text" },
        { f: "dropOffDate", label: "Drop-off date", type: "date" },
        { f: "dropOffTime", label: "Drop-off time", type: "time" },
        // The hire fee. Fuel, tolls and parking are rolled up from the driving
        // log and stay out of here, so the two can never disagree.
        { f: "costsRental", label: "Rental fee", type: "money" },
      ],
    },
    publicTransport: {
      label: "leg",
      key: (x) => ptKey(x),
      fields: [
        { f: "mode", label: "Mode", type: "text" },
        { f: "company", label: "Company", type: "text" },
        { f: "operatedBy", label: "Operated by", type: "text" },
        { f: "date", label: "Date", type: "date" },
        { f: "from", label: "From", type: "text" },
        { f: "fromStation", label: "From station", type: "text" },
        { f: "fromAddress", label: "From address", type: "text" },
        { f: "departTime", label: "Departs", type: "time" },
        { f: "to", label: "To", type: "text" },
        { f: "toStation", label: "To station", type: "text" },
        { f: "toAddress", label: "To address", type: "text" },
        { f: "arriveTime", label: "Arrives", type: "time" },
        { f: "persons", label: "Pax", type: "int" },
        { f: "total", label: "Total", type: "moneyCur" },
        { f: "reservationSite", label: "Booked with", type: "text" },
        { f: "bookingNo", label: "Booking No", type: "text" },
      ],
    },
  };

  // Nested corners of the schema, flattened so one form can edit them and folded
  // back on save. `reservation.refs` is left alone — a list, not a single value.
  function flattenRecord(item) {
    const r = item.reservation || {};
    const pu = item.pickUp || {};
    const dp = item.dropOff || {};
    return {
      ...item,
      reservationSite: r.site || null,
      bookingNo: r.bookingNo || null,
      pickUpPlace: pu.place || null,
      pickUpDate: pu.date || null,
      pickUpTime: pu.time || null,
      dropOffPlace: dp.place || null,
      dropOffDate: dp.date || null,
      dropOffTime: dp.time || null,
      costsRental: (item.costs && item.costs.rental) != null ? item.costs.rental : null,
    };
  }
  /** Put a flattened override back into the shape the renderers read. */
  function unflattenRecord(merged) {
    const out = { ...merged };
    if (merged.reservationSite != null || merged.bookingNo != null || merged.reservation) {
      out.reservation = {
        ...(merged.reservation || {}),
        site: merged.reservationSite,
        bookingNo: merged.bookingNo,
      };
    }
    if (merged.costsRental != null || merged.costs) {
      out.costs = { ...(merged.costs || {}), rental: merged.costsRental };
    }
    ["pickUp", "dropOff"].forEach((side) => {
      const P = side === "pickUp" ? "pickUp" : "dropOff";
      if (merged[P + "Place"] != null || merged[P + "Date"] != null || merged[side]) {
        out[side] = {
          ...(merged[side] || {}),
          place: merged[P + "Place"],
          date: merged[P + "Date"],
          time: merged[P + "Time"],
        };
      }
    });
    return out;
  }

  const recordState = {
    trip: null,
    doc: null,
    signedIn: false,
    denied: false,
    editingKey: null, // "<section>/<key>" of the one card open for editing
    draft: null, // a new record, unsaved, so Cancel leaves nothing behind
    unsub: null,
    rerender: null,
  };

  function recordEditsPath(trip) {
    return "recordEdits/" + (trip.slug || trip.title || "trip");
  }
  function recordOverrides(section) {
    const d = recordState.doc;
    return (d && d[section]) || {};
  }
  function recordCanEdit() {
    return recordState.signedIn && !recordState.denied;
  }
  function recordEditId(section, key) {
    return `${section}/${key}`;
  }

  /**
   * One record as the page should show it: data.json underneath, the page's own
   * edits on top, and `edited` recording what the file said wherever the two
   * disagree — so a value a document put there is never silently replaced.
   */
  function withRecordEdits(section, item) {
    const spec = RECORD_TYPES[section];
    const key = spec.key(item);
    const flat = flattenRecord(item);
    const o = recordOverrides(section)[key] || {};
    const merged = { ...flat, edited: {} };
    Object.keys(o).forEach((f) => {
      if (o[f] === undefined) return;
      merged[f] = o[f];
      if (flat[f] != null && flat[f] !== "" && flat[f] !== o[f]) merged.edited[f] = flat[f];
    });
    const out = unflattenRecord(merged);
    out.recordKey = key;
    out.recordSection = section;
    out.edited = merged.edited;
    return out;
  }
  /**
   * Records added on the page rather than booked ahead — a hotel taken when a
   * plan changed, a train nobody foresaw. They live whole in
   * `recordEdits/<slug>.added.<section>`, since no file records them; the ones
   * from data.json keep only their differences. Same split as the activities page.
   */
  function addedRecords(section) {
    const d = recordState.doc;
    const list = (d && d.added && d.added[section]) || [];
    return list.map((x) => ({
      ...x,
      recordKey: attachSlug(`${section}-added-${x.id}`),
      recordSection: section,
      addedId: x.id,
      edited: {},
    }));
  }
  /** Every record of a section: data.json's with edits applied, then the added ones. */
  function editedList(section, items) {
    return (items || []).map((x) => withRecordEdits(section, x)).concat(addedRecords(section));
  }
  function newRecordId() {
    return "r" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }
  /** A blank record of a section, held in state until Save writes it. */
  function draftRecord(section, trip) {
    const id = newRecordId();
    const base = {
      accommodation: { name: "New stay", nights: 1 },
      flights: { type: "Flight" },
      carRental: { company: "New hire" },
      publicTransport: { mode: "Train", currency: trip.tripCurrency || trip.homeCurrency || null },
    }[section];
    return {
      ...base,
      id: id,
      addedId: id,
      recordKey: attachSlug(`${section}-added-${id}`),
      recordSection: section,
      edited: {},
      isDraft: true,
    };
  }
  /** "+ Add" for a section, or nothing at all when signed out. */
  function recordAddBtn(section, label) {
    if (!recordCanEdit()) return "";
    return `<div class="todo-add"><button type="button" class="todo-edit-btn"
      data-record-add="${escapeHtml(section)}">+ Add ${escapeHtml(label)}</button></div>`;
  }

  /**
   * Edit — and Remove for a record the page itself added, since only those are
   * the page's to delete. One from data.json belongs to the file.
   */
  function recordEditBtn(section, key, addedId) {
    if (!recordCanEdit()) return "";
    const id = recordEditId(section, key);
    if (recordState.editingKey === id) return "";
    return `<span class="cost-actions"><button type="button" class="todo-edit-btn"
      data-record-edit="${escapeHtml(id)}">Edit</button>${
      addedId
        ? `<button type="button" class="todo-edit-btn todo-edit-cancel"
             data-record-remove="${escapeHtml(id)}">Remove</button>`
        : ""
    }</span>`;
  }
  /** Marks a record as one the page added, so its provenance is never in doubt. */
  function recordOriginTag(item) {
    return item && item.addedId ? `<div class="activity-origin">Added on the trip</div>` : "";
  }
  /** A section's records plus any unsaved new one, so the draft renders as a card. */
  function withDraft(section, list) {
    const d = recordState.draft;
    return d && d.recordSection === section ? list.concat([d]) : list;
  }
  function recordIsEditing(section, key) {
    return recordCanEdit() && recordState.editingKey === recordEditId(section, key);
  }

  /** The whole record as a form, in the same shape the activities editor uses. */
  function recordEditForm(section, item, trip) {
    const spec = RECORD_TYPES[section];
    const flat = flattenRecord(item);
    // The record's own currency comes first and is always offered: a leg booked
    // in euros on a trip priced in yen would otherwise be silently rewritten to
    // one of the trip's two currencies the moment it was saved.
    const currencies = [
      ...new Set([flat.currency, trip.tripCurrency, trip.homeCurrency].filter(Boolean)),
    ];
    const val = (v) => (v == null ? "" : escapeHtml(String(v)));
    const id = recordEditId(section, item.recordKey);
    const row = (s) => {
      const inputId = `${item.recordKey}-${s.f}`;
      let input;
      if (s.type === "yesno") {
        input = `<select class="cost-input" data-record-field="${escapeHtml(s.f)}" id="${escapeHtml(inputId)}">
          <option value=""${flat[s.f] == null ? " selected" : ""}>—</option>
          <option value="yes"${flat[s.f] === true ? " selected" : ""}>Yes</option>
          <option value="no"${flat[s.f] === false ? " selected" : ""}>No</option>
        </select>`;
      } else if (s.type === "moneyCur") {
        input = `<span class="activity-cost-edit">
          <input type="number" step="0.01" min="0" class="cost-input"
            data-record-field="${escapeHtml(s.f)}" id="${escapeHtml(inputId)}" value="${val(flat[s.f])}" />
          <select class="cost-input" data-record-field="currency" aria-label="Currency">
            ${currencies
              .map(
                (c) =>
                  `<option value="${escapeHtml(c)}"${
                    c === (flat.currency || trip.tripCurrency) ? " selected" : ""
                  }>${escapeHtml(c)}</option>`
              )
              .join("")}
          </select>
        </span>`;
      } else if (s.type === "money" || s.type === "int") {
        input = `<input type="number" step="${s.type === "int" ? "1" : "0.01"}" min="0"
          class="cost-input" data-record-field="${escapeHtml(s.f)}"
          id="${escapeHtml(inputId)}" value="${val(flat[s.f])}" />`;
      } else {
        input = `<input type="${s.type === "text" ? "text" : s.type}"
          class="cost-input activity-field-input" data-record-field="${escapeHtml(s.f)}"
          id="${escapeHtml(inputId)}" value="${val(flat[s.f])}" />`;
      }
      const was =
        item.edited && item.edited[s.f] != null
          ? ` <span class="stay-rate">booking: ${escapeHtml(String(item.edited[s.f]))}</span>`
          : "";
      return `<dt><label for="${escapeHtml(inputId)}">${s.label}:</label></dt><dd>${input}${was}</dd>`;
    };
    return `<form class="activity-edit" data-record-form="${escapeHtml(id)}">
      <dl>${spec.fields.map(row).join("")}</dl>
      <p class="section-note">Emptying a box drops that field back to what
        <code>data.json</code> records, so a booking confirmation added later still
        comes through. Remarks and who shares the cost have their own controls.</p>
      <div class="cost-actions">
        <button type="button" class="todo-edit-btn" data-record-save>Save</button>
        <button type="button" class="todo-edit-btn todo-edit-cancel" data-record-cancel>Cancel</button>
      </div>
    </form>`;
  }

  /** What the file says, beside a value the page has overridden. */
  function recordWasEdited(item, f) {
    return item && item.edited && item.edited[f] != null
      ? ` <span class="stay-rate">booking: ${escapeHtml(String(item.edited[f]))}</span>`
      : "";
  }

  function setupRecordEdits(trip, rerender) {
    recordState.trip = trip;
    recordState.doc = null;
    recordState.denied = false;
    recordState.editingKey = null;
    recordState.draft = null;
    recordState.rerender = rerender;
    recordState.signedIn = !!TravelSite.currentUser();
    TravelSite.onAuthChange((user) => {
      if (recordState.unsub) {
        recordState.unsub();
        recordState.unsub = null;
      }
      recordState.signedIn = !!user;
      recordState.doc = null;
      recordState.denied = false;
      recordState.editingKey = null;
      if (user) {
        recordState.unsub = TravelSite.watchDoc(
          recordEditsPath(trip),
          (data) => {
            recordState.doc = data;
            recordState.denied = false;
            if (rerender) rerender();
          },
          () => {
            // Refused by the rules — show data.json alone rather than nothing.
            recordState.doc = null;
            recordState.denied = true;
            if (rerender) rerender();
          }
        );
      }
      if (rerender) rerender();
    });
  }

  function wireRecordEdits(main, trip) {
    main.addEventListener("click", (e) => {
      if (!recordCanEdit()) return;

      const btn = e.target.closest("[data-record-edit]");
      if (btn) {
        recordState.editingKey = btn.dataset.recordEdit;
        recordState.draft = null;
        splitState.editing = false; // one editor at a time, as on the activities page
        if (recordState.rerender) recordState.rerender();
        return;
      }
      const add = e.target.closest("[data-record-add]");
      if (add) {
        const section = add.dataset.recordAdd;
        recordState.draft = draftRecord(section, trip);
        recordState.editingKey = recordEditId(section, recordState.draft.recordKey);
        splitState.editing = false;
        if (recordState.rerender) recordState.rerender();
        return;
      }
      if (e.target.closest("[data-record-cancel]")) {
        recordState.editingKey = null;
        recordState.draft = null;
        if (recordState.rerender) recordState.rerender();
        return;
      }
      const del = e.target.closest("[data-record-remove]");
      if (del) {
        const [section, key] = (del.dataset.recordRemove || "").split(/\/(.+)/);
        const rec = addedRecords(section).find((x) => x.recordKey === key);
        if (!rec || !window.confirm(`Remove ${recordTitle(section, rec)}?`)) return;
        const doc = { ...(recordState.doc || {}) };
        const added = { ...(doc.added || {}) };
        added[section] = (added[section] || []).filter((x) => x.id !== rec.addedId);
        doc.added = added;
        recordState.doc = doc;
        TravelSite.writeDoc(recordEditsPath(trip), doc).catch((err) =>
          console.warn("Couldn't remove the record:", err)
        );
        logAction(trip, `removed ${RECORD_TYPES[section].label}`, recordTitle(section, rec));
        recordState.editingKey = null;
        if (recordState.rerender) recordState.rerender();
        return;
      }
      const save = e.target.closest("[data-record-save]");
      if (save) {
        const form = save.closest("[data-record-form]");
        const [section, key] = (form.dataset.recordForm || "").split(/\/(.+)/);
        const spec = RECORD_TYPES[section];
        if (!spec) return;
        // Added on the page, or from data.json? The two are stored differently.
        const draft = recordState.draft;
        const isDraft = !!(draft && draft.recordKey === key);
        const existingAdded = addedRecords(section).find((x) => x.recordKey === key);
        const source = isDraft
          ? {}
          : existingAdded || sectionItems(trip, section).find((x) => spec.key(x) === key);
        if (!source) return;
        const flat = flattenRecord(source);

        const typed = {};
        form.querySelectorAll("[data-record-field]").forEach((el) => {
          const f = el.dataset.recordField;
          const raw = (el.value || "").trim();
          const kind = (spec.fields.find((s) => s.f === f) || {}).type;
          if (kind === "yesno") typed[f] = raw === "" ? null : raw === "yes";
          else if (kind === "int" || kind === "money" || kind === "moneyCur")
            typed[f] = raw === "" ? null : Number(raw);
          else typed[f] = raw === "" ? null : raw;
        });
        // A currency alone says nothing without an amount beside it.
        if ("total" in typed && typed.total == null) delete typed.currency;

        const doc = { ...(recordState.doc || {}) };

        if (isDraft || existingAdded) {
          // Nothing else records these, so store them whole — including the
          // emptied fields, which here really do mean blank.
          const id = isDraft ? draft.id : existingAdded.addedId;
          const added = { ...(doc.added || {}) };
          const list = (added[section] || []).slice();
          const next = unflattenRecord({ ...typed, id: id });
          const i = list.findIndex((x) => x.id === id);
          if (i > -1) list[i] = next;
          else list.push(next);
          added[section] = list;
          doc.added = added;
          logAction(
            trip,
            `${isDraft ? "added" : "edited"} ${spec.label}`,
            recordTitle(section, typed)
          );
        } else {
          const diff = {};
          Object.keys(typed).forEach((f) => {
            const was = flat[f] == null || flat[f] === "" ? null : flat[f];
            // An emptied box means "nothing to add here", not "this is blank", so it
            // reverts to data.json rather than shadowing it with a null.
            if (typed[f] == null) return;
            if (typed[f] !== was) diff[f] = typed[f];
          });
          const bucket = { ...(doc[section] || {}) };
          if (Object.keys(diff).length) bucket[key] = diff;
          else delete bucket[key];
          doc[section] = bucket;
          logAction(trip, `edited ${spec.label}`, recordTitle(section, flat));
        }

        recordState.doc = doc; // optimistic
        TravelSite.writeDoc(recordEditsPath(trip), doc).catch((err) =>
          console.warn("Couldn't save the edit:", err)
        );
        recordState.editingKey = null;
        recordState.draft = null;
        if (recordState.rerender) recordState.rerender();
      }
    });
  }

  /** The items of one section, wherever the schema keeps them. */
  function sectionItems(trip, section) {
    if (section === "accommodation") return trip.accommodation || [];
    if (section === "flights") return trip.flights || [];
    const t = trip.transport || {};
    if (section === "carRental") return t.carRental || [];
    if (section === "publicTransport") return t.publicTransport || [];
    return [];
  }
  /** Something to name the record by in the activity trail. */
  function recordTitle(section, flat) {
    if (section === "accommodation") return flat.name || flat.city || "stay";
    if (section === "flights")
      return `${flat.flightNo || flat.airline || "flight"} ${flat.from || ""}–${flat.to || ""}`;
    if (section === "carRental") return flat.company || "car hire";
    return `${flat.mode || "leg"} ${flat.from || ""}–${flat.to || ""}`;
  }

  // Each stay's own key for attached files — name + check-in, so two stays at the
  // same property on different dates keep separate folders.
  function stayAttachKey(a) {
    return attachSlug(`${a.name || a.city || "stay"}-${a.checkIn || ""}`);
  }

  // A flight's own key for notes and attached files — flight number + date, so a
  // return leg or a repeated route stays separate.
  function flightAttachKey(f) {
    return attachSlug(`flight-${f.flightNo || f.airline || "leg"}-${f.date || ""}-${f.from || ""}`);
  }

  // An overview day's key for its remarks. Keyed on the date rather than the day
  // number, so inserting a day later doesn't shift every note onto the wrong day.
  function dayNoteKey(o) {
    return attachSlug(`day-${o.date || o.day}`);
  }

  /** A flight in full — terminals, check-in, its note and its tickets. */
  function flightCard(f, trip) {
    const c = checkIn(f, trip.checkInLeadHours);
    const stop = (time, name, terminal, extraNote) => `
      <div class="flight-stop">
        <div class="flight-time">${escapeHtml(time || "—")}</div>
        <div>
          <div class="flight-port">${escapeHtml(name || "")}</div>
          ${terminal ? `<div class="flight-terminal">${escapeHtml(terminal)}</div>` : ""}
          ${extraNote ? `<div class="flight-nextday">${extraNote}</div>` : ""}
        </div>
      </div>`;

    // The key is the one data.json's own values give, so editing a flight number
    // cannot detach its note or its boarding passes.
    const key = f.recordKey || flightAttachKey(f);
    if (recordIsEditing("flights", key)) {
      return `<div class="flight-card"><div class="flight-card-body">
        ${recordEditForm("flights", f, trip)}
      </div></div>`;
    }

    return `
      <div class="flight-card">
        <div class="flight-card-head">
          <span class="flight-type">${escapeHtml(f.type || "Flight")}</span>
          <span class="flight-date">${longDate(f.date)}</span>
          ${f.duration ? `<span class="flight-duration">${escapeHtml(f.duration)}</span>` : ""}
          ${recordEditBtn("flights", key, f.addedId)}
        </div>
        ${recordOriginTag(f)}
        <div class="flight-card-body">
          ${stop(f.departTime, f.from, f.fromTerminal, null)}
          ${stop(f.arriveTime, f.to, f.toTerminal, f.arrivesNextDay ? "Arrives next day" : null)}
          <div class="flight-card-foot">
            <span>${escapeHtml(f.airline || "")}${
      f.flightNo ? ` · <strong>${escapeHtml(f.flightNo)}</strong>` : ""
    }</span>
            ${
              c
                ? `<span class="flight-checkin">Check-in from <strong>${escapeHtml(c.time)}</strong>${
                    c.dayOffset < 0 ? " (prev day)" : ""
                  }</span>`
                : ""
            }
          </div>
          ${stayNoteHtml(key, `${f.type || "Flight"} ${f.from || ""} to ${f.to || ""}`)}
          ${attachmentsHtml("flight", key, "Tickets & documents")}
        </div>
      </div>`;
  }

  // A stay's or flight's remark, editable in place. Like the to-do list it lives in
  // Firestore (stayNotes/<slug> = { byKey: { <key>: "text" } }, the doc name kept
  // from when only stays had notes), seeded from data.json's `remarks`, shared live
  // across the signed-in group and private to the allow-list — a booking note often
  // carries payment or arrival detail, so it is treated like the rest of the private
  // layer rather than left on the public page. Stay and flight keys can't collide,
  // so one flat map serves both.
  const stayNotesState = {
    trip: null,
    doc: null,
    signedIn: false,
    seeded: false,
    unsub: null,
    rerender: null,
  };
  function stayNotesPath(trip) {
    return "stayNotes/" + (trip.slug || trip.title || "trip");
  }
  function stayNotesSeed(trip) {
    const byKey = {};
    (trip.accommodation || []).forEach((a) => {
      if (a.remarks) byKey[stayAttachKey(a)] = a.remarks;
    });
    (trip.flights || []).forEach((f) => {
      if (f.remarks) byKey[flightAttachKey(f)] = f.remarks;
    });
    const tr = trip.transport || {};
    (tr.carRental || []).forEach((c) => {
      if (c.remarks) byKey[carRentalKey(c)] = c.remarks;
    });
    (tr.publicTransport || []).forEach((p) => {
      if (p.remarks) byKey[ptKey(p)] = p.remarks;
    });
    (trip.activities || []).forEach((a) => {
      if (a.remarks) byKey[activityKey(a)] = a.remarks;
    });
    // A day had two places to write a remark — the whole-day `remarks` and a
    // per-slot one. They are one note now, so the seed folds any slot remark in
    // under its slot's name rather than losing it.
    (trip.overview || []).forEach((o) => {
      const parts = [];
      if (o.remarks) parts.push(o.remarks);
      const sr = o.slotRemarks || {};
      [
        ["morning", "Morning"],
        ["afternoon", "Afternoon"],
        ["evening", "Evening"],
      ].forEach(([k, label]) => {
        if (sr[k]) parts.push(`${label}: ${sr[k]}`);
      });
      if (parts.length) byKey[dayNoteKey(o)] = parts.join("\n");
    });
    return byKey;
  }
  function stayNotesMap() {
    if (stayNotesState.denied) return {};
    const d = stayNotesState.doc;
    if (d && d.byKey) return d.byKey;
    return stayNotesSeed(stayNotesState.trip);
  }
  function writeStayNotes(byKey) {
    stayNotesState.doc = { byKey: byKey }; // optimistic
    TravelSite.writeDoc(stayNotesPath(stayNotesState.trip), { byKey: byKey }).catch((e) =>
      console.warn("Couldn't save the stay note:", e)
    );
  }
  // Backfill any seed text the stored doc has never seen, rather than seeding only
  // when the doc is missing entirely. The doc is created the first time anyone
  // signs in, so anything added to the seed afterwards — flights and overview days
  // were — would otherwise stay invisible to signed-in travellers while still
  // showing on the public page. A note the user cleared is stored as "" rather
  // than removed, so backfilling can tell "never had one" from "emptied on
  // purpose" and won't resurrect it.
  function maybeSeedStayNotes() {
    if (!stayNotesState.signedIn || stayNotesState.seeded) return;
    stayNotesState.seeded = true;
    const seed = stayNotesSeed(stayNotesState.trip);
    const current = (stayNotesState.doc && stayNotesState.doc.byKey) || {};
    const merged = { ...current };
    let added = 0;
    Object.keys(seed).forEach((k) => {
      if (merged[k] === undefined) {
        merged[k] = seed[k];
        added += 1;
      }
    });
    if (added || stayNotesState.doc === null) writeStayNotes(merged);
  }
  // Renders nothing when signed out, so the public page is unchanged.
  function stayNoteHtml(key, label) {
    if (!stayNotesState.signedIn || stayNotesState.denied) return "";
    const text = stayNotesMap()[key];
    return `<div class="stay-note" data-stay-key="${escapeHtml(key)}" data-stay-label="${escapeHtml(
      label || key
    )}">
      <div class="stay-note-text">${
        text ? multiline(text) : `<span class="attach-empty">No remarks yet.</span>`
      }</div>
      <button type="button" class="todo-edit-btn" data-stay-note-edit>Edit</button>
    </div>`;
  }
  function wireStayNotes(main) {
    main.addEventListener("click", (e) => {
      const editBtn = e.target.closest("[data-stay-note-edit]");
      const saveBtn = e.target.closest("[data-stay-note-save]");
      const cancelBtn = e.target.closest("[data-stay-note-cancel]");
      if (!editBtn && !saveBtn && !cancelBtn) return;
      if (!stayNotesState.signedIn) return;
      const box = (editBtn || saveBtn || cancelBtn).closest(".stay-note");
      const key = box.dataset.stayKey;

      if (editBtn) {
        const cur = stayNotesMap()[key] || "";
        box.innerHTML = `<textarea class="todo-remarks-input" rows="3">${escapeHtml(cur)}</textarea>
          <div class="todo-edit-actions">
            <button type="button" class="todo-edit-btn" data-stay-note-save>Save</button>
            <button type="button" class="todo-edit-btn todo-edit-cancel" data-stay-note-cancel>Cancel</button>
          </div>`;
        const ta = box.querySelector("textarea");
        ta.focus();
        ta.setSelectionRange(ta.value.length, ta.value.length);
        return;
      }
      if (saveBtn) {
        const byKey = { ...stayNotesMap() };
        const before = byKey[key] || "";
        // "" records an intentionally empty note, so the backfill above won't put
        // the data.json text back the next time the page loads.
        byKey[key] = box.querySelector("textarea").value.trim();
        writeStayNotes(byKey);
        if (byKey[key] !== before) {
          logAction(
            stayNotesState.trip,
            byKey[key] ? (before ? "edited remark" : "added remark") : "cleared remark",
            box.dataset.stayLabel || key
          );
        }
      }
      if (stayNotesState.rerender) stayNotesState.rerender();
    });
  }
  function setupStayNotes(trip, rerender) {
    stayNotesState.trip = trip;
    stayNotesState.doc = null;
    stayNotesState.denied = false;
    stayNotesState.seeded = false;
    stayNotesState.rerender = rerender;
    stayNotesState.signedIn = !!TravelSite.currentUser();
    TravelSite.onAuthChange((user) => {
      if (stayNotesState.unsub) {
        stayNotesState.unsub();
        stayNotesState.unsub = null;
      }
      stayNotesState.signedIn = !!user;
      stayNotesState.doc = null;
      stayNotesState.denied = false;
      if (user) {
        stayNotesState.unsub = TravelSite.watchDoc(
          stayNotesPath(trip),
          (data) => {
            stayNotesState.doc = data;
            stayNotesState.denied = false;
            maybeSeedStayNotes();
            if (rerender) rerender();
          },
          () => {
            // Refused by the rules — this account has no business seeing the
            // notes, so show none rather than falling back to the seed.
            stayNotesState.doc = null;
            stayNotesState.denied = true;
            if (rerender) rerender();
          }
        );
      }
      if (rerender) rerender();
    });
  }

  function accommodationHtml(trip) {
    // data.json underneath, anything typed on the page on top, plus any unsaved new one.
    const stays = withDraft("accommodation", editedList("accommodation", trip.accommodation));
    const addStay = recordAddBtn("accommodation", "stay");
    if (!stays.length) return `<h1>Accommodation</h1>${placeholder("stays")}${addStay}`;

    // Nothing priced is not the same claim as costing nothing — a trip whose stays
    // are planned but unbooked has no total yet, and "MYR 0.00" would say they are
    // free. Null until at least one stay carries a price.
    const priced = stays.some((a) => a.total != null);
    const total = priced ? stays.reduce((s, a) => s + (a.total || 0), 0) : null;
    const nights = stays.reduce((s, a) => s + (a.nights || 0), 0);
    const short = (iso) => TravelSite.formatDate(iso, { day: "2-digit", month: "short", year: "numeric" });
    const splitTravellers = has(peopleFor(trip)) && stays.length;

    const dash = (v) => (v == null || v === "" ? "—" : escapeHtml(v));

    // "From 15:00 until 19:00" — "until" matches the check-out wording.
    const checkInValue = (a) => {
      if (!a.checkInFrom) return "—";
      return `From ${a.checkInFrom}${a.checkInTo ? ` until ${a.checkInTo}` : ""}`;
    };

    const paidValue = (a) => {
      if (a.prepaid == null) return "—";
      const cancel = a.cancellation ? escapeHtml(a.cancellation) : null;
      if (a.prepaid) return `Yes${cancel ? ` (${cancel})` : ""}`;
      const bits = [];
      if (a.payAtProperty) bits.push(`Pay ${escapeHtml(a.payAtProperty)} at the property`);
      if (cancel) bits.push(cancel);
      return `No${bits.length ? ` (${bits.join(". ")})` : ""}`;
    };

    /**
     * A booking often carries more than one number — the platform's own booking ID
     * plus whatever reference it was placed under with the supplier or the property.
     * Both matter at the desk, so show every one rather than picking a favourite.
     */
    const reservationValue = (r) => {
      if (!r || !r.site) return "—";
      const numbers = [];
      if (r.bookingNo) numbers.push(`Booking No: ${escapeHtml(r.bookingNo)}`);
      (r.refs || []).forEach((x) => {
        if (x && x.value) numbers.push(`${escapeHtml(x.label || "Ref")}: ${escapeHtml(x.value)}`);
      });
      return `${escapeHtml(r.site)}${
        numbers.length ? ` <span class="stay-refs">(${numbers.join(" · ")})</span>` : ""
      }`;
    };

    // Hotel name links to Maps — search the address when we have one, since a
    // property name alone can be ambiguous.
    const hotelValue = (a) => hotelLink(a) || "—";

    const roomValue = (a) => {
      const count = [];
      if (a.rooms) count.push(`${a.rooms} room${a.rooms > 1 ? "s" : ""}`);
      if (a.persons) count.push(`${a.persons} pax`);
      const label = [a.roomType, count.join(" · ")].filter(Boolean).join(" · ");
      return label || "—";
    };

    const was = (a, f) => recordWasEdited(a, f);
    const detailRows = (a) => [
      ["Hotel", hotelValue(a) + was(a, "name")],
      ["Address", (a.address ? dash(a.address) : "—") + was(a, "address")],
      ["Reservation", reservationValue(a.reservation) + was(a, "bookingNo")],
      ["Room Type", roomValue(a) + was(a, "roomType")],
      ["Check-In", checkInValue(a) + was(a, "checkInFrom")],
      [
        "Check-Out",
        (a.checkOutUntil ? `Until ${escapeHtml(a.checkOutUntil)}` : "—") + was(a, "checkOutUntil"),
      ],
      [
        "Phone",
        // The property's own line, not anyone's personal number — the one thing
        // you want when you are late or lost, so make it tappable.
        a.phone
          ? `<a href="tel:${escapeHtml(String(a.phone).replace(/[^+0-9]/g, ""))}">${escapeHtml(
              a.phone
            )}</a>${was(a, "phone")}`
          : "—",
      ],
      ["Laundry", dash(a.laundry) + was(a, "laundry")],
      // No meal recorded means nobody has checked, which is "—". "N/A" is the
      // stronger claim that the property was asked and does not serve one, so it
      // has to be typed rather than inferred from a blank.
      ["Meal", dash(a.meal) + was(a, "meal")],
      // Rate and conditions belong beside "Paid"/"Free", not buried in the notes.
      [
        "Parking",
        (a.parking
          ? `${escapeHtml(a.parking)}${a.parkingNote ? ` (${escapeHtml(a.parkingNote)})` : ""}`
          : "—") + was(a, "parking"),
      ],
      ["Paid", paidValue(a) + was(a, "cancellation")],
    ];

    let out = `
      <h1>Accommodation</h1>
      <p class="subtitle">${stays.length} stay${stays.length === 1 ? "" : "s"} · ${nights} night${
      nights === 1 ? "" : "s"
    }${priced ? ` · ${home(total, trip)} total` : ""}</p>

      <div class="table-wrap">
        <table class="stay-table">
          <tbody>${stays
            .map(
              (a) => `<tr>
                <td class="stay-summary">
                  <div class="stay-place">${escapeHtml(a.city || "")}</div>
                  <div class="stay-dates">${short(a.checkIn)} – ${short(a.checkOut)}, ${a.nights} night${
                a.nights > 1 ? "s" : ""
              }</div>
                  <div class="stay-price">${home(a.total, trip)}${
                a.pricePerNight != null && a.nights > 1
                  ? ` <span class="stay-rate">(${home(a.pricePerNight, trip)} / night)</span>`
                  : ""
              }</div>
                  ${recordOriginTag(a)}
                  ${recordEditBtn("accommodation", a.recordKey, a.addedId)}
                </td>
                <td class="stay-detail">
                  ${
                    recordIsEditing("accommodation", a.recordKey)
                      ? recordEditForm("accommodation", a, trip)
                      : `<dl>${detailRows(a)
                          .map(([k, v]) => `<dt>${k}:</dt><dd>${v}</dd>`)
                          .join("")}</dl>`
                  }
                  ${stayNoteHtml(a.recordKey, a.name || a.city || "stay")}
                  ${attachmentsHtml("accommodation", a.recordKey, "Booking files")}
                </td>
              </tr>`
            )
            .join("")}</tbody>
        </table>
      </div>
      ${addStay}`;

    if (splitTravellers) {
      const people = peopleFor(trip);
      // Each share is the stay's cost over whoever is ticked, so it follows both
      // the price and the traveller list rather than being stored and going stale.
      const rows = stays.map((a) => {
        const key = a.recordKey;
        const who = splitFor(key, a.perPerson, trip);
        return {
          key,
          label: a.city || a.name || "",
          total: a.total,
          who,
          share: a.total != null && who.length ? a.total / who.length : null,
        };
      });
      const totals = people.map((t) =>
        rows.reduce((s, r) => s + (r.who.includes(t) && r.share != null ? r.share : 0), 0)
      );
      out += `
        <h2 class="split-head">Split per traveller ${splitEditControls()}</h2>
        <p class="section-note">${
          splitState.editing
            ? "Tick whoever shares each stay, then Save — each share is the price divided between them."
            : "N/A — paid directly at the property, or cost not shared."
        }</p>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Stay</th><th class="num">Price</th>${people
              .map((t) => `<th class="num">${escapeHtml(t)}</th>`)
              .join("")}</tr></thead>
            <tbody>${rows
              .map(
                (r) => `<tr data-split-item="${escapeHtml(r.key)}" data-split-scope="item">
                  <td>${escapeHtml(r.label)}</td>
                  <td class="num">${r.total != null ? home(r.total, trip) : "N/A"}</td>
                  ${people
                    .map((t) => {
                      if (splitState.editing) {
                        return `<td class="num"><input type="checkbox" class="split-check attach-check"
                          data-split-scope="item"
                          data-split-key="${escapeHtml(r.key)}" data-traveller="${escapeHtml(t)}"${
                          r.who.includes(t) ? " checked" : ""
                        } aria-label="${escapeHtml(t)} shares ${escapeHtml(r.label)}" /></td>`;
                      }
                      if (!r.who.includes(t)) return `<td class="num">N/A</td>`;
                      return `<td class="num">${r.share != null ? home(r.share, trip) : "—"}</td>`;
                    })
                    .join("")}</tr>`
              )
              .join("")}</tbody>
            <tfoot><tr><td>Total</td>
              <td class="num">${home(total, trip)}</td>
              ${totals.map((v) => `<td class="num">${home(v, trip)}</td>`).join("")}
            </tr></tfoot>
          </table>
        </div>`;
    }

    return out;
  }

  function renderAccommodation(trip) {
    const redraw = () => {
      const main = document.getElementById("main");
      if (main) main.innerHTML = accommodationHtml(trip);
    };
    // Register one attach group per stay, and the editable notes; both redraw the
    // page as sign-in state, the note doc and the file lists arrive.
    setupAttachments(
      trip,
      (trip.accommodation || []).map((a) => ({ kind: "accommodation", key: stayAttachKey(a) })),
      redraw
    );
    setupStayNotes(trip, redraw);
    setupPeople(trip, redraw);
    setupSplits(trip, redraw, "who shares each stay");
    setupRecordEdits(trip, redraw);
    setTimeout(() => {
      const main = document.getElementById("main");
      if (main && !main.dataset.stayNotesWired) {
        main.dataset.stayNotesWired = "1";
        wireStayNotes(main);
        wireSplits(main);
        wireRecordEdits(main, trip);
      }
    }, 0);
    return accommodationHtml(trip);
  }

  // Keys for a car hire and a public-transport leg, so each can carry its own
  // note and documents (rental agreement, ticket) the way a stay or flight does.
  function carRentalKey(c) {
    return attachSlug(`car-${c.company || "hire"}-${(c.pickUp && c.pickUp.date) || ""}`);
  }
  function ptKey(p) {
    return attachSlug(`${p.mode || "leg"}-${p.from || ""}-${p.to || ""}-${p.date || ""}`);
  }
  // Keyed by date, so inserting a driving day can't shift costs onto another leg.
  function drivingLegKey(l) {
    return attachSlug(`leg-${l.date || l.day}`);
  }

  // What the hire car cost, entered on the page during the trip: fuel, tolls and
  // parking per driving day, plus an "others" figure against the hire itself.
  // Firestore, so the group shares one set of numbers — the same private basis as
  // the notes, since data.json can't be written to from a static page.
  //   carCosts/<slug> = { byLeg: { <legKey>: {fuel, toll, parking} },
  //                       byCar: { <carKey>: {others} } }
  const carCostState = {
    trip: null,
    doc: null,
    signedIn: false,
    unsub: null,
    rerender: null,
    editing: false, // costs are read-only until asked for, so a stray key can't change a figure
    denied: false, // refused by the rules: read-only, whatever the sign-in says
  };
  const CAR_LEG_FIELDS = [
    ["fuel", "Fuel"],
    ["toll", "Road toll"],
    ["parking", "Parking"],
  ];
  function carCostsPath(trip) {
    return "carCosts/" + (trip.slug || trip.title || "trip");
  }
  function carCostDoc() {
    const d = carCostState.doc;
    return { byLeg: (d && d.byLeg) || {}, byCar: (d && d.byCar) || {} };
  }
  function legCost(key, field) {
    const v = carCostDoc().byLeg[key];
    return v && v[field] != null ? v[field] : null;
  }
  function carOthers(key) {
    const v = carCostDoc().byCar[key];
    return v && v.others != null ? v.others : null;
  }
  /** Total of one field across every driving leg, or null if nothing is entered. */
  function legCostTotal(legs, field) {
    const vals = legs.map((l) => legCost(drivingLegKey(l), field)).filter((v) => v != null);
    return vals.length ? vals.reduce((s, v) => s + v, 0) : null;
  }
  function writeCarCosts(next) {
    carCostState.doc = next; // optimistic
    TravelSite.writeDoc(carCostsPath(carCostState.trip), next).catch((e) =>
      console.warn("Couldn't save the car cost:", e)
    );
  }
  function setLegCost(key, field, value) {
    const doc = carCostDoc();
    doc.byLeg[key] = { ...(doc.byLeg[key] || {}), [field]: value };
    if (value == null) delete doc.byLeg[key][field];
    writeCarCosts(doc);
  }
  function setCarOthers(key, value) {
    const doc = carCostDoc();
    doc.byCar[key] = { ...(doc.byCar[key] || {}), others: value };
    if (value == null) delete doc.byCar[key].others;
    writeCarCosts(doc);
  }
  // Who shares each cost. A hire car might be split four ways while one person's
  // train ticket is theirs alone, so the split is a choice of travellers rather
  // than a set of typed amounts — each share is the total divided by however many
  // are ticked, which also means it can never drift from the total the way a
  // stored figure would. Firestore: costSplits/<slug> = { byItem: { <key>: [name] } }.
  const splitState = {
    trip: null,
    doc: null,
    signedIn: false,
    editing: false,
    denied: false, // refused by the rules: read-only
    unsub: null,
    rerender: null,
    what: "who shares each cost", // what the activity trail should say this page changed
  };
  function splitPath(trip) {
    return "costSplits/" + (trip.slug || trip.title || "trip");
  }
  function splitDoc() {
    const d = splitState.doc;
    return { byItem: (d && d.byItem) || {}, byBudget: (d && d.byBudget) || {} };
  }
  /**
   * A stored split is narrowed to whoever is still on the trip, because a name
   * that has been removed no longer has a column: counting them would divide the
   * cost more ways than are shown and quietly lose their share. Re-splitting onto
   * the rest keeps every column adding up to the total. Nothing is deleted — the
   * name stays in the document, so putting someone back restores their shares.
   */
  function currentlySharing(stored, trip) {
    const people = peopleFor(trip);
    return stored.filter((n) => people.indexOf(n) > -1);
  }
  /** Who shares a budget category — everyone, until someone says otherwise. */
  function budgetSplitFor(category, trip) {
    const stored = splitDoc().byBudget[category];
    return Array.isArray(stored) ? currentlySharing(stored, trip) : peopleFor(trip);
  }
  /**
   * Ticked travellers for an item — the stored choice, else whoever data.json
   * named. `sharedByDefault` covers the case where nothing has been recorded at
   * all: an activity is something the group went and did, so everyone shares it
   * until told otherwise, whereas a transport ticket names its passenger and
   * defaults to nobody rather than guessing.
   */
  function splitFor(key, perPerson, trip, sharedByDefault) {
    const stored = splitDoc().byItem[key];
    if (Array.isArray(stored)) return currentlySharing(stored, trip);
    if (perPerson) {
      return peopleFor(trip).filter((t) => perPerson[t] != null);
    }
    return sharedByDefault ? peopleFor(trip) : [];
  }
  function writeSplits(next) {
    splitState.doc = next;
    TravelSite.writeDoc(splitPath(splitState.trip), next).catch((e) =>
      console.warn("Couldn't save the split:", e)
    );
  }
  function splitEditControls() {
    if (!splitState.signedIn || splitState.denied) return "";
    return splitState.editing
      ? `<span class="cost-actions">
           <button type="button" class="todo-edit-btn" data-split-save>Save</button>
           <button type="button" class="todo-edit-btn todo-edit-cancel" data-split-cancel>Cancel</button>
         </span>`
      : `<span class="cost-actions">
           <button type="button" class="todo-edit-btn" data-split-edit>Edit split</button>
         </span>`;
  }
  function setupSplits(trip, rerender, what) {
    splitState.trip = trip;
    splitState.what = what || "who shares each cost";
    splitState.doc = null;
    splitState.editing = false;
    splitState.denied = false;
    splitState.rerender = rerender;
    splitState.signedIn = !!TravelSite.currentUser();
    TravelSite.onAuthChange((user) => {
      if (splitState.unsub) {
        splitState.unsub();
        splitState.unsub = null;
      }
      splitState.signedIn = !!user;
      splitState.doc = null;
      splitState.denied = false;
      splitState.editing = false;
      if (user) {
        splitState.unsub = TravelSite.watchDoc(
          splitPath(trip),
          (data) => {
            splitState.doc = data;
            splitState.denied = false;
            if (rerender) rerender();
          },
          () => {
            splitState.doc = null;
            splitState.denied = true;
            if (rerender) rerender();
          }
        );
      }
      if (rerender) rerender();
    });
  }
  function wireSplits(main) {
    main.addEventListener("click", (e) => {
      if (!splitState.signedIn || splitState.denied) return;
      if (e.target.closest("[data-split-edit]")) {
        splitState.editing = true;
      } else if (e.target.closest("[data-split-cancel]")) {
        splitState.editing = false;
      } else if (e.target.closest("[data-split-save]")) {
        const doc = splitDoc();
        main.querySelectorAll("[data-split-item]").forEach((box) => {
          const key = box.dataset.splitItem;
          const into = box.dataset.splitScope === "budget" ? doc.byBudget : doc.byItem;
          if (!into[key]) into[key] = [];
        });
        main.querySelectorAll(".split-check").forEach((el) => {
          const key = el.dataset.splitKey;
          const who = el.dataset.traveller;
          const into = el.dataset.splitScope === "budget" ? doc.byBudget : doc.byItem;
          const list = new Set(into[key] || []);
          if (el.checked) list.add(who);
          else list.delete(who);
          into[key] = [...list];
        });
        writeSplits(doc);
        logAction(splitState.trip, "updated cost split", splitState.what);
        splitState.editing = false;
      } else {
        return;
      }
      if (splitState.rerender) splitState.rerender();
    });
  }

  /** A money cell: an input when signed in, the figure or an em dash when not. */
  function costCell(trip, value, attrs) {
    if (!carCostState.signedIn || carCostState.denied || !carCostState.editing) {
      return value != null ? local(value, trip) : "—";
    }
    return `<input type="number" step="1" min="0" class="cost-input" ${attrs} value="${
      value != null ? value : ""
    }" aria-label="Cost" />`;
  }

  /** Edit / Save / Cancel for the car's costs. */
  function costEditControls() {
    if (!carCostState.signedIn || carCostState.denied) return "";
    return carCostState.editing
      ? `<span class="cost-actions">
           <button type="button" class="todo-edit-btn" data-costs-save>Save</button>
           <button type="button" class="todo-edit-btn todo-edit-cancel" data-costs-cancel>Cancel</button>
         </span>`
      : `<span class="cost-actions">
           <button type="button" class="todo-edit-btn" data-costs-edit>Edit costs</button>
         </span>`;
  }
  function setupCarCosts(trip, rerender) {
    carCostState.trip = trip;
    carCostState.doc = null;
    carCostState.rerender = rerender;
    carCostState.editing = false;
    carCostState.denied = false;
    carCostState.signedIn = !!TravelSite.currentUser();
    TravelSite.onAuthChange((user) => {
      if (carCostState.unsub) {
        carCostState.unsub();
        carCostState.unsub = null;
      }
      carCostState.signedIn = !!user;
      carCostState.doc = null;
      carCostState.denied = false;
      carCostState.editing = false;
      if (user) {
        carCostState.unsub = TravelSite.watchDoc(
          carCostsPath(trip),
          (data) => {
            carCostState.doc = data;
            carCostState.denied = false;
            if (rerender) rerender();
          },
          () => {
            carCostState.doc = null;
            carCostState.denied = true;
            if (rerender) rerender();
          }
        );
      }
      if (rerender) rerender();
    });
  }
  function wireCarCosts(main) {
    main.addEventListener("click", (e) => {
      if (!carCostState.signedIn || carCostState.denied) return;
      if (e.target.closest("[data-costs-edit]")) {
        carCostState.editing = true;
      } else if (e.target.closest("[data-costs-cancel]")) {
        carCostState.editing = false; // typed values are simply dropped
      } else if (e.target.closest("[data-costs-save]")) {
        // One write for the whole table rather than one per cell.
        const doc = carCostDoc();
        main.querySelectorAll(".cost-input").forEach((el) => {
          const raw = el.value.trim();
          const value = raw === "" ? null : Number(raw);
          if (value != null && !isFinite(value)) return;
          if (el.dataset.legKey) {
            const k = el.dataset.legKey;
            doc.byLeg[k] = { ...(doc.byLeg[k] || {}) };
            if (value == null) delete doc.byLeg[k][el.dataset.field];
            else doc.byLeg[k][el.dataset.field] = value;
            if (!Object.keys(doc.byLeg[k]).length) delete doc.byLeg[k];
          } else if (el.dataset.carKey) {
            const k = el.dataset.carKey;
            doc.byCar[k] = { ...(doc.byCar[k] || {}) };
            if (value == null) delete doc.byCar[k].others;
            else doc.byCar[k].others = value;
            if (!Object.keys(doc.byCar[k]).length) delete doc.byCar[k];
          }
        });
        writeCarCosts(doc);
        logAction(carCostState.trip, "updated car costs", "fuel, tolls, parking and others");
        carCostState.editing = false;
      } else {
        return;
      }
      if (carCostState.rerender) carCostState.rerender();
    });
  }

  // Which transport sections are expanded. Held outside the DOM so a redraw — an
  // upload finishing, a note saving — doesn't collapse what the reader opened.
  // All start closed: the page carries four sections and every booking in full,
  // which is a lot to scroll past to reach the one you wanted.
  const transportOpen = {};

  function transportHtml(trip) {
    const t = trip.transport;
    if (!t) return `<h1>Transport</h1>${placeholder("transport details")}`;

    // A collapsible section. The count sits in the summary so the page still says
    // what it holds while shut.
    const section = (key, label, count, body) => `
      <details class="transport-section" data-section="${key}"${transportOpen[key] ? " open" : ""}>
        <summary><span class="transport-section-name">${escapeHtml(label)}</span>${
      count ? `<span class="transport-section-count">${count}</span>` : ""
    }</summary>
        <div class="transport-section-body">${body}</div>
      </details>`;

    const legs = t.legs || [];
    // data.json underneath, anything typed on the page on top, plus any unsaved new one.
    const flights = withDraft("flights", editedList("flights", trip.flights));
    const cars = withDraft("carRental", editedList("carRental", t.carRental));
    const pts = withDraft("publicTransport", editedList("publicTransport", t.publicTransport));
    const dash = (v) => (v == null || v === "" ? "—" : escapeHtml(v));
    const shortDate = (iso) =>
      iso ? TravelSite.formatDate(iso, { day: "2-digit", month: "short", year: "numeric" }) : "—";

    // Same shape as the accommodation page's, so a booking reads the same
    // wherever it appears.
    const reservationValue = (r) => {
      if (!r || (!r.site && !r.bookingNo)) return "—";
      const numbers = [];
      if (r.bookingNo) numbers.push(`Booking No: ${escapeHtml(r.bookingNo)}`);
      (r.refs || []).forEach((x) => {
        if (x && x.value) numbers.push(`${escapeHtml(x.label || "Ref")}: ${escapeHtml(x.value)}`);
      });
      const site = r.site
        ? `<a href="${escapeHtml(r.site)}" target="_blank" rel="noopener noreferrer">${escapeHtml(
            r.site.replace(/^https?:\/\//, "").replace(/\/$/, "")
          )}</a>`
        : "";
      const refs = numbers.length ? `<span class="stay-refs">(${numbers.join(" · ")})</span>` : "";
      return [site, refs].filter(Boolean).join(" ");
    };
    const placeValue = (p) => {
      if (!p || !p.place) return "—";
      const when = [shortDate(p.date), p.time].filter((v) => v && v !== "—").join(" at ");
      const where = p.address
        ? `<a href="${mapsSearch(`${p.place}, ${p.address}`)}" target="_blank" rel="noopener noreferrer">${escapeHtml(
            p.place
          )}</a>`
        : escapeHtml(p.place);
      return `${where}${when ? ` — ${when}` : ""}${
        p.address ? `<br><span class="stay-refs">${escapeHtml(p.address)}</span>` : ""
      }${p.phone ? `<br><span class="stay-refs">${escapeHtml(p.phone)}</span>` : ""}`;
    };

    // ---- Summary: what the whole trip's travel cost, and who owes what.
    // Everything is totalled in home currency. An amount already in home currency
    // is taken as is; one in the trip's currency is converted; one in some third
    // currency (a bus booked in euros on a trip priced in yen) cannot be, so it is
    // counted separately and said out loud rather than silently dropped.
    const unconverted = [];
    const toHomeAmount = (amount, currency) => convertToHome(amount, currency, trip, unconverted);

    const flightsCost = flights
      .map((f) => toHomeAmount(f.cost, f.currency || trip.homeCurrency))
      .filter((v) => v != null)
      .reduce((s, v) => s + v, 0);
    // What one hire has cost so far: the fee, plus fuel/tolls/parking rolled up from
    // the driving log. Null — not zero — while none of that exists, so a hire that is
    // planned but unbooked reads "—" rather than claiming to have been free. Per car
    // rather than aggregated, because the split needs each row's own figure.
    const carCostFor = (c) => {
      const rental = (c.costs && c.costs.rental) != null ? c.costs.rental : c.total;
      const parts = ["fuel", "toll", "parking"]
        .map((f) => legCostTotal(legs, f))
        .concat([carOthers(c.recordKey || carRentalKey(c))])
        .filter((v) => v != null);
      const run = parts.length ? parts.reduce((s, v) => s + v, 0) : null;
      if (rental == null && run == null) return null;
      return (rental || 0) + (run != null ? toHome(run, trip) || 0 : 0);
    };
    const carCosts = cars.map(carCostFor);
    const carCost = carCosts.some((v) => v != null)
      ? carCosts.filter((v) => v != null).reduce((s, v) => s + v, 0)
      : null;
    const ptCost = pts
      .map((p) => toHomeAmount(p.total, p.currency || trip.homeCurrency))
      .filter((v) => v != null)
      .reduce((s, v) => s + v, 0);

    const summaryLines = [
      ["Flights", flights.length, flightsCost],
      ["Car rental", cars.length, carCost],
      ["Public transport", pts.length, ptCost],
    ].filter(([, count]) => count);
    const grandTotal = summaryLines.reduce((s, [, , v]) => s + (v || 0), 0);

    // Who owes what, read the same way as the accommodation page's split: each
    // item may carry a perPerson map, and a traveller with no entry shows N/A.
    const splitItems = []
      .concat(
        flights.map((f) => ({
          key: f.recordKey || flightAttachKey(f),
          label: `${f.type || "Flight"} — ${f.from || ""} → ${f.to || ""}`,
          total: toHomeAmount(f.cost, f.currency || trip.homeCurrency),
          perPerson: f.perPerson,
        }))
      )
      .concat(
        cars.map((c, i) => ({
          key: c.recordKey || carRentalKey(c),
          label: `Car rental — ${c.company || ""}`,
          total: carCosts[i],
          perPerson: c.perPerson,
        }))
      )
      .concat(
        pts.map((p) => ({
          key: p.recordKey || ptKey(p),
          label: `${p.mode || "Leg"} — ${p.from || ""} → ${p.to || ""}`,
          total: toHomeAmount(p.total, p.currency || trip.homeCurrency),
          perPerson: p.perPerson,
        }))
      );
    // Each share is the item's cost over however many travellers it's split with,
    // so it always agrees with the total rather than being stored separately.
    splitItems.forEach((i) => {
      i.who = splitFor(i.key, i.perPerson, trip);
      i.share = i.total != null && i.who.length ? i.total / i.who.length : null;
    });
    const splitTravellers = has(peopleFor(trip)) && splitItems.length;
    const splitTotals = splitTravellers
      ? peopleFor(trip).map((t) =>
          splitItems.reduce((s, i) => s + (i.who.includes(t) && i.share != null ? i.share : 0), 0)
        )
      : [];

    const summaryBody = `
      <div class="table-wrap">
        <table>
          <thead><tr><th>Category</th><th class="num">Items</th><th class="num">Cost</th></tr></thead>
          <tbody>${summaryLines
            .map(
              ([label, count, value]) =>
                `<tr><td>${label}</td><td class="num">${count}</td><td class="num">${
                  value ? home(value, trip) : "—"
                }</td></tr>`
            )
            .join("")}</tbody>
          <tfoot><tr><td>Total</td><td class="num"></td><td class="num">${
            grandTotal ? home(grandTotal, trip) : "—"
          }</td></tr></tfoot>
        </table>
      </div>
      ${
        unconverted.length
          ? `<p class="section-note">Not included, having no rate to this trip's
               ${escapeHtml(trip.homeCurrency || "home currency")}:
               ${escapeHtml([...new Set(unconverted)].join(", "))}.</p>`
          : ""
      }
      ${
        splitTravellers
          ? `<h3 class="car-log-head split-head">Split per traveller ${splitEditControls()}</h3>
             <p class="section-note">${
               splitState.editing
                 ? "Tick whoever shares each cost, then Save — each share is the cost divided between them."
                 : "N/A — that traveller doesn't share this cost."
             }</p>
             <div class="table-wrap">
               <table>
                 <thead><tr><th>Item</th><th class="num">Cost</th>${peopleFor(trip)
                   .map((t) => `<th class="num">${escapeHtml(t)}</th>`)
                   .join("")}</tr></thead>
                 <tbody>${splitItems
                   .map(
                     (i) => `<tr data-split-item="${escapeHtml(i.key)}" data-split-scope="item">
                       <td>${escapeHtml(i.label)}</td>
                       <td class="num">${i.total != null ? home(i.total, trip) : "—"}</td>
                       ${peopleFor(trip)
                         .map((t) => {
                           if (splitState.editing) {
                             return `<td class="num"><input type="checkbox" class="split-check attach-check"
                               data-split-scope="item"
                               data-split-key="${escapeHtml(i.key)}" data-traveller="${escapeHtml(t)}"${
                               i.who.includes(t) ? " checked" : ""
                             } aria-label="${escapeHtml(t)} shares ${escapeHtml(i.label)}" /></td>`;
                           }
                           if (!i.who.includes(t)) return `<td class="num">N/A</td>`;
                           return `<td class="num">${i.share != null ? home(i.share, trip) : "—"}</td>`;
                         })
                         .join("")}
                     </tr>`
                   )
                   .join("")}</tbody>
                 <tfoot><tr><td>Total</td>
                   <td class="num">${grandTotal ? home(grandTotal, trip) : "—"}</td>
                   ${splitTotals.map((v) => `<td class="num">${home(v, trip)}</td>`).join("")}
                 </tr></tfoot>
               </table>
             </div>`
          : ""
      }`;
    const summarySection = section("summary", "Summary", summaryLines.length, summaryBody);

    // ---- Flights in full: the home page carries only a summary.
    const anyDerivedCheckIn = flights.some((f) => {
      const c = checkIn(f, trip.checkInLeadHours);
      return c && c.derived;
    });
    const flightSection = section("flights", "Flights", flights.length, `${
      flights.length
        ? `<div class="flight-list">${flights.map((f) => flightCard(f, trip)).join("")}</div>
           ${
             anyDerivedCheckIn
               ? `<p class="section-note">Check-in times shown are
                  ${trip.checkInLeadHours || 3} hours before departure.</p>`
               : ""
           }`
        : placeholder("flights")
    }${recordAddBtn("flights", "flight")}`);

    // ---- Car rental
    const carBody = `${
      cars.length
        ? cars
            .map((c) => {
              // The hire fee comes from the booking; fuel, tolls and parking are
              // rolled up from what was entered against each driving day, so the
              // two can never disagree. Only "Others" is typed here.
              const key = c.recordKey || carRentalKey(c);
              const rental = (c.costs && c.costs.rental) != null ? c.costs.rental : c.total;
              const fuel = legCostTotal(legs, "fuel");
              const toll = legCostTotal(legs, "toll");
              const parking = legCostTotal(legs, "parking");
              const others = carOthers(key);
              const parts = [rental, fuel, toll, parking, others].filter((v) => v != null);
              const total = parts.length ? parts.reduce((s, v) => s + v, 0) : null;

              const rows = [
                ["Company", dash(c.company) + recordWasEdited(c, "company")],
                ["Vehicle", dash(c.vehicle) + recordWasEdited(c, "vehicle")],
                ["Reservation", reservationValue(c.reservation) + recordWasEdited(c, "bookingNo")],
                ["Pick-up", placeValue(c.pickUp) + recordWasEdited(c, "pickUpPlace")],
                ["Drop-off", placeValue(c.dropOff) + recordWasEdited(c, "dropOffPlace")],
              ];
              // The hire is billed in home currency, but fuel, tolls and parking
              // get paid on the road in the destination's — so each line states
              // both, converted through the trip's own rate.
              const hasFx = !!(trip.exchangeRate && trip.exchangeRate.rate);
              const cell = (v, fmt) => `<td class="num">${v != null ? fmt(v, trip) : "—"}</td>`;
              // `homeAmt` is in home currency, `localAmt` in the destination's;
              // whichever is missing is converted from the other.
              const costLine = (label, homeAmt, localAmt, editCell) => {
                // With no rate there is only one currency, so whichever amount the
                // line carries is simply it — otherwise the hire would drop out of
                // a domestic trip's only column.
                const l = hasFx
                  ? localAmt != null
                    ? localAmt
                    : homeAmt != null
                    ? toLocal(homeAmt, trip)
                    : null
                  : localAmt != null
                  ? localAmt
                  : homeAmt;
                const h = homeAmt != null ? homeAmt : hasFx && localAmt != null ? toHome(localAmt, trip) : null;
                return `<tr>
                  <td>${label}</td>
                  ${editCell || cell(l, local)}
                  ${hasFx ? cell(h, home) : ""}
                </tr>`;
              };
              const running = [fuel, toll, parking, others].filter((v) => v != null);
              const runningLocal = running.length ? running.reduce((s, v) => s + v, 0) : null;
              const anyCost = rental != null || runningLocal != null;
              let totalHome = null;
              let totalLocal = null;
              if (anyCost) {
                if (hasFx) {
                  totalHome = (rental || 0) + (runningLocal != null ? toHome(runningLocal, trip) : 0);
                  totalLocal = (runningLocal || 0) + (rental != null ? toLocal(rental, trip) : 0);
                } else {
                  totalHome = totalLocal = (rental || 0) + (runningLocal || 0);
                }
              }

              const costTable = `
                <table class="cost-table">
                  <thead><tr><th></th>
                    <th class="num">${escapeHtml(trip.tripCurrency || trip.homeCurrency || "Cost")}</th>
                    ${hasFx ? `<th class="num">${escapeHtml(trip.homeCurrency || "Home")}</th>` : ""}
                  </tr></thead>
                  <tbody>
                    ${costLine("Rental", rental, null)}
                    ${costLine("Fuel", null, fuel)}
                    ${costLine("Road toll", null, toll)}
                    ${costLine("Parking", null, parking)}
                    ${costLine(
                      "Others",
                      null,
                      others,
                      `<td class="num">${costCell(trip, others, `data-car-key="${escapeHtml(key)}"`)}</td>`
                    )}
                  </tbody>
                  <tfoot><tr>
                    <td>Total cost</td>
                    <td class="num">${totalLocal != null ? local(totalLocal, trip) : "—"}</td>
                    ${hasFx ? `<td class="num">${totalHome != null ? home(totalHome, trip) : "—"}</td>` : ""}
                  </tr></tfoot>
                </table>`;
              return `<div class="transport-card">
                ${
                  recordIsEditing("carRental", key)
                    ? recordEditForm("carRental", c, trip)
                    : `<div class="transport-card-head">
                         <dl>${rows.map(([k, v]) => `<dt>${k}:</dt><dd>${v}</dd>`).join("")}</dl>
                         ${recordOriginTag(c)}
                         ${recordEditBtn("carRental", key, c.addedId)}
                       </div>`
                }
                <div class="car-costs">
                  <div class="car-costs-head">
                    <span>Car rental costing</span>
                    ${costEditControls()}
                  </div>
                  ${costTable}
                  ${
                    legs.length
                      ? `<p class="section-note">Fuel, road toll and parking add up from the
                           driving log below.</p>`
                      : ""
                  }
                </div>
                ${stayNoteHtml(key, `car rental — ${c.company || ""}`)}
                ${attachmentsHtml("carRental", key, "Rental documents")}
              </div>`;
            })
            .join("")
        : placeholder("car rental")
    }`;

    // ---- Public transport
    const ptSection = section("publicTransport", "Public transport", pts.length, `${
      pts.length
        ? pts
            .map((p) => {
              // "City (Station) — 10:30", the station linking to Maps when the
              // ticket gave an address for it.
              const endpoint = (city, station, address, time) => {
                const named = station
                  ? address
                    ? ` (<a href="${mapsSearch(`${station}, ${address}`)}" target="_blank" rel="noopener noreferrer">${escapeHtml(
                        station
                      )}</a>)`
                    : ` (${escapeHtml(station)})`
                  : "";
                // An open ticket prints no time; "Bled — —" reads worse than "Bled".
                return `${escapeHtml(city || "—")}${named}${time ? ` — ${escapeHtml(time)}` : ""}`;
              };
              const rows = [
                ["Type", dash(p.mode) + recordWasEdited(p, "mode")],
                ["Date", shortDate(p.date) + recordWasEdited(p, "date")],
                [
                  "Departure",
                  endpoint(p.from, p.fromStation, p.fromAddress, p.departTime) +
                    recordWasEdited(p, "departTime"),
                ],
                [
                  "Arrival",
                  endpoint(p.to, p.toStation, p.toAddress, p.arriveTime) +
                    recordWasEdited(p, "arriveTime"),
                ],
                [
                  "Company",
                  `${dash(p.company)}${
                    p.operatedBy ? `<br><span class="stay-refs">Operated by ${escapeHtml(p.operatedBy)}</span>` : ""
                  }` + recordWasEdited(p, "company"),
                ],
                ["Reservation", reservationValue(p.reservation) + recordWasEdited(p, "bookingNo")],
                [
                  "Fare",
                  // A leg can be booked in a currency that is neither the trip's
                  // home nor its main destination one, so it may state its own.
                  p.total != null
                    ? `${
                        p.currency ? TravelSite.formatMoney(p.total, p.currency) : home(p.total, trip)
                      }${p.persons ? ` <span class="stay-refs">(${p.persons} pax)</span>` : ""}` +
                      recordWasEdited(p, "total")
                    : "—",
                ],
              ];
              const key = p.recordKey || ptKey(p);
              return `<div class="transport-card">
                <div class="transport-card-head">${escapeHtml(p.mode || "Leg")} · ${escapeHtml(
                p.from || ""
              )} → ${escapeHtml(p.to || "")}${recordEditBtn(
                "publicTransport",
                key,
                p.addedId
              )}</div>
                ${recordOriginTag(p)}
                ${
                  recordIsEditing("publicTransport", key)
                    ? recordEditForm("publicTransport", p, trip)
                    : `<dl>${rows.map(([k, v]) => `<dt>${k}:</dt><dd>${v}</dd>`).join("")}</dl>`
                }
                ${stayNoteHtml(key, `${p.mode || "leg"} ${p.from || ""} to ${p.to || ""}`)}
                ${attachmentsHtml("publicTransport", key, "Tickets")}
              </div>`;
            })
            .join("")
        : placeholder("public transport bookings")
    }${recordAddBtn("publicTransport", "leg")}`);

    const kmTotal = legs.reduce((s, l) => s + (l.km || 0), 0);
    const drivingBody = `
      ${carCostState.signedIn && !carCostState.denied ? `<div class="cost-toolbar">${costEditControls()}</div>` : ""}
      ${
        legs.length
          ? `<div class="table-wrap">
              <table class="driving-table">
                <thead><tr>
                  <th>Day</th><th>Route</th><th class="num">Distance</th>
                  ${CAR_LEG_FIELDS.map(
                    ([, label]) =>
                      `<th class="num">${label}${
                        trip.tripCurrency ? ` <span class="stay-refs">${escapeHtml(trip.tripCurrency)}</span>` : ""
                      }</th>`
                  ).join("")}
                </tr></thead>
                <tbody>${legs
                  .map((l) => {
                    const ends = splitRoute(l.route);
                    const url = ends
                      ? mapsDirections(ends.from, ends.to, (t && t.defaultMode) || "driving")
                      : mapsSearch(l.route || "");
                    const key = drivingLegKey(l);
                    return `<tr>
                      <td><a href="${go(`day.html?day=${l.day}`)}">Day ${l.day}</a><br>
                        <span style="color:var(--text-dim);font-size:.82rem">${TravelSite.formatDate(l.date, {
                          day: "2-digit",
                          month: "short",
                        })}</span></td>
                      <td>${escapeHtml(l.route || "")}${
                      l.refuel ? ` <span class="stay-refs">⛽ Refuel</span>` : ""
                    }<br><a href="${url}" target="_blank" rel="noopener noreferrer" class="travel-link">Directions ↗</a></td>
                      <td class="num">${l.km ? l.km.toLocaleString() + " km" : "—"}</td>
                      ${CAR_LEG_FIELDS.map(
                        ([f]) =>
                          `<td class="num">${costCell(
                            trip,
                            legCost(key, f),
                            `data-leg-key="${escapeHtml(key)}" data-field="${f}"`
                          )}</td>`
                      ).join("")}
                    </tr>`;
                  })
                  .join("")}</tbody>
                <tfoot><tr>
                  <td colspan="2">Total</td>
                  <td class="num">${(t.totalKm || kmTotal).toLocaleString()} km</td>
                  ${CAR_LEG_FIELDS.map(([f]) => {
                    const v = legCostTotal(legs, f);
                    return `<td class="num">${v != null ? local(v, trip) : "—"}</td>`;
                  }).join("")}
                </tr></tfoot>
              </table>
            </div>
            <p class="section-note">${
              carCostState.signedIn
                ? carCostState.editing
                  ? "Enter what each day cost, then Save. The totals feed the costing above."
                  : "Use Edit costs to record what each day cost; the totals feed the costing above."
                : "Sign in to record what each day cost."
            } Shared spending is split between travellers on the
              <a href="${go("budget.html")}">budget page</a>.</p>`
          : placeholder("travel legs")
      }`;

    // Public transport before car rental: most trips book more of the former, and
    // the hire is one long-running arrangement rather than a series of legs.
    // The driving log describes the hire car's use, so it belongs inside that
    // section rather than standing alongside it.
    const carSection = section(
      "carRental",
      "Car rental",
      cars.length,
      `${carBody}${recordAddBtn("carRental", "car hire")}
       ${
         legs.length
           ? `<h3 class="car-log-head">Driving log</h3>${drivingBody}`
           : ""
       }`
    );

    return `
      <h1>Transport</h1>
      ${summarySection}
      ${flightSection}
      ${ptSection}
      ${carSection}`;
  }

  function renderTransport(trip) {
    const t = trip.transport || {};
    const redraw = () => {
      const main = document.getElementById("main");
      if (main) main.innerHTML = transportHtml(trip);
    };
    setupAttachments(
      trip,
      (trip.flights || [])
        .map((f) => ({ kind: "flight", key: flightAttachKey(f) }))
        .concat((t.carRental || []).map((c) => ({ kind: "carRental", key: carRentalKey(c) })))
        .concat((t.publicTransport || []).map((p) => ({ kind: "publicTransport", key: ptKey(p) }))),
      redraw
    );
    setupStayNotes(trip, redraw);
    setupPeople(trip, redraw);
    setupCarCosts(trip, redraw);
    setupSplits(trip, redraw, "who shares each transport cost");
    setupRecordEdits(trip, redraw);
    setTimeout(() => {
      const main = document.getElementById("main");
      if (!main) return;
      if (!main.dataset.stayNotesWired) {
        main.dataset.stayNotesWired = "1";
        wireStayNotes(main);
      }
      if (!main.dataset.transportWired) {
        main.dataset.transportWired = "1";
        wireCarCosts(main);
        wireSplits(main);
        wireRecordEdits(main, trip);
        // `toggle` doesn't bubble, so listen on the capture phase.
        main.addEventListener(
          "toggle",
          (e) => {
            const d = e.target.closest("details.transport-section");
            if (d) transportOpen[d.dataset.section] = d.open;
          },
          true
        );
      }
    }, 0);
    return transportHtml(trip);
  }

  // ------------------------------------------------------------- activities
  //
  // Tours, attractions and tickets: what was booked before leaving, and what got
  // paid for on the day. The two have different homes on purpose.
  //
  //   * **Booked** ones live in `data.json.activities`, transcribed from the
  //     voucher. They are the same kind of record as a stay — a document said so.
  //   * **Added** ones live in Firestore (`extraActivities/<slug>`), because a
  //     temple charging 500 yen at the gate is discovered mid-trip, and a static
  //     site cannot write to its own data.json. This is what makes the page
  //     usable while actually travelling.
  //
  // Both render in one list and one split, so the total is the whole trip's
  // sightseeing spend rather than only the half that was planned.
  const extrasState = {
    trip: null,
    doc: null,
    signedIn: false,
    denied: false, // refused by the rules: read what data.json has, add nothing
    editingKey: null, // the one activity open in the full-record editor
    draft: null, // a new activity, unsaved, so Cancel leaves nothing behind
    editingCosts: false, // prices are read-only until asked for, like the car's are
    unsub: null,
    rerender: null,
  };

  function extrasPath(trip) {
    return "extraActivities/" + (trip.slug || trip.title || "trip");
  }
  function newExtraId() {
    return "x" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }
  function extraItems() {
    const d = extrasState.doc;
    return (d && Array.isArray(d.items) && d.items) || [];
  }
  /**
   * Fields typed on the page for activities that live in data.json. A voucher
   * often states no price at all — and a booking's details get corrected — but a
   * static site cannot write to its own data.json, so the value has to go
   * somewhere: here, keyed by activity, field by field. Clearing a box removes
   * that field's override and it goes back to whatever data.json says, which is
   * what keeps data.json worth updating from a booking confirmation later.
   *
   * `costs` is the earlier price-only shape, folded in so prices typed before
   * this was generalised are not stranded.
   */
  function extraOverrides() {
    const d = extrasState.doc;
    const out = {};
    Object.entries((d && d.costs) || {}).forEach(([k, v]) => {
      if (v && v.cost != null) out[k] = { cost: v.cost, currency: v.currency || null };
    });
    Object.entries((d && d.overrides) || {}).forEach(([k, v]) => {
      out[k] = { ...(out[k] || {}), ...v };
    });
    return out;
  }
  function writeExtras(next) {
    extrasState.doc = next; // optimistic, so the row appears at once
    TravelSite.writeDoc(extrasPath(extrasState.trip), next).catch((e) =>
      console.warn("Couldn't save the activity:", e)
    );
  }
  /** The document as it stands, so a write to one part preserves the others. */
  function extrasDoc() {
    const d = extrasState.doc;
    return {
      items: extraItems(),
      costs: (d && d.costs) || {},
      overrides: (d && d.overrides) || {},
    };
  }

  // Booked activities key off name + date so two visits to the same place stay
  // apart; added ones carry their own id already.
  function activityKey(a) {
    return a.addedId
      ? attachSlug(`activity-added-${a.addedId}`)
      : attachSlug(`activity-${a.name || a.city || "outing"}-${a.date || ""}`);
  }

  /**
   * Booked and added activities as one list, in date order. Anything undated
   * sorts last rather than being dropped — a ticket valid across a window (the
   * kind a theme park sells) genuinely has no single date until it is used.
   */
  function allActivities(trip) {
    const overrides = extraOverrides();
    const booked = (trip.activities || []).map((a) => {
      // Keyed off what data.json says, never off the edited values — renaming an
      // activity or moving its date must not orphan its own override, its note,
      // its attached tickets or its place in the split.
      const key = activityKey(a);
      const o = overrides[key] || {};
      const flat = {
        ...a,
        reservationSite: (a.reservation && a.reservation.site) || null,
        bookingNo: (a.reservation && a.reservation.bookingNo) || null,
        refs: (a.reservation && a.reservation.refs) || [],
      };
      // A value typed on the page wins, because data.json's is usually absent —
      // the voucher never said. Where the voucher did say something different,
      // the card shows what it said alongside rather than quietly replacing it.
      const merged = { ...flat, key: key, addedId: null, edited: {} };
      Object.keys(o).forEach((f) => {
        if (o[f] === undefined) return;
        merged[f] = o[f];
        if (flat[f] != null && flat[f] !== "" && flat[f] !== o[f]) merged.edited[f] = flat[f];
      });
      return merged;
    });
    const added = extraItems().map((x) => ({
      name: x.name,
      city: x.city || null,
      date: x.date || null,
      time: x.time || null,
      cost: x.cost == null ? null : Number(x.cost),
      currency: x.currency || null,
      pax: x.pax == null ? null : Number(x.pax),
      notes: x.notes || null,
      provider: x.provider || null,
      reservationSite: x.reservationSite || null,
      bookingNo: x.bookingNo || null,
      refs: [],
      ticketType: x.ticketType || null,
      meetingPoint: x.meetingPoint || null,
      arriveBy: x.arriveBy || null,
      validity: x.validity || null,
      cancellation: x.cancellation || null,
      url: x.url || null,
      prepaid: x.prepaid == null ? false : x.prepaid,
      addedId: x.id,
      key: attachSlug(`activity-added-${x.id}`),
      edited: {},
    }));
    return booked.concat(added).sort((a, b) => {
      if (!a.date && !b.date) return 0;
      if (!a.date) return 1;
      if (!b.date) return -1;
      return a.date < b.date ? -1 : a.date > b.date ? 1 : 0;
    });
  }

  // Every field a card shows, in the order it reads. One table drives the labels,
  // the detail rows and the edit form, so a field cannot appear in one and not the
  // others. `text` is free text; `money`, `date`, `time`, `int` and `yesno` get the
  // input the value deserves.
  const ACTIVITY_FIELDS = [
    { f: "name", label: "Activity", type: "text" },
    { f: "city", label: "Place", type: "text" },
    { f: "date", label: "Date", type: "date" },
    { f: "time", label: "Time", type: "time" },
    { f: "provider", label: "Operator", type: "text" },
    { f: "reservationSite", label: "Booked with", type: "text" },
    { f: "bookingNo", label: "Booking No", type: "text" },
    { f: "cost", label: "Cost", type: "money" },
    { f: "pax", label: "Pax", type: "int" },
    { f: "ticketType", label: "Ticket", type: "text" },
    { f: "meetingPoint", label: "Meeting point", type: "text" },
    { f: "arriveBy", label: "Be there by", type: "time" },
    { f: "validity", label: "Valid", type: "text" },
    { f: "prepaid", label: "Paid", type: "yesno" },
    { f: "cancellation", label: "Cancellation", type: "text" },
    { f: "url", label: "Link", type: "text" },
    { f: "notes", label: "Remarks", type: "text", addedOnly: true },
  ];

  /** The whole card as a form — every field, not just the price. */
  function activityEditForm(a, trip) {
    // The activity's own currency first, so one bought in a third currency is
    // not silently rewritten to the trip's when saved.
    const currencies = [
      ...new Set([a.currency, trip.tripCurrency, trip.homeCurrency].filter(Boolean)),
    ];
    const val = (v) => (v == null ? "" : escapeHtml(String(v)));
    const row = (spec) => {
      if (spec.addedOnly && !a.addedId) return "";
      const id = `${a.key}-${spec.f}`;
      let input;
      if (spec.type === "money") {
        input = `<span class="activity-cost-edit">
          <input type="number" step="0.01" min="0" class="cost-input" data-activity-field="cost"
            id="${escapeHtml(id)}" value="${val(a.cost)}" />
          <select class="cost-input" data-activity-field="currency" aria-label="Currency">
            ${currencies
              .map(
                (c) =>
                  `<option value="${escapeHtml(c)}"${
                    c === (a.currency || trip.tripCurrency) ? " selected" : ""
                  }>${escapeHtml(c)}</option>`
              )
              .join("")}
          </select>
        </span>`;
      } else if (spec.type === "yesno") {
        input = `<select class="cost-input" data-activity-field="prepaid" id="${escapeHtml(id)}">
          <option value=""${a.prepaid == null ? " selected" : ""}>—</option>
          <option value="yes"${a.prepaid === true ? " selected" : ""}>Prepaid</option>
          <option value="no"${a.prepaid === false ? " selected" : ""}>On the day</option>
        </select>`;
      } else {
        const type = spec.type === "int" ? "number" : spec.type === "text" ? "text" : spec.type;
        input = `<input type="${type}"${spec.type === "int" ? ' step="1" min="1"' : ""}
          class="cost-input activity-field-input" data-activity-field="${escapeHtml(spec.f)}"
          id="${escapeHtml(id)}" value="${val(a[spec.f])}" />`;
      }
      const wasBooked =
        a.edited && a.edited[spec.f] != null
          ? ` <span class="stay-rate">voucher: ${escapeHtml(String(a.edited[spec.f]))}</span>`
          : "";
      return `<dt><label for="${escapeHtml(id)}">${spec.label}:</label></dt><dd>${input}${wasBooked}</dd>`;
    };
    return `<form class="activity-edit" data-activity-form data-activity-key="${escapeHtml(a.key)}"${
      a.addedId ? ` data-activity-added="${escapeHtml(a.addedId)}"` : ""
    }>
      <dl>${ACTIVITY_FIELDS.map(row).join("")}</dl>
      <p class="section-note">${
        a.addedId
          ? "Added on the trip, so every field lives here."
          : "Emptying a box drops that field back to what <code>data.json</code> records, so a booking confirmation added later still comes through."
      }</p>
      <div class="cost-actions">
        <button type="button" class="todo-edit-btn" data-activity-save>Save</button>
        <button type="button" class="todo-edit-btn todo-edit-cancel" data-activity-cancel>Cancel</button>
      </div>
    </form>`;
  }

  function activitiesHtml(trip) {
    const items = allActivities(trip);
    const people = peopleFor(trip);
    const canAdd = extrasState.signedIn && !extrasState.denied;

    // A brand-new activity is held here until Save, so cancelling writes nothing.
    if (extrasState.draft) items.push({ ...extrasState.draft });

    const addBtn = canAdd
      ? `<div class="todo-add"><button type="button" class="todo-edit-btn"
           data-activity-add>+ Add activity</button></div>`
      : "";

    if (!items.length) {
      return `<h1>Activities</h1>${placeholder("activities")}${addBtn}`;
    }

    // Costs are entered in whichever currency each one was paid in, so each has to
    // be converted before anything can be totalled or split.
    const unconverted = [];
    items.forEach((a) => {
      a.homeCost = convertToHome(a.cost, a.currency || trip.tripCurrency, trip, unconverted);
    });
    const total = items.reduce((s, a) => s + (a.homeCost || 0), 0);
    // A voucher often doesn't state a price. Nothing costed is not the same claim
    // as costing nothing, so the total stays "—" until some figure exists.
    const anyCost = items.some((a) => a.homeCost != null);
    const grand = anyCost ? home(total, trip) : "—";

    const dash = (v) => (v == null || v === "" ? "—" : escapeHtml(v));
    const shortDate = (iso) =>
      iso ? TravelSite.formatDate(iso, { day: "2-digit", month: "short", year: "numeric" }) : null;
    const editingCosts = canAdd && extrasState.editingCosts;

    // Same reservation shape as a stay, so a booking reads the same wherever it
    // appears on the site. Site and booking number are editable; extra `refs`
    // stay as data.json has them, being a list rather than a single value.
    const reservationValue = (a) => {
      if (!a.reservationSite) return "—";
      const numbers = [];
      if (a.bookingNo) numbers.push(`Booking No: ${escapeHtml(a.bookingNo)}`);
      (a.refs || []).forEach((x) => {
        if (x && x.value) numbers.push(`${escapeHtml(x.label || "Ref")}: ${escapeHtml(x.value)}`);
      });
      return `${escapeHtml(a.reservationSite)}${
        numbers.length ? ` <span class="stay-refs">(${numbers.join(" · ")})</span>` : ""
      }`;
    };

    const paidValue = (a) => {
      if (a.prepaid == null) return "—";
      const cancel = a.cancellation ? escapeHtml(a.cancellation) : null;
      if (a.prepaid) return `Yes${cancel ? ` (${cancel})` : ""}`;
      return `On the day${cancel ? ` (${cancel})` : ""}`;
    };

    const currencies = [...new Set([trip.tripCurrency, trip.homeCurrency].filter(Boolean))];

    // What each one cost, in the currency it was paid plus the home equivalent —
    // the same two-currency reading the day page gives an activity. In edit mode
    // a booked activity's price becomes a box, since data.json cannot be written
    // to from here and a voucher often never stated one.
    const costValue = (a) => {
      const paidIn = a.currency || trip.tripCurrency || trip.homeCurrency;
      if (editingCosts && !a.addedId) {
        return `<span class="activity-cost-edit">
          <input type="number" step="0.01" min="0" class="cost-input" data-activity-cost
            data-activity-key="${escapeHtml(a.key)}" value="${a.cost != null ? a.cost : ""}"
            aria-label="Cost of ${escapeHtml(a.name || "activity")}" />
          <select class="cost-input" data-activity-currency
            data-activity-key="${escapeHtml(a.key)}" aria-label="Currency">
            ${currencies
              .map(
                (c) =>
                  `<option value="${escapeHtml(c)}"${c === paidIn ? " selected" : ""}>${escapeHtml(
                    c
                  )}</option>`
              )
              .join("")}
          </select>
        </span>`;
      }
      if (a.cost == null) return "—";
      const asPaid = TravelSite.formatMoney(a.cost, paidIn);
      const wasBooked =
        a.edited && a.edited.cost != null
          ? ` <span class="stay-rate">(voucher said ${TravelSite.formatMoney(
              a.edited.cost,
              a.edited.currency || paidIn
            )})</span>`
          : "";
      if (a.homeCost == null)
        return `${asPaid} <span class="stay-rate">(no rate to convert)</span>${wasBooked}`;
      if (paidIn === (trip.homeCurrency || "MYR")) return `${asPaid}${wasBooked}`;
      return `${asPaid} <span class="stay-rate">(${home(a.homeCost, trip)})</span>${wasBooked}`;
    };

    // A value the page overrode shows what the voucher said beside it, rather
    // than quietly replacing a figure a document put there.
    const wasEdited = (a, f) =>
      a.edited && a.edited[f] != null
        ? ` <span class="stay-rate">voucher: ${escapeHtml(String(a.edited[f]))}</span>`
        : "";

    const detailRows = (a) => {
      const rows = [
        ["Place", dash(a.city) + wasEdited(a, "city")],
        [
          "Date",
          (a.date ? `${shortDate(a.date)}${a.time ? `, ${escapeHtml(a.time)}` : ""}` : "—") +
            wasEdited(a, "date"),
        ],
        ["Cost", costValue(a)],
        ["Pax", (a.pax == null ? "—" : escapeHtml(String(a.pax))) + wasEdited(a, "pax")],
      ];
      // A booking carries more than a walk-up ticket does; show the rows the
      // voucher filled in, plus any the page has since been given.
      if (a.provider || a.reservationSite || !a.addedId) {
        rows.splice(
          2,
          0,
          ["Operator", dash(a.provider) + wasEdited(a, "provider")],
          ["Booking", reservationValue(a) + wasEdited(a, "bookingNo")]
        );
      }
      if (a.ticketType) rows.push(["Ticket", dash(a.ticketType) + wasEdited(a, "ticketType")]);
      if (a.meetingPoint)
        rows.push(["Meeting point", dash(a.meetingPoint) + wasEdited(a, "meetingPoint")]);
      if (a.arriveBy) rows.push(["Be there by", dash(a.arriveBy) + wasEdited(a, "arriveBy")]);
      if (a.validity) rows.push(["Valid", dash(a.validity) + wasEdited(a, "validity")]);
      if (a.prepaid != null || a.cancellation)
        rows.push(["Paid", paidValue(a) + wasEdited(a, "cancellation")]);
      if (a.url) {
        rows.push([
          "Link",
          `<a href="${escapeHtml(a.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(
            a.url.replace(/^https?:\/\//, "").replace(/\/$/, "")
          )}</a>`,
        ]);
      }
      // An added activity keeps its remarks on the item itself — it is private
      // already, and Edit is where you change it. A booked one seeds the same
      // private note box a stay uses, so there is only ever one place to write.
      if (a.addedId && a.notes) rows.push(["Remarks", multiline(a.notes)]);
      return rows;
    };

    let out = `
      <h1>Activities</h1>
      <p class="subtitle">${items.length} activit${items.length === 1 ? "y" : "ies"} · ${
      anyCost ? `${grand} total` : "no costs recorded yet"
    }</p>
      ${
        unconverted.length
          ? `<p class="section-note">Not included in the total, having no rate to this trip's
               ${escapeHtml(trip.homeCurrency || "home currency")}:
               ${escapeHtml([...new Set(unconverted)].join(", "))}.</p>`
          : ""
      }
      ${
        canAdd
          ? `<div class="cost-toolbar">${
              extrasState.editingCosts
                ? `<span class="cost-actions">
                     <button type="button" class="todo-edit-btn" data-activity-costs-save>Save</button>
                     <button type="button" class="todo-edit-btn todo-edit-cancel"
                       data-activity-costs-cancel>Cancel</button>
                   </span>`
                : `<span class="cost-actions">
                     <button type="button" class="todo-edit-btn" data-activity-costs-edit>Edit costs</button>
                   </span>`
            }</div>
             ${
               extrasState.editingCosts
                 ? `<p class="section-note">Type what each one actually cost and pick the
                      currency, then Save. Clearing a box drops back to whatever
                      <code>data.json</code> records. Activities added on the trip are
                      priced with their own Edit.</p>`
                 : ""
             }`
          : ""
      }

      <div class="table-wrap">
        <table class="stay-table">
          <tbody>${items
            .map(
              (a) => {
                const open = canAdd && extrasState.editingKey === a.key;
                return `<tr>
                <td class="stay-summary">
                  <div class="stay-place">${escapeHtml(a.name || a.city || "Activity")}</div>
                  <div class="stay-dates">${
                    shortDate(a.date) || (a.validity ? "Open dated" : "Date not set")
                  }</div>
                  <div class="stay-price">${
                    a.homeCost != null ? home(a.homeCost, trip) : "—"
                  }</div>
                  ${a.addedId ? `<div class="activity-origin">Added on the trip</div>` : ""}
                  ${
                    canAdd && !open
                      ? `<div class="cost-actions">
                           <button type="button" class="todo-edit-btn"
                             data-activity-edit="${escapeHtml(a.key)}">Edit</button>
                           ${
                             a.addedId
                               ? `<button type="button" class="todo-edit-btn todo-edit-cancel"
                                    data-extra-remove="${escapeHtml(a.addedId)}">Remove</button>`
                               : ""
                           }
                         </div>`
                      : ""
                  }
                </td>
                <td class="stay-detail">
                  ${
                    open
                      ? activityEditForm(a, trip)
                      : `<dl>${detailRows(a)
                          .map(([k, v]) => `<dt>${k}:</dt><dd>${v}</dd>`)
                          .join("")}</dl>`
                  }
                  ${a.addedId ? "" : stayNoteHtml(a.key, a.name || a.city || "activity")}
                  ${attachmentsHtml("activity", a.key, "Tickets and vouchers")}
                </td>
              </tr>`;
              }
            )
            .join("")}</tbody>
        </table>
      </div>
      ${addBtn}`;

    if (has(people)) {
      const rows = items.map((a) => {
        const who = splitFor(a.key, a.perPerson, trip, true);
        return {
          activity: a,
          key: a.key,
          label: a.name || a.city || "Activity",
          total: a.homeCost,
          who,
          share: a.homeCost != null && who.length ? a.homeCost / who.length : null,
        };
      });
      const totals = people.map((t) =>
        rows.reduce((s, r) => s + (r.who.includes(t) && r.share != null ? r.share : 0), 0)
      );
      out += `
        <h2 class="split-head">Split per traveller ${splitEditControls()}</h2>
        <p class="section-note">${
          splitState.editing
            ? "Tick whoever shares each activity, then Save — each share is the cost divided between them."
            : "N/A — that traveller doesn't share this cost."
        }</p>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Activity</th><th class="num">Cost</th>${people
              .map((t) => `<th class="num">${escapeHtml(t)}</th>`)
              .join("")}</tr></thead>
            <tbody>${rows
              .map(
                (r) => `<tr data-split-item="${escapeHtml(r.key)}" data-split-scope="item">
                  <td>${escapeHtml(r.label)}</td>
                  <td class="num">${
                    // A column headed Cost should be editable where you are reading
                    // it, so Edit costs puts the same box here as on the card above.
                    // Both carry the activity's key and are kept in step as you type.
                    editingCosts && !r.activity.addedId
                      ? costValue(r.activity)
                      : r.total != null
                      ? home(r.total, trip)
                      : "—"
                  }</td>
                  ${people
                    .map((t) => {
                      if (splitState.editing) {
                        return `<td class="num"><input type="checkbox" class="split-check attach-check"
                          data-split-scope="item"
                          data-split-key="${escapeHtml(r.key)}" data-traveller="${escapeHtml(t)}"${
                          r.who.includes(t) ? " checked" : ""
                        } aria-label="${escapeHtml(t)} shares ${escapeHtml(r.label)}" /></td>`;
                      }
                      if (!r.who.includes(t)) return `<td class="num">N/A</td>`;
                      return `<td class="num">${r.share != null ? home(r.share, trip) : "—"}</td>`;
                    })
                    .join("")}</tr>`
              )
              .join("")}</tbody>
            <tfoot><tr><td>Total</td>
              <td class="num">${grand}</td>
              ${totals
                .map((v) => `<td class="num">${anyCost ? home(v, trip) : "—"}</td>`)
                .join("")}
            </tr></tfoot>
          </table>
        </div>`;
    }

    return out;
  }

  function setupExtras(trip, rerender) {
    extrasState.trip = trip;
    extrasState.doc = null;
    extrasState.denied = false;
    extrasState.editingKey = null;
    extrasState.draft = null;
    extrasState.editingCosts = false;
    extrasState.rerender = rerender;
    extrasState.signedIn = !!TravelSite.currentUser();
    TravelSite.onAuthChange((user) => {
      if (extrasState.unsub) {
        extrasState.unsub();
        extrasState.unsub = null;
      }
      extrasState.signedIn = !!user;
      extrasState.doc = null;
      extrasState.denied = false;
      if (user) {
        extrasState.unsub = TravelSite.watchDoc(
          extrasPath(trip),
          (data) => {
            extrasState.doc = data;
            extrasState.denied = false;
            // The added ones each want their own note and file group, and they
            // only exist once this document arrives.
            refreshAttachGroups(activityAttachGroups(trip));
            if (rerender) rerender();
          },
          () => {
            // Refused by the rules — show what data.json holds and nothing private.
            extrasState.doc = null;
            extrasState.denied = true;
            if (rerender) rerender();
          }
        );
      }
      if (rerender) rerender();
    });
  }

  function activityAttachGroups(trip) {
    return allActivities(trip).map((a) => ({ kind: "activity", key: activityKey(a) }));
  }

  function wireExtras(main, trip) {
    /** Everything typed into one card's form, as the merged shape the page uses. */
    const readCard = (form) => {
      const out = {};
      form.querySelectorAll("[data-activity-field]").forEach((el) => {
        const f = el.dataset.activityField;
        const raw = (el.value || "").trim();
        if (f === "prepaid") {
          out.prepaid = raw === "" ? null : raw === "yes";
        } else if (f === "cost" || f === "pax") {
          out[f] = raw === "" ? null : Number(raw);
        } else {
          out[f] = raw === "" ? null : raw;
        }
      });
      // Currency alone means nothing without a price, and would otherwise count
      // as an edit against every activity that has none.
      if (out.cost == null) out.currency = null;
      return out;
    };

    // The same price shows twice while editing — on the card and in the split
    // table — so typing into either has to move the other, or whichever the save
    // reads last would silently win and throw the edit away.
    main.addEventListener("input", (e) => {
      const el = e.target.closest("[data-activity-cost], [data-activity-currency]");
      if (!el) return;
      const attr = el.hasAttribute("data-activity-cost") ? "data-activity-cost" : "data-activity-currency";
      main
        .querySelectorAll(`[${attr}][data-activity-key="${el.dataset.activityKey}"]`)
        .forEach((other) => {
          if (other !== el) other.value = el.value;
        });
    });

    main.addEventListener("click", (e) => {
      if (!extrasState.signedIn || extrasState.denied) return;

      // The editors share this page and each redraws it, so leaving two open
      // would let a Save on one throw away what had been typed into the other.
      // Only one at a time, and each keeps its own Save.
      if (e.target.closest("[data-split-edit]")) {
        // wireSplits is wired first and has already redrawn with the old flags,
        // so this needs its own redraw to actually put the boxes away.
        if (!extrasState.editingCosts && !extrasState.editingKey) return;
        extrasState.editingCosts = false;
        extrasState.editingKey = null;
        extrasState.draft = null;
        if (extrasState.rerender) extrasState.rerender();
        return;
      }

      // ---- one whole activity, every field
      const editBtn = e.target.closest("[data-activity-edit]");
      if (editBtn) {
        extrasState.editingKey = editBtn.dataset.activityEdit;
        extrasState.editingCosts = false;
        splitState.editing = false;
        if (extrasState.rerender) extrasState.rerender();
        return;
      }
      if (e.target.closest("[data-activity-add]")) {
        // Held in state, not written, so Cancel on a new one leaves no trace.
        const id = newExtraId();
        extrasState.draft = {
          name: "New activity",
          city: null,
          date: null,
          time: null,
          cost: null,
          currency: trip.tripCurrency || trip.homeCurrency || null,
          pax: null,
          notes: null,
          prepaid: false,
          refs: [],
          addedId: id,
          key: attachSlug(`activity-added-${id}`),
          edited: {},
        };
        extrasState.editingKey = extrasState.draft.key;
        extrasState.editingCosts = false;
        splitState.editing = false;
        if (extrasState.rerender) extrasState.rerender();
        return;
      }
      if (e.target.closest("[data-activity-cancel]")) {
        extrasState.editingKey = null;
        extrasState.draft = null;
        if (extrasState.rerender) extrasState.rerender();
        return;
      }
      const saveBtn = e.target.closest("[data-activity-save]");
      if (saveBtn) {
        const form = saveBtn.closest("[data-activity-form]");
        const fields = readCard(form);
        if (!fields.name) return; // a nameless activity is nothing to record
        const doc = extrasDoc();
        const addedId = form.dataset.activityAdded;
        if (addedId) {
          // Added on the trip: the item itself is the record, so store it whole.
          const items = doc.items.slice();
          const i = items.findIndex((x) => x.id === addedId);
          const next = { id: addedId, ...fields };
          if (i > -1) items[i] = next;
          else items.push(next);
          doc.items = items;
          logAction(trip, extrasState.draft ? "added activity" : "edited activity", fields.name);
        } else {
          // Booked: store only what actually differs from data.json, so the file
          // stays authoritative wherever it has not been contradicted and a
          // confirmation transcribed into it later still comes through.
          const key = form.dataset.activityKey;
          const source = (trip.activities || []).find((x) => activityKey(x) === key) || {};
          const flat = {
            ...source,
            reservationSite: (source.reservation && source.reservation.site) || null,
            bookingNo: (source.reservation && source.reservation.bookingNo) || null,
          };
          const diff = {};
          Object.keys(fields).forEach((f) => {
            const was = flat[f] == null || flat[f] === "" ? null : flat[f];
            // An emptied box means "I have nothing to add here", not "this field
            // is blank" — so it drops back to data.json rather than shadowing it
            // with a null. Clearing a value the file does record is a data.json
            // edit, which is the only place a document's own words belong.
            if (fields[f] == null) return;
            if (fields[f] !== was) diff[f] = fields[f];
          });
          if (Object.keys(diff).length) doc.overrides[key] = diff;
          else delete doc.overrides[key];
          delete doc.costs[key]; // folded into overrides now
          logAction(trip, "edited activity", fields.name);
        }
        writeExtras(doc);
        extrasState.editingKey = null;
        extrasState.draft = null;
        if (extrasState.rerender) extrasState.rerender();
        return;
      }

      if (e.target.closest("[data-activity-costs-edit]")) {
        extrasState.editingCosts = true;
        extrasState.editingKey = null;
        extrasState.draft = null;
        splitState.editing = false;
        if (extrasState.rerender) extrasState.rerender();
        return;
      }
      if (e.target.closest("[data-activity-costs-cancel]")) {
        extrasState.editingCosts = false;
        if (extrasState.rerender) extrasState.rerender();
        return;
      }
      if (e.target.closest("[data-activity-costs-save]")) {
        const doc = extrasDoc();
        const costs = doc.overrides;
        // What data.json already says, so a figure typed back the same as the
        // voucher's stores nothing — leaving data.json authoritative wherever it
        // has not actually been contradicted.
        const booked = {};
        (trip.activities || []).forEach((a) => {
          booked[activityKey(a)] = a;
        });
        main.querySelectorAll("[data-activity-cost]").forEach((el) => {
          const key = el.dataset.activityKey;
          const raw = el.value.trim();
          if (raw === "") {
            // Back to data.json for the price, without discarding any other
            // field this activity has been given.
            if (costs[key]) {
              delete costs[key].cost;
              delete costs[key].currency;
              if (!Object.keys(costs[key]).length) delete costs[key];
            }
            return;
          }
          const cur = main.querySelector(`[data-activity-currency][data-activity-key="${key}"]`);
          const value = Number(raw);
          const currency = cur ? cur.value : null;
          const b = booked[key];
          if (b && b.cost === value && (b.currency || currency) === currency) {
            if (costs[key]) {
              delete costs[key].cost;
              delete costs[key].currency;
              if (!Object.keys(costs[key]).length) delete costs[key];
            }
            return;
          }
          costs[key] = { ...(costs[key] || {}), cost: value, currency: currency };
        });
        doc.overrides = costs;
        doc.costs = {}; // the old price-only shape, now folded in
        writeExtras(doc);
        logAction(trip, "updated activity costs", "what each activity cost");
        extrasState.editingCosts = false;
        if (extrasState.rerender) extrasState.rerender();
        return;
      }

      const remove = e.target.closest("[data-extra-remove]");
      if (remove) {
        const id = remove.dataset.extraRemove;
        const it = extraItems().find((x) => x.id === id);
        if (!it || !window.confirm(`Remove ${it.name}?`)) return;
        const doc = extrasDoc();
        doc.items = doc.items.filter((x) => x.id !== id);
        writeExtras(doc);
        logAction(trip, "removed activity", it.name);
        extrasState.editingKey = null;
        if (extrasState.rerender) extrasState.rerender();
      }
    });
  }

  function renderActivities(trip) {
    const redraw = () => {
      const main = document.getElementById("main");
      if (main) main.innerHTML = activitiesHtml(trip);
    };
    setupAttachments(trip, activityAttachGroups(trip), redraw);
    setupStayNotes(trip, redraw);
    setupPeople(trip, redraw);
    setupExtras(trip, redraw);
    setupSplits(trip, redraw, "who shares each activity");
    setTimeout(() => {
      const main = document.getElementById("main");
      if (!main) return;
      if (!main.dataset.stayNotesWired) {
        main.dataset.stayNotesWired = "1";
        wireStayNotes(main);
      }
      if (!main.dataset.activitiesWired) {
        main.dataset.activitiesWired = "1";
        wireSplits(main);
        wireExtras(main, trip);
      }
    }, 0);
    return activitiesHtml(trip);
  }

  // Who is on the trip. Kept in Firestore (travellers/<slug>) so the group can be
  // changed from the page rather than by editing data.json, whose `travelers` list
  // is only the starting point. Every per-person column on the site — the
  // accommodation split, the settle-up, the transport and budget splits — reads
  // this, so adding someone reaches all of them at once.
  const peopleState = { trip: null, doc: null, signedIn: false, denied: false, editing: false, unsub: null, rerender: null };

  function peoplePath(trip) {
    return "travellers/" + (trip.slug || trip.title || "trip");
  }
  /** The list as it stands: whatever has been saved, else data.json's. */
  function peopleFor(trip) {
    const d = peopleState.doc;
    if (d && Array.isArray(d.names)) return d.names;
    return (trip && trip.travelers) || [];
  }
  function writePeople(names) {
    peopleState.doc = { names: names }; // optimistic
    TravelSite.writeDoc(peoplePath(peopleState.trip), { names: names }).catch((e) =>
      console.warn("Couldn't save the traveller list:", e)
    );
  }
  function setupPeople(trip, rerender) {
    peopleState.trip = trip;
    peopleState.doc = null;
    peopleState.denied = false;
    peopleState.editing = false;
    peopleState.rerender = rerender;
    peopleState.signedIn = !!TravelSite.currentUser();
    TravelSite.onAuthChange((user) => {
      if (peopleState.unsub) {
        peopleState.unsub();
        peopleState.unsub = null;
      }
      peopleState.signedIn = !!user;
      peopleState.doc = null;
      peopleState.denied = false;
      peopleState.editing = false;
      if (user) {
        peopleState.unsub = TravelSite.watchDoc(
          peoplePath(trip),
          (data) => {
            peopleState.doc = data;
            peopleState.denied = false;
            if (rerender) rerender();
          },
          () => {
            // Refused: fall back to the public list rather than showing nothing,
            // since the names are in data.json anyway — but offer no editing.
            peopleState.doc = null;
            peopleState.denied = true;
            if (rerender) rerender();
          }
        );
      }
      if (rerender) rerender();
    });
  }

  /** The traveller list, editable in place on the Overview page. */
  function peopleHtml(trip) {
    const names = peopleFor(trip);
    if (!peopleState.signedIn || peopleState.denied) {
      // Public view: state who is going, but offer no way to change it.
      return names.length
        ? `<h2>Travelling</h2><p class="people-list">${names.map(escapeHtml).join(" · ")}</p>`
        : "";
    }
    const chips = names.length
      ? names
          .map(
            (n, i) => `<span class="person-chip">${escapeHtml(n)}${
              peopleState.editing
                ? ` <button type="button" class="person-remove" data-person-remove data-index="${i}"
                     aria-label="Remove ${escapeHtml(n)}">×</button>`
                : ""
            }</span>`
          )
          .join("")
      : `<span class="attach-empty">Nobody added yet.</span>`;
    return `
      <h2 class="people-head">Travelling
        <span class="cost-actions">${
          peopleState.editing
            ? `<button type="button" class="todo-edit-btn" data-people-done>Done</button>`
            : `<button type="button" class="todo-edit-btn" data-people-edit>Edit people</button>`
        }</span>
      </h2>
      <div class="people-row">${chips}</div>
      ${
        peopleState.editing
          ? `<form class="people-add" data-people-form>
               <input type="text" class="auth-email-input" data-person-name
                 placeholder="Name" aria-label="Name of traveller" />
               <button type="submit" class="todo-edit-btn">Add person</button>
             </form>
             <p class="section-note">Everyone here gets a column in the accommodation,
               transport and budget splits. Removing someone re-splits whatever they
               shared between the travellers left; adding them back restores it.</p>`
          : ""
      }`;
  }

  function wirePeople(main) {
    const commit = (names, action, detail) => {
      writePeople(names);
      logAction(peopleState.trip, action, detail);
      if (peopleState.rerender) peopleState.rerender();
    };
    main.addEventListener("click", (e) => {
      if (!peopleState.signedIn || peopleState.denied) return;
      if (e.target.closest("[data-people-edit]")) {
        peopleState.editing = true;
      } else if (e.target.closest("[data-people-done]")) {
        peopleState.editing = false;
      } else {
        const rm = e.target.closest("[data-person-remove]");
        if (!rm) return;
        const names = peopleFor(peopleState.trip).slice();
        const gone = names.splice(+rm.dataset.index, 1)[0];
        if (!window.confirm(`Remove ${gone} from this trip?`)) return;
        commit(names, "removed traveller", gone);
        return;
      }
      if (peopleState.rerender) peopleState.rerender();
    });
    main.addEventListener("submit", (e) => {
      const form = e.target.closest("[data-people-form]");
      if (!form) return;
      e.preventDefault();
      const input = form.querySelector("[data-person-name]");
      const name = (input.value || "").trim();
      if (!name) return;
      const names = peopleFor(peopleState.trip);
      if (names.some((n) => n.toLowerCase() === name.toLowerCase())) return;
      commit(names.concat([name]), "added traveller", name);
    });
  }

  /** Record a change against the trip currently being viewed. */
  function logAction(trip, action, detail) {
    if (!trip) return;
    TravelSite.logActivity(trip.slug || trip.title || "trip", action, detail);
  }

  // The trail of who changed what, shown on the Overview page. Private like the
  // rest: signed out there is nothing to see, and the entries cannot be edited or
  // removed by anyone — the rules refuse it, which is what makes it worth reading.
  const trailState = { trip: null, entries: [], signedIn: false, denied: false, unsub: null };

  function trailHtml() {
    if (!trailState.signedIn) return "";
    const rows = trailState.entries.length
      ? trailState.entries
          .map((e) => {
            const when = e.at
              ? new Date(e.at).toLocaleString("en-GB", {
                  day: "2-digit",
                  month: "short",
                  year: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                })
              : "";
            // The local part alone is enough to know who, and keeps the full
            // address off a shared screen.
            const who = (e.who || "").split("@")[0];
            return `<tr>
              <td>${escapeHtml(when)}</td>
              <td>${escapeHtml(who)}</td>
              <td>${escapeHtml(e.action || "")}</td>
              <td style="color:var(--text-dim)">${escapeHtml(e.detail || "")}</td>
            </tr>`;
          })
          .join("")
      : `<tr><td colspan="4" class="attach-empty">Nothing recorded yet — changes will show up here.</td></tr>`;
    return `
      <details class="transport-section" data-section="activity">
        <summary><span class="transport-section-name">Recent activity</span>${
          trailState.entries.length
            ? `<span class="transport-section-count">${trailState.entries.length}</span>`
            : ""
        }</summary>
        <div class="transport-section-body">
          ${
            trailState.denied
              ? `<p class="section-note">Couldn't read the activity trail for this trip.</p>`
              : `<p class="section-note">Every change to this trip's to-do list, remarks,
                   costs and files. Entries can't be edited or deleted, by anyone.</p>
                 <div class="table-wrap">
                   <table>
                     <thead><tr><th>When</th><th>Who</th><th>Did what</th><th>To</th></tr></thead>
                     <tbody>${rows}</tbody>
                   </table>
                 </div>`
          }
        </div>
      </details>`;
  }

  function setupTrail(trip, rerender) {
    trailState.trip = trip;
    trailState.entries = [];
    trailState.denied = false;
    trailState.signedIn = !!TravelSite.currentUser();
    TravelSite.onAuthChange((user) => {
      if (trailState.unsub) {
        trailState.unsub();
        trailState.unsub = null;
      }
      trailState.signedIn = !!user;
      trailState.entries = [];
      trailState.denied = false;
      if (user) {
        trailState.unsub = TravelSite.watchActivity(
          trip.slug || trip.title || "trip",
          50,
          (entries) => {
            trailState.entries = entries;
            trailState.denied = false;
            if (rerender) rerender();
          },
          () => {
            trailState.denied = true;
            if (rerender) rerender();
          }
        );
      }
      if (rerender) rerender();
    });
  }

  // Categories and, within Booking, subcategories render in this fixed order;
  // anything not listed falls in after, in the order it first appears in the
  // data. Uncategorised items collect under "Other" at the very end, so a trip
  // that never sets a category still renders as a plain flat list.
  const TODO_CATEGORY_ORDER = ["Booking", "Travel preparation"];
  const TODO_SUBCATEGORY_ORDER = {
    Booking: ["Accommodation", "Transport", "Attractions", "Restaurant"],
  };

  // Stable ordering by a preferred list: listed keys first in their given
  // order, the rest after in first-seen order, with `last` (e.g. "Other")
  // always pinned to the end.
  function orderKeys(keys, preferred, last) {
    const rank = (k) => {
      if (k === last) return Number.MAX_SAFE_INTEGER;
      const i = preferred.indexOf(k);
      return i === -1 ? preferred.length : i;
    };
    return keys
      .map((k, i) => [k, i])
      .sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1])
      .map((pair) => pair[0]);
  }

  // The whole to-do list lives in one Firestore document per trip
  // (todoList/<slug> = { items: [{id, task, category, subcategory, status, url,
  // remarks}] }), shared live across the signed-in group. data.json's `todo` is
  // the seed that initialises it on the first signed-in load. The list is private:
  // only the allow-list can read or write it (security rules), so a signed-out
  // visitor sees a sign-in prompt, not the list.
  const todoState = {
    trip: null,
    doc: null, // { items } from Firestore, or null before it loads / is seeded
    access: "none", // none (signed out) | ok (allow-listed) | denied (signed in, not listed)
    unsub: null,
    seeded: false,
    wired: false,
  };

  function todoItemKey(t) {
    return [t.category || "", t.subcategory || "", t.task || ""].join("|");
  }
  function todoDocPath(trip) {
    return "todoList/" + (trip.slug || trip.title || "trip");
  }
  function newTodoId() {
    return "a" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  // The seed derived from data.json — the initial items, remarks included.
  function todoSeed(trip) {
    return (trip.todo || []).map((t) => ({
      id: todoItemKey(t),
      task: t.task,
      category: t.category || "",
      subcategory: t.subcategory || "",
      status: t.status === "Done" ? "Done" : "Open",
      url: t.url || null,
      remarks: t.remarks || null,
    }));
  }
  // Current items to render: the Firestore list if present, else the seed.
  function todoItems() {
    const d = todoState.doc;
    if (d && Array.isArray(d.items)) return d.items;
    return todoSeed(todoState.trip);
  }
  function writeTodoItems(items) {
    todoState.doc = { items: items }; // optimistic
    TravelSite.writeDoc(todoDocPath(todoState.trip), { items: items }).catch((e) =>
      console.warn("Couldn't save the to-do list:", e)
    );
  }
  // First signed-in visit with no Firestore list yet: seed it from data.json.
  function maybeSeedTodo() {
    if (todoState.access === "ok" && !todoState.seeded && todoState.doc === null) {
      todoState.seeded = true;
      writeTodoItems(todoSeed(todoState.trip));
    }
  }

  const TODO_ADD_FORM = `
    <div class="todo-add">
      <button type="button" class="todo-edit-btn" data-todo-add-toggle>+ Add item</button>
      <form class="todo-add-form" data-todo-add-form hidden>
        <input type="text" class="todo-add-task" placeholder="Task" aria-label="Task" />
        <select class="todo-add-category" aria-label="Category">
          ${TODO_CATEGORY_ORDER.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join("")}
        </select>
        <select class="todo-add-subcategory" aria-label="Subcategory">
          ${TODO_SUBCATEGORY_ORDER.Booking.map(
            (s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`
          ).join("")}
        </select>
        <input type="text" class="todo-add-url" placeholder="Link (optional)" aria-label="Link" />
        <input type="text" class="todo-add-remarks" placeholder="Remarks (optional)" aria-label="Remarks" />
        <div class="todo-add-actions">
          <button type="button" class="todo-edit-btn" data-todo-add-save>Add</button>
          <button type="button" class="todo-edit-btn todo-edit-cancel" data-todo-add-cancel>Cancel</button>
        </div>
      </form>
    </div>`;

  function todoHtml(trip) {
    if (todoState.access !== "ok") {
      const msg =
        todoState.access === "denied"
          ? "Your Google account isn't on this trip's access list."
          : "This to-do list is private. Sign in (top right) to view and edit it — it's shared across your group.";
      return `<h1>Pre-trip to-do</h1><div class="empty-state">${msg}</div>`;
    }

    const items = todoItems();
    const done = items.filter((it) => it.status === "Done").length;
    const note = `<p class="todo-note">Shared list — changes save for everyone signed in.</p>`;

    if (!items.length) {
      return `
        <h1>Pre-trip to-do</h1>
        <p class="subtitle">Nothing on the list yet — add the first item below.</p>
        ${note}
        ${TODO_ADD_FORM}`;
    }

    const todoRow = (it) => {
      const isDone = it.status === "Done";
      return `<tr>
        <td class="todo-task-cell">${escapeHtml(it.task)}${
        it.url
          ? `<br><a href="${escapeHtml(
              it.url
            )}" target="_blank" rel="noopener noreferrer" style="font-size:.82rem">${escapeHtml(it.url)}</a>`
          : ""
      }</td>
        <td><select class="todo-status" data-todo-id="${escapeHtml(it.id)}" aria-label="Status">
          <option value="Open"${isDone ? "" : " selected"}>Open</option>
          <option value="Done"${isDone ? " selected" : ""}>Done</option>
        </select></td>
        <td class="todo-remarks-cell" data-todo-id="${escapeHtml(it.id)}">
          <div class="todo-remarks-text">${multiline(it.remarks)}</div>
          <button type="button" class="todo-edit-btn" data-todo-edit>Edit</button>
        </td>
        <td class="todo-actions"><button type="button" class="todo-remove-btn" data-todo-remove data-todo-id="${escapeHtml(
          it.id
        )}" title="Remove item">Remove</button></td>
      </tr>`;
    };

    let bodyRows;
    if (items.some((it) => it.category)) {
      // Grouped: category bands, and subcategory sub-bands within each.
      const cats = orderKeys(
        [...new Set(items.map((it) => it.category || "Other"))],
        TODO_CATEGORY_ORDER,
        "Other"
      );
      bodyRows = cats
        .map((cat) => {
          const group = items.filter((it) => (it.category || "Other") === cat);
          const catDone = group.filter((it) => it.status === "Done").length;
          const band = `<tr class="todo-cat-row"><td colspan="4"><span class="todo-cat-name">${escapeHtml(
            cat
          )}</span><span class="todo-cat-count">${catDone}/${group.length}</span></td></tr>`;
          // "" (no subcategory) sorts first, so those rows sit directly under
          // the category heading before any sub-band.
          const subs = orderKeys(
            [...new Set(group.map((it) => it.subcategory || ""))],
            ["", ...(TODO_SUBCATEGORY_ORDER[cat] || [])],
            null
          );
          const groups = subs
            .map((sub) => {
              const rows = group
                .filter((it) => (it.subcategory || "") === sub)
                .map(todoRow)
                .join("");
              const subBand = sub
                ? `<tr class="todo-subcat-row"><td colspan="4">${escapeHtml(sub)}</td></tr>`
                : "";
              return subBand + rows;
            })
            .join("");
          return band + groups;
        })
        .join("");
    } else {
      bodyRows = items.map(todoRow).join("");
    }

    return `
      <h1>Pre-trip to-do</h1>
      <p class="subtitle">${done} of ${items.length} done — bookings, reservations and paperwork before departure.</p>
      ${note}
      ${TODO_ADD_FORM}
      <div class="table-wrap">
        <table>
          <thead><tr><th>Task</th><th>Status</th><th>Remarks</th><th></th></tr></thead>
          <tbody>${bodyRows}</tbody>
        </table>
      </div>`;
  }

  function renderTodoMain() {
    const main = document.getElementById("main");
    if (main) main.innerHTML = todoHtml(todoState.trip);
  }

  function wireTodoOnce() {
    const main = document.getElementById("main");
    if (!main || todoState.wired) return;
    todoState.wired = true;
    const editable = () => todoState.access === "ok";
    // A fresh shallow copy of the current items, safe to mutate before writing.
    const itemsCopy = () => todoItems().map((it) => ({ ...it }));

    main.addEventListener("change", (e) => {
      const sel = e.target.closest(".todo-status");
      if (sel) {
        if (!editable()) return;
        const items = itemsCopy();
        const it = items.find((x) => x.id === sel.dataset.todoId);
        if (it) {
          it.status = sel.value;
          writeTodoItems(items);
          logAction(todoState.trip, `marked ${sel.value.toLowerCase()}`, it.task);
          renderTodoMain();
        }
        return;
      }
      const cat = e.target.closest(".todo-add-category");
      if (cat) {
        const sub = main.querySelector(".todo-add-subcategory");
        if (sub) sub.disabled = cat.value !== "Booking";
      }
    });

    main.addEventListener("click", (e) => {
      if (!editable()) return;
      const editBtn = e.target.closest("[data-todo-edit]");
      const saveBtn = e.target.closest("[data-todo-save]");
      const cancelBtn = e.target.closest("[data-todo-cancel]");
      const removeBtn = e.target.closest("[data-todo-remove]");
      const addToggle = e.target.closest("[data-todo-add-toggle]");
      const addSave = e.target.closest("[data-todo-add-save]");
      const addCancel = e.target.closest("[data-todo-add-cancel]");

      if (editBtn) {
        const cell = editBtn.closest(".todo-remarks-cell");
        const row = cell.closest("tr");
        const it = todoItems().find((x) => x.id === cell.dataset.todoId);
        const taskCell = row.querySelector(".todo-task-cell");
        if (taskCell) {
          taskCell.innerHTML = `<input type="text" class="todo-edit-task" value="${escapeHtml(
            (it && it.task) || ""
          )}" aria-label="Task" />
            <input type="text" class="todo-edit-url" value="${escapeHtml(
              (it && it.url) || ""
            )}" placeholder="Link (optional)" aria-label="Link" />`;
        }
        cell.innerHTML = `<textarea class="todo-remarks-input" rows="3">${escapeHtml(
          (it && it.remarks) || ""
        )}</textarea>
          <div class="todo-edit-actions">
            <button type="button" class="todo-edit-btn" data-todo-save>Save</button>
            <button type="button" class="todo-edit-btn todo-edit-cancel" data-todo-cancel>Cancel</button>
          </div>`;
        const ta = cell.querySelector("textarea");
        ta.focus();
        ta.setSelectionRange(ta.value.length, ta.value.length);
        return;
      }
      if (saveBtn) {
        const cell = saveBtn.closest(".todo-remarks-cell");
        const row = cell.closest("tr");
        const taskInput = row.querySelector(".todo-edit-task");
        const newTask = taskInput ? taskInput.value.trim() : null;
        if (taskInput && !newTask) {
          taskInput.focus(); // a task can't be left blank
          return;
        }
        const urlInput = row.querySelector(".todo-edit-url");
        const items = itemsCopy();
        const it = items.find((x) => x.id === cell.dataset.todoId);
        if (it) {
          if (taskInput) it.task = newTask;
          if (urlInput) it.url = urlInput.value.trim() || null;
          it.remarks = cell.querySelector("textarea").value.trim() || null;
          writeTodoItems(items);
          logAction(todoState.trip, "edited to-do", it.task);
        }
        renderTodoMain();
        return;
      }
      if (cancelBtn) {
        renderTodoMain();
        return;
      }
      if (removeBtn) {
        const id = removeBtn.dataset.todoId;
        const it = todoItems().find((x) => x.id === id);
        if (!it || !window.confirm(`Remove "${it.task}" from the list?`)) return;
        writeTodoItems(todoItems().filter((x) => x.id !== id));
        logAction(todoState.trip, "removed to-do", it.task);
        renderTodoMain();
        return;
      }
      if (addToggle) {
        const form = main.querySelector("[data-todo-add-form]");
        if (form) {
          form.hidden = false;
          addToggle.hidden = true;
          const task = form.querySelector(".todo-add-task");
          if (task) task.focus();
        }
        return;
      }
      if (addSave) {
        const form = addSave.closest("[data-todo-add-form]");
        const task = form.querySelector(".todo-add-task").value.trim();
        if (!task) {
          form.querySelector(".todo-add-task").focus();
          return;
        }
        const category = form.querySelector(".todo-add-category").value;
        const subEl = form.querySelector(".todo-add-subcategory");
        const items = itemsCopy();
        items.push({
          id: newTodoId(),
          task: task,
          category: category,
          subcategory: category === "Booking" ? subEl.value : "",
          status: "Open",
          url: form.querySelector(".todo-add-url").value.trim() || null,
          remarks: form.querySelector(".todo-add-remarks").value.trim() || null,
        });
        writeTodoItems(items);
        logAction(todoState.trip, "added to-do", task);
        renderTodoMain();
        return;
      }
      if (addCancel) renderTodoMain();
    });
  }

  function renderTodo(trip) {
    todoState.trip = trip;
    todoState.doc = null;
    todoState.access = TravelSite.currentUser() ? "ok" : "none";
    todoState.seeded = false;
    setTimeout(wireTodoOnce, 0);

    // The list is private: subscribe when signed in (live via onSnapshot). A
    // permission error means signed in but not on the allow-list; signed out
    // shows a sign-in prompt.
    TravelSite.onAuthChange((user) => {
      if (todoState.unsub) {
        todoState.unsub();
        todoState.unsub = null;
      }
      if (user) {
        todoState.access = "ok";
        todoState.doc = null;
        todoState.unsub = TravelSite.watchDoc(
          todoDocPath(trip),
          (data) => {
            todoState.doc = data;
            todoState.access = "ok";
            maybeSeedTodo();
            renderTodoMain();
          },
          () => {
            todoState.doc = null;
            todoState.access = "denied";
            renderTodoMain();
          }
        );
      } else {
        todoState.access = "none";
        todoState.doc = null;
        renderTodoMain();
      }
    });

    return todoHtml(trip);
  }

  // ---------------------------------------------------------------- attachments

  // Files attached to a specific thing on a page -- a stay, later a travel leg --
  // rather than to a separate files page, so a booking confirmation sits with the
  // hotel it belongs to. Stored in Firebase Storage under
  // trips/<slug>/<kind>/<key>/, private: viewing and uploading both need sign-in
  // and the allow-list (Storage rules). Storage has no live sync, so a group's
  // list is fetched on sign-in and re-fetched after each upload or delete.
  const ATTACH_MAX_BYTES = 25 * 1024 * 1024; // 25 MB per file
  const attachState = {
    trip: null,
    groups: [], // [{kind, key}] the page has registered
    files: {}, // "kind/key" -> [{name, fullPath, url, size, uploadedBy, uploadedAt}]
    pending: {}, // "kind/key" -> [File] chosen but not yet uploaded
    selected: {}, // "kind/key" -> Set of fullPath ticked for deletion
    notice: {}, // "kind/key" -> a message that must survive the next redraw
    signedIn: false,
    error: "",
    rerender: null, // set by the page renderer
    wired: false,
  };

  // A stable, path-safe key for a thing being attached to.
  function attachSlug(value) {
    return (
      String(value || "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 60) || "item"
    );
  }
  function attachGroupId(kind, key) {
    return kind + "/" + key;
  }
  function attachPrefix(kind, key) {
    const slug = attachState.trip.slug || attachState.trip.title || "trip";
    return `trips/${slug}/${kind}/${key}/`;
  }
  function formatBytes(n) {
    if (n === null || n === undefined || isNaN(n)) return "";
    if (n < 1024) return n + " B";
    if (n < 1024 * 1024) return Math.round(n / 1024) + " KB";
    return (n / 1024 / 1024).toFixed(1) + " MB";
  }

  // Fetch every registered group's files. Storage lists per prefix, so this is one
  // call per group -- fine for a handful of stays.
  function loadAttachments() {
    if (!attachState.signedIn || !attachState.groups.length) return;
    let refused = false;
    Promise.all(
      attachState.groups.map((g) =>
        TravelSite.listFiles(attachPrefix(g.kind, g.key))
          .then((files) => [attachGroupId(g.kind, g.key), files])
          .catch((err) => {
            if (err && /unauthor|permission|denied/i.test(err.code || err.message || "")) {
              refused = true;
            }
            return [attachGroupId(g.kind, g.key), []];
          })
      )
    ).then((pairs) => {
      const next = {};
      pairs.forEach(([id, files]) => {
        files.sort((a, b) => String(a.uploadedAt).localeCompare(String(b.uploadedAt)));
        next[id] = files;
      });
      attachState.files = next;
      attachState.denied = refused;
      if (attachState.rerender) attachState.rerender();
    });
  }

  // The attach box for one thing. Renders nothing at all when signed out, so the
  // public page is untouched.
  function attachmentsHtml(kind, key, label) {
    if (!attachState.signedIn || attachState.denied) return "";
    const id = attachGroupId(kind, key);
    const files = attachState.files[id] || [];
    // Tick boxes only earn their space once there is a choice to make; with one
    // file its own Delete is quicker. While anything is ticked the per-row Delete
    // gives way to "Delete selected", so only one delete control is ever live.
    const multi = files.length >= 2;
    const chosen = selectedFor(id);
    const anyChosen = chosen.size > 0;
    const list = files
      .map(
        (f) => `<li class="attach-file">
          ${
            multi
              ? `<input type="checkbox" class="attach-check" data-attach-check data-attach-path="${escapeHtml(
                  f.fullPath
                )}"${chosen.has(f.fullPath) ? " checked" : ""} aria-label="Select ${escapeHtml(
                  f.name
                )}" />`
              : ""
          }
          <a href="${escapeHtml(f.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(
          f.name
        )}</a>
          <span class="attach-size">${formatBytes(f.size)}</span>
          ${
            anyChosen
              ? ""
              : `<button type="button" class="attach-del" data-attach-delete data-attach-path="${escapeHtml(
                  f.fullPath
                )}" data-attach-name="${escapeHtml(f.name)}" title="Delete file">Delete</button>`
          }
        </li>`
      )
      .join("");
    const queue = attachState.pending[id] || [];
    // A notice (e.g. a delete that failed) outlives the redraw that follows the
    // action, which would otherwise wipe it before it could be read.
    const queueLabel = attachState.notice[id]
      ? escapeHtml(attachState.notice[id])
      : queue.length
      ? `${queue.length} file${queue.length > 1 ? "s" : ""} ready: ${escapeHtml(
          queue.map((f) => f.name).join(", ")
        )}`
      : "";
    const allChecked = multi && chosen.size === files.length;
    return `<div class="attach-box" data-attach-group="${escapeHtml(id)}">
      <div class="attach-head">
        ${
          multi
            ? `<input type="checkbox" class="attach-check attach-check-all" data-attach-check-all${
                allChecked ? " checked" : ""
              } aria-label="Select all files" />`
            : ""
        }
        ${escapeHtml(label || "Booking file")}${
      files.length ? ` <span class="attach-count">${files.length}</span>` : ""
    }
        ${
          anyChosen
            ? `<button type="button" class="attach-del attach-del-selected" data-attach-delete-selected>Delete selected (${chosen.size})</button>`
            : ""
        }
      </div>
      ${files.length ? `<ul class="attach-list">${list}</ul>` : `<p class="attach-empty">None attached yet.</p>`}
      <div class="attach-actions">
        <input type="file" class="attach-input" multiple aria-label="Choose files to attach" />
        <button type="button" class="todo-edit-btn" data-attach-upload>Attach</button>
        <button type="button" class="attach-del" data-attach-clear${
          queue.length ? "" : " hidden"
        }>Clear</button>
        <span class="attach-status">${queueLabel}</span>
      </div>
      <p class="attach-hint">Pick several at once, or drop files here.</p>
    </div>`;
  }

  // Which files are ticked, per group. Kept in state so a redraw (an upload
  // finishing, a note saving) doesn't silently drop the selection.
  function selectedFor(id) {
    if (!attachState.selected[id]) attachState.selected[id] = new Set();
    return attachState.selected[id];
  }

  // Files chosen but not yet uploaded, per group. Held outside the DOM so picking
  // again *adds* to the queue instead of replacing it — the native input discards
  // the previous selection each time it is used.
  function pendingFor(id) {
    if (!attachState.pending[id]) attachState.pending[id] = [];
    return attachState.pending[id];
  }
  function addPending(box, fileList) {
    const id = box.dataset.attachGroup;
    const queue = pendingFor(id);
    [...fileList].forEach((f) => {
      const dupe = queue.some((x) => x.name === f.name && x.size === f.size);
      if (!dupe) queue.push(f);
    });
    showPending(box);
  }
  function showPending(box) {
    const queue = pendingFor(box.dataset.attachGroup);
    const status = box.querySelector(".attach-status");
    const clearBtn = box.querySelector("[data-attach-clear]");
    if (clearBtn) clearBtn.hidden = !queue.length;
    if (!status) return;
    if (!queue.length) {
      status.textContent = "";
      return;
    }
    const names = queue.map((f) => f.name).join(", ");
    status.textContent = `${queue.length} file${queue.length > 1 ? "s" : ""} ready: ${names}`;
  }

  // One delegated listener for every attach box on the page.
  function wireAttachmentsOnce() {
    const main = document.getElementById("main");
    if (!main || attachState.wired) return;
    attachState.wired = true;

    // Picking files adds them to the queue rather than replacing it, so several
    // rounds of picking (or a mix of picking and dropping) upload together.
    main.addEventListener("change", (e) => {
      const input = e.target.closest(".attach-input");
      if (input) {
        const box = input.closest(".attach-box");
        addPending(box, input.files);
        input.value = ""; // let the same file be re-picked, and keep the queue ours
        return;
      }
      const all = e.target.closest("[data-attach-check-all]");
      const one = e.target.closest("[data-attach-check]");
      if (!all && !one) return;
      const box = (all || one).closest(".attach-box");
      const id = box.dataset.attachGroup;
      const chosen = selectedFor(id);
      if (all) {
        chosen.clear();
        if (all.checked) (attachState.files[id] || []).forEach((f) => chosen.add(f.fullPath));
      } else if (one.checked) {
        chosen.add(one.dataset.attachPath);
      } else {
        chosen.delete(one.dataset.attachPath);
      }
      if (attachState.rerender) attachState.rerender();
    });

    // Drag and drop onto a box.
    main.addEventListener("dragover", (e) => {
      const box = e.target.closest(".attach-box");
      if (!box) return;
      e.preventDefault();
      box.classList.add("attach-dragging");
    });
    main.addEventListener("dragleave", (e) => {
      const box = e.target.closest(".attach-box");
      if (box && !box.contains(e.relatedTarget)) box.classList.remove("attach-dragging");
    });
    main.addEventListener("drop", (e) => {
      const box = e.target.closest(".attach-box");
      if (!box) return;
      e.preventDefault();
      box.classList.remove("attach-dragging");
      if (e.dataTransfer && e.dataTransfer.files.length) addPending(box, e.dataTransfer.files);
    });

    main.addEventListener("click", (e) => {
      const uploadBtn = e.target.closest("[data-attach-upload]");
      const deleteBtn = e.target.closest("[data-attach-delete]");
      const clearBtn = e.target.closest("[data-attach-clear]");
      const delSelBtn = e.target.closest("[data-attach-delete-selected]");
      if (!uploadBtn && !deleteBtn && !clearBtn && !delSelBtn) return;
      const box = (uploadBtn || deleteBtn || clearBtn || delSelBtn).closest(".attach-box");
      const status = box.querySelector(".attach-status");
      const id = box.dataset.attachGroup;
      const [kind, key] = id.split("/");

      if (clearBtn) {
        attachState.pending[id] = [];
        attachState.notice[id] = "";
        showPending(box);
        return;
      }

      if (delSelBtn) {
        const chosen = selectedFor(id);
        const targets = (attachState.files[id] || []).filter((f) => chosen.has(f.fullPath));
        if (!targets.length) return;
        const names = targets.map((f) => f.name).join(", ");
        if (
          !window.confirm(
            `Delete ${targets.length} file${targets.length > 1 ? "s" : ""}? ${names}. This can't be undone.`
          )
        )
          return;
        delSelBtn.disabled = true;
        let gone = 0;
        const failed = [];
        attachState.notice[id] = "";
        status.textContent = `Deleting 0 of ${targets.length}…`;
        // Settle rather than race: one failure shouldn't strand the others, and
        // the ones that didn't go are worth naming.
        Promise.all(
          targets.map((f) =>
            TravelSite.deleteFile(f.fullPath)
              .then(() => {
                gone += 1;
                logAction(attachState.trip, "deleted file", f.name);
                status.textContent = `Deleting ${gone} of ${targets.length}…`;
              })
              .catch(() => failed.push(f.name))
          )
        ).then(() => {
          attachState.selected[id] = new Set();
          attachState.notice[id] = failed.length ? `Couldn't delete: ${failed.join(", ")}` : "";
          loadAttachments();
        });
        return;
      }

      if (uploadBtn) {
        const queue = pendingFor(id);
        if (!queue.length) {
          status.textContent = "Choose or drop a file first.";
          return;
        }
        const tooBig = queue.find((f) => f.size > ATTACH_MAX_BYTES);
        if (tooBig) {
          status.textContent = `"${tooBig.name}" is over 25 MB.`;
          return;
        }
        // A name already attached here would otherwise land beside its twin, since
        // each upload used to get its own key — two identical-looking rows, and no
        // way to tell which is current. One file per name per item instead: ask,
        // then overwrite the one that's there.
        const existing = new Set((attachState.files[id] || []).map((f) => f.name));
        const clashes = queue.filter((f) => existing.has(f.name));
        if (clashes.length) {
          const names = clashes.map((f) => `"${f.name}"`).join(", ");
          const ok = window.confirm(
            clashes.length === 1
              ? `${names} is already attached here. Replace it with the new version?`
              : `${clashes.length} files are already attached here (${names}). Replace them with the new versions?`
          );
          if (!ok) return;
        }

        const total = queue.length;
        attachState.notice[id] = "";
        let done = 0;
        const tick = () => {
          done += 1;
          status.textContent = `Uploading ${done} of ${total}…`;
        };
        status.textContent = `Uploading 0 of ${total}…`;
        uploadBtn.disabled = true;
        Promise.all(
          // Key on the file's own name, so re-uploading replaces rather than
          // duplicating. Encoded because a name may hold "/" or "?", which would
          // otherwise carve up the storage path.
          queue.map((f) =>
            TravelSite.uploadFile(
              attachPrefix(kind, key) + encodeURIComponent(f.name),
              f
            ).then(tick)
          )
        )
          .then(() => {
            queue.forEach((f) => logAction(attachState.trip, "attached file", f.name));
            attachState.pending[id] = [];
            loadAttachments();
          })
          .catch((err) => {
            uploadBtn.disabled = false;
            status.textContent = "Upload failed: " + err.message;
          });
        return;
      }

      const path = deleteBtn.dataset.attachPath;
      const name = deleteBtn.dataset.attachName;
      if (!window.confirm(`Delete "${name}"? This can't be undone.`)) return;
      deleteBtn.disabled = true;
      TravelSite.deleteFile(path)
        .then(() => {
          logAction(attachState.trip, "deleted file", name);
          loadAttachments();
        })
        .catch((err) => {
          deleteBtn.disabled = false;
          status.textContent = "Delete failed: " + err.message;
        });
    });
  }

  // Called by a page renderer: declare what can be attached to, and how to redraw.
  function setupAttachments(trip, groups, rerender) {
    attachState.trip = trip;
    attachState.groups = groups;
    attachState.files = {};
    attachState.denied = false;
    attachState.pending = {};
    attachState.selected = {};
    attachState.notice = {};
    attachState.rerender = rerender;
    attachState.signedIn = !!TravelSite.currentUser();
    setTimeout(wireAttachmentsOnce, 0);
    TravelSite.onAuthChange((user) => {
      attachState.signedIn = !!user;
      attachState.files = {};
      if (user) loadAttachments();
      if (attachState.rerender) attachState.rerender();
    });
  }

  /**
   * Re-register the attach groups after the page's list of things has changed.
   * The activities page needs it: the ones added during the trip arrive from
   * Firestore well after the page first set its groups up.
   */
  function refreshAttachGroups(groups) {
    attachState.groups = groups;
    if (attachState.signedIn) loadAttachments();
  }

  // ---------------------------------------------------------------- references

  /** Only http(s) links are rendered as links — the file is public and hand-edited. */
  function webUrl(url) {
    return typeof url === "string" && /^https?:\/\//i.test(url) ? url : null;
  }

  function hostOf(url) {
    try {
      return new URL(url).hostname.replace(/^www\./, "");
    } catch (e) {
      return "";
    }
  }

  // Websites worth having to hand, grouped by place in trip order. File-owned and
  // public: nothing here seeds Firestore, so the list is rewritten freely.
  function referencesHtml(trip) {
    const groups = (trip.references || []).filter((g) => g && has(g.links));
    const head = `<h1>References</h1>`;
    if (!groups.length) return head + placeholder("reference websites");

    const dayLinks = (days) =>
      (days || [])
        .map((n) => `<a class="ref-day" href="${go(`day.html?day=${encodeURIComponent(n)}`)}">Day ${escapeHtml(n)}</a>`)
        .join("");

    const linkRow = (l) => {
      const url = webUrl(l.url);
      const title = escapeHtml(l.title || (url ? hostOf(url) : "Untitled"));
      return `<li class="ref-link">
          ${
            url
              ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${title}</a>
                 <span class="ref-host">${escapeHtml(hostOf(url))}</span>`
              : `<span>${title}</span>`
          }
          ${l.note ? `<div class="ref-note">${multiline(l.note)}</div>` : ""}
        </li>`;
    };

    return (
      head +
      `<p class="subtitle">Official sites and guides for the places on the plan. Links open in a new tab.</p>` +
      groups
        .map(
          (g) => `<section class="ref-group">
            <h2>${escapeHtml(g.place || "General")}${
              has(g.days) ? ` <span class="ref-days">${dayLinks(g.days)}</span>` : ""
            }</h2>
            ${g.note ? `<p class="section-note">${multiline(g.note)}</p>` : ""}
            <ul class="ref-list">${g.links.map(linkRow).join("")}</ul>
          </section>`
        )
        .join("")
    );
  }

  function renderReferences(trip) {
    return referencesHtml(trip);
  }

  const RENDERERS = {
    index: renderIndex,
    day: renderDay,
    weather: renderWeather,
    budget: renderBudget,
    expenses: renderExpenses,
    accommodation: renderAccommodation,
    transport: renderTransport,
    activities: renderActivities,
    todo: renderTodo,
    references: renderReferences,
  };

  // ---------------------------------------------------------------- entry point

  /** Load the trip once sign-in settles, draw the header, render the section. */
  async function page(active) {
    const main = document.getElementById("main");
    const section = PAGE_TITLES[active];
    TravelSite.renderHeader({ root: ROOT, siteTitle: "Travel", homeButton: true });

    let trip;
    try {
      trip = await TravelSite.openTrip(SLUG, main);
    } catch (err) {
      main.innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`;
      return;
    }

    document.title = section ? `${section} — ${trip.title}` : trip.title;

    TravelSite.renderHeader({
      root: ROOT,
      homeButton: true,
      tripTitle: trip.title,
      tripHome: go("index.html"),
      navLinks: SECTIONS.map((x) => ({ label: x.label, href: go(x.href), active: x.key === active })),
    });

    try {
      main.innerHTML = RENDERERS[active](trip);
    } catch (err) {
      main.innerHTML = `<div class="empty-state">Couldn't render this page — ${escapeHtml(err.message)}</div>`;
      throw err;
    }
  }

  return {
    page, multiline, escapeHtml, home, local, toHome, dayCosts, checkIn,
    activityHtml, activityRoutes, placeholder, ROOT,
  };
})();
