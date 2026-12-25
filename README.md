# Travel

Trip itineraries, planned and researched with Claude Code, published as a static site.

## Structure

```
index.html            Landing page — your trips newest-first, upload, who has access
404.html              Sends old /trips/<slug>/ bookmarks to the new address
serve.py              Local preview server (no-cache)
assets/               Shared stylesheet + JS (site helpers, landing page, trip renderers)
tools/                fetch_weather.py, test_settle.js
trip/                 The ten pages, shared by every trip: trip/<page>.html?trip=<slug>
  index.html          Overview — the trip at a glance: flights, hotels, day by day
  day.html            One day (&day=N): plan, weather, costs — day list switches in place
  weather.html        Whole-trip weather — one row per place, local-forecast links
  budget.html         Budget vs actual, settle-up between travellers, exchange rates
  expenses.html       What was actually spent, who paid, and who owes whom
  accommodation.html  Stays, nightly rates, per-person split
  transport.html      Flights, car rental, public transport, driving log
  activities.html     Tours and attractions, what each cost, per-person split
  todo.html           Pre-trip bookings and paperwork
  references.html     Websites for the places on the plan, grouped by place
trips/_template/      Example data.json to start a new trip from

Outside the repository, beside this folder on the owner's computer:
../Trips/<trip>/Website data/    data.json, the draft of one trip, and its NOTES.md
../Trips/weather_places.py       Coordinates for tools/fetch_weather.py
```

Trip slugs are `YYYY-MM-destination`, so folders sort chronologically.

**This repository is public and the trips are private.** The live copy of a trip is in
Firestore, and the pages load it only after sign-in. To correct a figure or reword an
activity, edit `data.json` and upload it again — never the HTML. Totals, percentages and
currency conversions are computed in the browser, so they stay consistent the same way
the old spreadsheet formulas did.

## Adding or changing a trip

1. Copy `trips/_template/data.json` into `../Trips/<trip>/Website data/` and set its
   `slug`, which is `YYYY-MM-destination`.
2. Fill in `data.json` and delete the `_`-prefixed helper keys (they are inline notes,
   ignored by the site).
3. Preview with `python serve.py`. On localhost the pages read the draft directly, with no
   sign-in, and the landing page lists every trip it finds in `../Trips/`.
4. On the live landing page, signed in as the owner, choose `data.json` under **Upload a
   trip**. It is live at once, with no push. Uploading again replaces it, and keeps what
   was typed on the site. **Download the live copy** gives the file back.
5. Tick who may open it under **Who has access**. Anyone ticked can also edit its notes,
   splits, expenses, to-dos and files; only the owner can replace the trip itself.

## data.json reference

Only `title`, `startDate`, `endDate` and `homeCurrency` are really required. **Every
section below is optional** — omit one and its page shows a placeholder rather than
breaking, so a half-planned trip still renders.

| Key | Purpose |
| --- | --- |
| `title`, `destination`, `emoji`, `notes` | Identity, shown on the trip home page |
| `startDate`, `endDate` | ISO `YYYY-MM-DD` |
| `travelers` | **Seed** for the trip's people; the live list is edited on the Overview page (see below) and drives every per-person column |
| `flights` | Outbound / return / internal legs — summarised on the trip home page, in full on the transport page |
| `checkInLeadHours` | Hours before departure to show as check-in (default 3) |
| `homeCurrency` / `tripCurrency` | ISO codes, e.g. `MYR` / `JPY` |
| `exchangeRate` | `{ per, rate }` — see below |
| `costCategories` | Optional override of the day-cost buckets |
| `summary` | `totalDays` and an optional `note` shown atop the budget page |
| `budget.categories` | `category`, `perDay`, `budget`, `actual` — in **home** currency |
| `settle` | Group cost-splitting rows; `amounts` keys must match `travelers` |
| `overview` | One row per day; `morning`/`afternoon`/`evening` activities, `remarks` (and legacy `slotRemarks`) seeding the day's private note, `temperature` list in Celsius |
| `days` | The detailed plan; each has `items` with `time`, `activity`, `costs`, `remarks`, optional `travel` |
| `accommodation` | Stays — booking, address, room, times, meal/parking/laundry, payment, optional `perPerson` split |
| `transport` | `mode`, plus optional `carRental`, `publicTransport`, `legs`, `totalKm`, `rentalTotal` |
| `activities` | Tours, attractions and tickets booked ahead; `cost` in whichever `currency` was paid. Ones paid for during the trip are added on the page instead (see below) |
| `todo` | Pre-trip checklist; `status` is `"Done"` or `"Open"`. Optional `category` + `subcategory` group the list (see below) |
| `references` | Websites grouped by place, in trip order: `{ place, days, note, links: [{ title, url, note }] }`. Optional `days` renders as links to those days. File-owned — nothing seeds Firestore. Only http(s) URLs become links |

**Currency.** `exchangeRate.rate` is the rate actually obtained, such as
the weighted average of several money-changer transactions.
`exchangeRate.rate` is how many *home* currency units you get per
`exchangeRate.per` units of *trip* currency — Japan quotes `per: 100` (3.305 MYR per
100 JPY), while somewhere like Europe would use `per: 1`. Activity costs in
`days[].items[].costs` are in **trip** currency and get converted for display;
everything in `budget`, `settle` and `accommodation` is in **home** currency. Omit
`exchangeRate` entirely for a domestic trip and cost columns collapse to one currency.

**Estimated exchange rate** (budget page) looks today's mid-market rate up live: pick a
currency and it shows what one unit — or 100, or 10,000, whichever reads sensibly — is
worth in the trip's home currency, with a **Refresh** button. It is a benchmark for
judging a money changer's offer, nothing more: **every figure on the site converts with
`exchangeRate` from `data.json`**, the rate actually obtained, and the estimate touches
none of it. When the selected currency is the trip's own, the booked rate is shown
alongside for comparison.

Rates come from the **European Central Bank** (via Frankfurter), falling back to
**exchangerate-api.com** for the currencies the ECB does not publish — which is most of
south-east Asia (TWD, VND, KHR, LAK, MMK, BND, MOP). Both are free, keyless and
CORS-enabled, which is what a public static site can actually use. **Not Google**: it
publishes no fetchable rates endpoint and its search page cannot be read from another
origin — the same constraint that puts the weather on Open-Meteo and makes travel times
a link out rather than a computed figure. A result is cached in `localStorage` per
currency pair and refreshed automatically only once it is over 12 hours old, so opening
the page is not a burst of requests.

**The Weather page** is the whole-trip counterpart to the per-day weather: one row per
place, aggregating the temperature range and conditions across every day it's visited,
so you can pack for the trip at a glance. Each place name opens its **local forecast**
(same on the day page). Which site that is comes from `weatherLinks` in the data: a trip
can pin a country's own service — Japan uses **tenki.jp**, which addresses by prefecture
area code rather than coordinates, so those links are set by `fetch_weather.py` at
prefecture level (the finest a name alone reaches, and it covers even the places without
coordinates). A place with no pinned link falls back to a point-exact **yr.no** page
built from its coordinates — fast, ad-free, and works for any country. It shares the
same Open-Meteo data, cache and Refresh button. Visit dates are shown as they actually
fall — "13–14 Oct, 28–29 Oct" for a place seen at the start and end, not one long span.

Why not a search on Google, AccuWeather or weather.com: those either land on a search
results page (AccuWeather and tenki.jp both address forecasts by an internal
location/area code, reachable only through their own search or a paid API) or load
slowly. tenki.jp and yr.no open the forecast directly and fast.

**The day page.** A sticky list of days sits beside the plan; clicking one swaps the
panel without reloading, and the URL, title and back button follow. The panel runs
Plan → Weather → Estimated cost. Weather is a row per place the day passes through,
drawn from that day's `temperature`, and the section is omitted when the list is
empty.

Each entry carries one forecast: `min`/`max`, `feelsMin`/`feelsMax`, `condition`,
`wind`, `sunrise` and `sunset`. The last three columns appear only once some entry
has them, so a trip with nothing but temperatures still renders. `note` covers a
place with no forecast — it is never filled with a guess.

Two providers, on purpose: **Open-Meteo supplies the numbers** (it is keyless and
CORS-enabled, which a browser on a static site needs), and **each place name links out
to a readable Google weather card** for a fuller view. Google can't be the data source
— its search card is not a fetchable API, and its Maps-Platform weather API needs a
billing key that a public repo would expose. The source note states both roles so the
split doesn't read as an accident.

Rainfall totals are deliberately absent: for planning, knowing the day reads "Light
rain" or "Rain" is what matters, not the millimetres.

**When the forecast doesn't exist yet.** Open-Meteo only forecasts ~16 days, so a trip
planned further out has no forecast for its later dates. Those dates fall back to the
**same dates in the most recent year the archive actually covers**, tagged
`basis: "historical"` with the `basisDate` they came from. Usually that is last year.
It is not always: a trip more than a year out has no last year to borrow from either —
planning Oct 2027 in Aug 2026, Oct 2026 has not happened, and the archive rejects the
request outright — so the lookup steps back a year at a time until the range is
genuinely past, and Oct 2025 stands in. The tag says **how far back it went** ("last
year", "2 years ago") rather than assuming, and the figures are never passed off as a
forecast; a Refresh nearer the trip replaces each one with the real forecast as it comes
into range. Dates are bucketed by source — archive for the past, forecast for the next
~16 days, a stand-in for the rest — so a trip straddling the horizon gets a real
forecast for its near days and stand-ins only for the far ones.

The stepping-back rule lives in two places that must agree — `years_back_to_archive()`
in `tools/fetch_weather.py` and `yearsBackToArchive()` in `assets/trip.js` — because one
bakes the figures into `data.json` and the other re-fetches them live. If they disagreed,
pressing Refresh would silently contradict the file. Both leave a week's margin, since
the archive trails real time by a few days.

A stand-in is **one particular year, not a seasonal average**: it says what that date did
once, which is why it is labelled with its source date rather than presented as a normal.

**Source and refresh.** The forecast comes from [Open-Meteo](https://open-meteo.com) —
free, no API key, and it sends `Access-Control-Allow-Origin: *`, so the browser can
call it directly. `tools/fetch_weather.py` bakes a forecast into `data.json` for a
static first load; the **Refresh** button on the day page then re-fetches live and
caches the result in `localStorage`. A static site can't write back to `data.json`,
so a refresh updates that browser only — re-run the script and commit to change what
everyone sees. Refresh honestly whenever, and especially as departure nears: a
forecast a fortnight out is barely better than a seasonal average, and Open-Meteo only
forecasts ~16 days, beyond which Refresh leaves the baked data untouched.

`weatherPlaces` (a `{name: {lat, lon}}` table) and `weatherTimezone` drive that live
fetch; the script writes them from its verified coordinates.

Other sources considered: Open-Meteo won on being keyless and CORS-enabled, which a
public static site needs. WeatherAPI, OpenWeatherMap, Visual Crossing and Tomorrow.io
all forecast comparably but require an API key — unusable here, since a key in a public
repo is exposed. A national service (JMA, the Met Office, NWS) is authoritative but
single-country; Open-Meteo blends several models worldwide, so the same code serves any
destination.

**The Overview page** (`index.html`) is the trip at a glance: its dates and headline
facts, the flight summary, the hotel list, then the day-by-day table. It was two pages —
a trip home and a separate overview — which said much the same thing twice.

Each day of that table renders as three colour-banded rows — morning,
afternoon, evening — showing that slot's activity.

A day has **one** remarks note, not two. `remarks` and the older per-slot
`slotRemarks` are both just **seeds** for it: they are folded into a single note (a slot
remark keeps its slot's name, "Morning: …"), and the per-slot Remarks column is gone —
it was a column of blanks squeezing the activities. That note is **private**: it renders
only when signed in. Signed
in it is **editable** and appears on every day, including ones with nothing written yet
which would otherwise offer nowhere to write it, on the same shared basis as a stay's or
flight's note (see **Firebase / private data**). It is keyed by the day's date, so
inserting a day later doesn't shift every note onto the wrong one. The hotel in
the "Staying in" column is resolved from `accommodation` by date rather than typed
twice, so correcting a stay updates the overview too, and its name links to Maps the
same way the accommodation page does — name plus address, since a property name alone
is often ambiguous. Temperatures are always Celsius
and read `City: 18 to 25 °C`: one `{location, min, max}` entry per place a day passes
through, or `note` when there is no firm range.

**Accommodation.** Each stay renders as a summary — place, dates, nights, total with
the nightly rate in brackets — beside a labelled detail list: hotel (linked to Maps),
address, reservation, room type, check-in, check-out, laundry, meal, parking and paid.
Times are 24-hour, so `checkInFrom`/`checkInTo` read "From 15:00 until 19:00" and
`checkOutUntil` reads "Until 11:00" — "until" in both. `prepaid` drives the Paid row,
with `payAtProperty` for anything owed on arrival and `cancellation` for the policy,
which always carries its year. A parking rate or condition goes in `parkingNote` and
renders as "Paid (JPY 1,000 / night)".

**Nothing priced is not the same claim as costing nothing.** While no stay carries a
`total` the header shows stays and nights alone, and the split's price column reads "—",
rather than totalling an unbooked trip to "MYR 0.00". The total appears as soon as one
stay has a price — the same principle the activities page applies to an uncosted voucher.
A blank `meal` likewise renders "—", never "N/A": write "N/A" into `data.json` when the
booking has actually been checked, and leave it null when nobody has looked.

Each row states its fact once. `remarks` is for what no other row covers — don't
repeat the payment, meal or parking there. **Note it is a seed, not page text**: see
**Commentary belongs in the file-owned fields** below before writing anything there.

Signed-in travellers also get, on each stay, an **Edit** button opening the whole
record as a form (see **Editing a stay, flight, car hire or leg** below), an **editable
remark**, and an **Attach** box for that booking's confirmation or voucher (see
**Firebase / private data**). Below the stays, **Split per traveller** with its own
**Edit split**: tick who shares each stay and the share is its price divided between
them.

The stay's **`phone`** is the property's own line — shown as a tappable `tel:` row and
editable like any other field. It is a business number, not anyone's personal one; the
traveller's own contact details stay out of `data.json` entirely. Both
are private: the remark lives in Firestore (`stayNotes/<slug>`, seeded from each stay's
`remarks`) and the files in Firebase Storage — never in the repo. `remarks` in
`data.json` is only the **seed** for the note.

Full field list per stay: `city`, `name`, `reservation` (`site`, `bookingNo`, `refs`),
`address`, `phone`, `checkIn`, `checkOut`, `nights`, `persons`, `rooms`, `roomType`,
`checkInFrom`, `checkInTo`, `checkOutUntil`, `laundry`, `meal`, `parking`,
`parkingNote`, `prepaid`, `payAtProperty`, `cancellation`, `pricePerNight`, `total`,
`remarks`, `perPerson`. `trips/_template/data.json` has a worked example of every one.

A voucher often carries more than one number — the platform's own booking ID plus the
reference it was placed under with a supplier or the property. Put the platform's in
`bookingNo` and the rest in `refs` as `{label, value}`; every one is displayed, since
either may be the one a front desk asks for.

Fill these from the booking confirmation, not from memory or an old spreadsheet: where
the two disagree, the confirmation is right. A blank renders "—", meaning nobody has
checked; write "N/A" only once you know the property genuinely does not offer it.

**Never put door codes, lock-box codes, host directions or personal contact details in
`data.json`** — everyone given the trip can read it. Booking confirmations
routinely contain all of these; copy across the property details only.

**Route notation.** Write a leg inside an activity as `A -(Mode)> B -(Mode)> C`. The
day page collapses it to a single line — **“A to C” with a Directions link** — since
the intermediate hops mostly restate what Maps returns live. Alternatives numbered
`1.` / `2.` between the same two points fold into one line, with every original
spelling kept on hover.

The mode words decide how Maps routes it: a rail or bus line gives transit, `Walk`
or `Hike` gives walking, `Drive`/`Taxi` gives driving. Intermediate stops are passed
as waypoints **except** for transit, which Google cannot route with waypoints — there
the two ends are sent and Maps works out the connection.

Endpoints are resolved rather than taken literally, so a plan can stay loosely worded:

| Written | Becomes | From |
| --- | --- | --- |
| `Hotel`, `Airbnb` | the property, linked to its address | `accommodation` |
| `Haneda`, `HND` | the airport as the booking records it, plus terminal | `flights` |
| `Store`, `Restaurant` | the venue the activity names (“Dinner at …”) | the activity |

A stay word means the property in use *at that hour* — on a moving day, anything
before the new check-in still refers to the place being left, while heading *to* the
hotel always means tonight's. Airports match on their own name or code, never the
city, so “Tokyo Station” is not mistaken for Tokyo Haneda.

**Legs with no notation.** An activity that simply says `Travel to Kitakata` also gets
a link: the destination comes from its own wording, and the start from the last
activity that named a place — walking back through the day until one does, since
`Lunch (Ita Soba)` names nowhere. `Wake up` or `Check out` counts as being at the
accommodation. Nothing is linked unless both ends resolve; a wrong direction link is
worse than none.

Write activities so this can work: `Travel to <place>`, `Explore <place>`,
`Dinner at <place>`. Opening hours and prices in brackets are ignored
(`Explore Aizu Bukeyashiki Museum (8.30am - 5pm, 850JPY)` resolves to the museum).

**The transport page.** Four **collapsible** sections — Flights, Public transport, Car
rental, Driving log — each optional and each showing a placeholder rather than breaking
when a trip has nothing of that kind. All start closed, with the number of items in the
summary, since every booking rendered in full makes for a long scroll to reach the one
you wanted; which sections are open survives the redraws an upload or note-save
triggers. Public transport sits above car rental: most trips book more of the former,
and a hire is one long-running arrangement rather than a series of legs.

- **Summary** — what the travel cost and who owes what. Flights, car hire and booked
  legs are totalled in home currency: an amount already in it is taken as is, one in the
  trip currency is converted, and one in a **third** currency (a bus booked in euros on a
  trip priced in yen) has no rate to convert through, so it is left out and **named** in
  a note rather than dropped quietly. Beneath sits a **split per traveller**. Press
  **Edit split** and tick whoever shares each cost: the share is the cost divided
  between those ticked, so it can never drift from the total the way a stored figure
  would, and anyone unticked reads N/A — a train ticket one person bought is theirs
  alone. The choice is shared through Firestore (`costSplits/<slug>`), seeded from any
  `perPerson` map in `data.json`. Give a flight a `cost` (and `currency`) for it to
  count — flights carry no price otherwise. A hire with **no fee and nothing in the
  driving log** reads "—" in both the summary and the split, not "MYR 0.00": nothing
  priced is not the same claim as costing nothing, the same rule the accommodation and
  activities pages follow. Each hire is costed **separately**, so a trip with two cars
  shows each its own figure rather than the combined total on every row.
- **Flights** — the full cards: terminals, duration, derived check-in time, and each
  flight's own note and tickets. The trip home page carries only a summary table
  (type, route, date, departure) and links here, so the booking detail lives in one
  place with the rest of the transport.
- **Car rental** — one card per hire: company, vehicle, reservation (same
  `site`/`bookingNo`/`refs` shape as an accommodation booking), and pick-up and drop-off
  each with place, address, phone, date and time, the place linking to Maps when an
  address is given. Beneath sits **Car rental costing**: the hire fee from
  `costs.rental`, then fuel, road toll and parking **added up from the driving log**,
  and an **Others** figure typed on the page. The card sums all five into Total cost
  rather than storing it twice, and states every line **in both currencies** — the hire
  is billed in home currency while fuel and tolls are paid on the road in the
  destination's, so each is converted through the trip's own `exchangeRate`. A trip
  with no rate (a domestic one) simply shows the single column.

  The **driving log** lives inside this section, since it describes the hire car's use.
  Each row links to its day and its Maps directions, and — signed in, after pressing
  **Edit costs** — takes what that day cost in fuel, tolls and parking, entered in the
  **destination's** currency. The cells are read-only until then, so a stray keystroke
  cannot change a figure, and Save writes the whole table at once while Cancel drops it. Those entries are shared through Firestore
  (`carCosts/<slug>`, keyed by the leg's date so inserting a day can't shift them onto
  another), which is why they need sign-in: a static page cannot write to `data.json`.
  The column totals and the costing above are both derived from them, so the two can
  never disagree.
- **Public transport** — one card per booked bus, train or boat leg. Departure and
  arrival each read `City (Station) — time`, the station linking to Maps when
  `fromAddress`/`toAddress` is given; an open ticket with no time printed simply omits
  it. Then `company` and `operatedBy`, the reservation — use `reservation.site` for the
  operator's **per-trip tracking page** when the ticket gives one, rather than their
  home page — and the fare with `persons`. A leg may
  set its own `currency` — a bus booked in euros on a trip whose home currency is
  ringgit would otherwise be labelled in the wrong one.

Every car hire and booked leg also carries its own editable **remark** and an **Attach**
box for the rental agreement or ticket, on the same private, signed-in-only basis as a
stay's (see **Firebase / private data**). Leave any field `null` rather than guessing —
it renders as an em dash.

**Maps and travel times.** Any activity can carry a `travel` block
(`from`, `to`, `mode`, `duration`, `distance`, `cost`) which renders as a line with a
**Directions ↗** link; the same link appears for the day's driving leg and on every
row of the transport page. The links use Google's public URL scheme — no API key, no
billing — and Maps works out the live route, time and tolls once opened.

`duration`, `distance` and `cost` are **your own figures, not computed**. Working them
out in the page would need the Google Directions API, and its key cannot be kept
secret in a public static site, so the link is the honest way to get live numbers.
Distances already recorded per day live in `transport.legs[].km`; note these are the
whole day's driving, so they read higher than a point-to-point Maps estimate.

**Flights and check-in.** Each flight card — on the transport page — shows a check-in
time so you can work backwards to when you need to leave for the airport. It defaults to 3 hours before
departure — override per flight with `checkInTime` (an exact time) or
`checkInLeadHours`, or trip-wide with a top-level `checkInLeadHours`. An early
departure correctly rolls check-in back to the previous evening. Flight times are
local to their own airport; set `arrivesNextDay` on a red-eye.

Signed-in travellers also get an editable **remark** and a **Tickets & documents** box
on each flight card (on the transport page), for boarding passes and e-tickets — the same private, in-context
pattern as a stay's (see **Firebase / private data**). A flight's `remarks` in
`data.json` is the seed for that note.

**The activities page.** Tours, attractions and tickets, each as a summary (name, date,
cost) beside a labelled detail list — the same two-column reading as a stay. Below it,
"Split per traveller": tick who shares each one and the share is the cost divided
between them, the same machinery the transport and budget splits use.

Activities come from **two places on purpose**. Booked-ahead ones live in `data.json`,
transcribed from the voucher. Ones paid for **during the trip** — the 500-yen temple, the
cable car, the ticket bought at the gate — are added on the page with **+ Add activity**
and live in Firestore (`extraActivities/<slug>`), because a static site cannot write to
its own `data.json`. They are marked "Added on the trip", and only they can be *removed*
on the page — a booked one belongs to the file that records it. Both are fully editable
(see below), and both appear in one list and one split, so the total is the trip's whole
sightseeing spend rather than only the half that was planned.

Each activity names the **currency it was paid in** — the trip's or home — and the page
converts and totals in home currency, saying so out loud if some third currency has no
rate rather than counting it as zero. **Nothing costed is not the same claim as costing
nothing**: a voucher that states no price leaves `cost` null, and the total reads "—"
until a figure exists. `date` may be null for an open-dated ticket; put the window in
`validity` instead and the card reads "Open dated".

**Every field is editable on the page.** Each card carries an **Edit** button that turns
its whole detail list into a form — name, place, date, time, operator, booking, price and
currency, pax, ticket type, meeting point, validity, paid, cancellation, link. **+ Add
activity** opens the same form on a blank one, held in memory until Save so Cancel leaves
nothing behind. **Edit costs** remains as a quick pass over prices alone, on the card and
in the split table's Cost column (the two boxes for one activity stay in step as you
type). Only one editor is open at a time — each redraws the page on Save, so leaving two
open would let one discard what had been typed into the other.

Where an edit goes depends on where the activity came from. An **added** one is stored
whole in `items`, since nothing else records it. A **booked** one stores only the fields
that actually differ from `data.json`, in `overrides: { <activityKey>: {field: value} }`.
That difference is the point: it keeps `data.json` authoritative wherever it has not been
contradicted, so **a booking confirmation transcribed into the file later still comes
through** on every field nobody has overridden. Three rules follow — emptying a box
**removes** that field's override rather than storing a blank, typing a value
**identical** to the file's stores nothing, and a value that **does** contradict the file
renders the original beside it ("Hotel lobby, ground floor · voucher: JTB desk, 3rd
floor") rather than quietly replacing what a document said. Clearing a value the file
records is a `data.json` edit, which is the only place a document's own words belong.

Overrides are keyed on the activity's **original** name and date, never the edited ones,
so renaming an activity cannot orphan its override, its private note, its attached
tickets or its place in the split. Extra `refs` on a booking stay as `data.json` has
them, being a list rather than a single value.

Split defaults differ by section, deliberately: an activity with nothing recorded is
shared by **everyone**, since it is something the group went and did, whereas a transport
ticket names its passenger and defaults to nobody rather than guessing.

**Never put ticket or QR numbers in `data.json`** — they are entry credentials,
and anyone holding the number holds the ticket. Attach the PDF to the activity instead.

**Editing a stay, flight, car hire or leg.** Each of those cards carries an **Edit**
button that turns its record into a form — every field the card shows, plus the ones a
booking rarely states and nobody has filled in yet (laundry above all). It works exactly
as the activities page does: edits go to Firestore (`recordEdits/<slug>`, one bucket per
section) and **only the fields that actually differ from `data.json` are stored**, so the
file stays authoritative wherever it has not been contradicted and **a booking
confirmation transcribed into it later still comes through**. Emptying a box removes that
field's override rather than storing a blank; typing a value identical to the file's
stores nothing; a value that contradicts the file renders the original beside it
("Sotetsu Fresa Inn Hamamatsucho · booking: Sotetsu Fresa Inn Hamamatsucho Daimon").

Overrides key off the record's **original** values, never the edited ones, so renaming a
hotel or changing a flight number cannot orphan its private note, its attached documents
or its row in the split. A record's own **currency is always offered** in its money
field — a leg booked in euros on a trip priced in yen would otherwise be silently
rewritten on the first save. `remarks` is absent from every form (each card already has
its note box), as is `perPerson` (the split owns that), as are the car's fuel, tolls and
parking (they roll up from the driving log, so the two can never disagree — only the
hire fee itself is typed here).

**+ Add stay / flight / car hire / leg** puts a blank record of that kind on the page,
for a hotel taken when a plan changed or a train nobody foresaw. Those live **whole** in
`recordEdits/<slug>.added.<section>` — nothing else records them, so there is no file to
defer to — and are marked "Added on the trip". Only they carry a **Remove**; a record
from `data.json` belongs to the file. A new one is held in memory until Save, so Cancel
leaves nothing behind. They count in the page's totals and appear in the split exactly
as the booked ones do.

**Cost categories.** Default buckets are `transport`, `fuel`, `food`, `sightseeing`,
`misc`. Override with a `costCategories` object mapping key to label; the keys you use
in `costs` must match. Day totals and the budget page's "planned spend" table roll up
from these automatically.

**The to-do page.** A flat checklist by default. Give items an optional `category`
and the list renders in grouped bands; `Booking` items can add a `subcategory` —
`Accommodation`, `Transport`, `Attractions` or `Restaurant` — which render as
sub-bands in that fixed order. Categories render `Booking` then `Travel preparation`
first, then any others in the order they appear, with each band showing its own
done/total count. Only groups that actually contain items appear (an unused
subcategory is never shown as an empty scaffold), and a trip that sets no category at
all still renders as the plain flat table — the fields are fully optional and
backward-compatible.

The page is **editable in the browser, shared across the group via Firebase**: each
row's **status** is a two-state dropdown (`Open` / `Done`), its **remarks** have an
Edit button, every row has a **Remove** button, and an **Add item** form appends new
tasks (task, category, Booking subcategory, optional link and remarks).

The whole list is **private**: it lives in one Cloud Firestore document per trip,
`todoList/<slug>` — `{ items: [{id, task, category, subcategory, status, url, remarks}] }`
— readable and writable **only by the allow-list**, and streamed live to every
signed-in traveller via `onSnapshot`. `data.json`'s `todo` is only the **seed** that
initialises the document on the first signed-in load. So a **signed-out** visitor sees
a "sign in to view" prompt (nothing leaks — not even task names); a **signed-in
allow-listed** traveller sees and edits the full list. So is every other tab. Enforced by [`firestore.rules`](firestore.rules).

See **Firebase / private data** below for how sign-in and the config are wired.

## Commentary belongs in the file-owned fields

Every `remarks` on a **stay, flight, activity, car hire, leg or overview day** is a
**seed**. The first signed-in load copies it into Firestore and the file stops governing
it from that moment — rewrite `data.json` afterwards and the old text stays there,
indistinguishable from something a traveller typed. On a trip still being planned that
becomes a growing pile of stale notes nobody can safely delete.

So planning commentary — why a day is ordered as it is, what a fare covers, what to check
before booking — goes in the **file-owned** fields instead. These are re-read from
`data.json` on every load, never copied into Firestore, and replaced wholesale by a
rebuild:

| Seeds Firestore — leave `null` | File-owned — write here |
| --- | --- |
| `overview[].remarks`, `slotRemarks` | `days[].summary` |
| `accommodation[].remarks` | `days[].items[].remarks` |
| `flights[].remarks`, `activities[].remarks` | trip-level `notes` |
| `transport.carRental[]`/`publicTransport[].remarks` | `summary.note` |

**Nothing under `days[]` is ever seeded**, which is what makes it safe — and why
the reasoning belongs there. Put a note next to the activity it explains rather than at day level.

`todo` is the one knowing exception: it seeds `todoList/<slug>` **once** and is a checklist
meant to become the group's, so it is still written from the file. That document wants
deleting once, when the plan stops moving, so it re-seeds from the final version.

## Firebase / private data

The site's code is static, on GitHub Pages. Everything about a trip is behind sign-in:
`tripData/<slug>` holds its `data.json` as text (`{ json, updatedAt }`), `tripCards/<slug>`
the title and dates the landing page lists. Beside them a **shared layer** holds the group's shared,
editable data — the to-do list, and each stay's and flight's remark and attached files
(all sign-in to view).

- **Project:** `travel-planner-40c11` (Firebase). The web config in
  [`assets/firebase-config.js`](assets/firebase-config.js) is the **public** client
  config — safe to commit, because access is enforced by security rules on Google's
  servers, not by hiding it. Until that file holds real values (not the `PASTE_…`
  placeholders), no trip can be opened.
- **Auth:** two ways in — **Google sign-in**, or an **emailed sign-in link** for anyone
  who would rather not have a Google account. The link verifies the address as part of
  signing in, so both routes arrive with a verified email and the rules treat them the
  same; the allow-list matches on the address either way. The link is bound to the
  address it was sent to, so forwarding it does not let someone else in. Enable both in
  the console under Authentication → Sign-in method (*Email/Password*, then *Email link
  (passwordless sign-in)* beneath it). Loaded lazily in [`assets/common.js`](assets/common.js) by
  dynamically importing the Firebase SDK (v10.12.0) from gstatic — so no build step and
  no change to the HTML stubs. The header shows a Sign in / Sign out control;
  `TravelSite.onAuthChange()` and `TravelSite.currentUser()` let renderers react to who
  is signed in, and `TravelSite.watchDoc()` / `writeDoc()` wrap Firestore while
  `uploadFile()` / `listFiles()` / `deleteFile()` wrap Storage.
- **Notes and attached files, in context:** a remark and its documents belong to **the
  thing they describe**, not to a separate page — a booking confirmation sits on its own
  hotel card, a boarding pass on its flight card. Each stay (accommodation page) and
  each flight (trip home) gets an editable **remark** and an **Attach** box (upload,
  open, delete), and each overview day gets an editable **Remarks** row, all rendering
  **only when signed in**. Notes live in Firestore (`stayNotes/<slug>`, one flat `byKey` map);
  files live in Firebase Storage under `trips/<slug>/<kind>/<key>/` — `<kind>` is
  `accommodation` or `flight`, and `<key>` is the hotel name + check-in, or the flight
  number + date, so a repeated property or route stays separate. Both are seeded from
  that item's `remarks` in `data.json`. Seeding **backfills**: any item whose text the
  stored document has never seen is filled in on the next signed-in load, so extending
  the seed later (flights and overview days were both added after the document existed)
  doesn't leave those notes blank.
  A note you clear is stored as an empty string rather than removed, so the backfill can
  tell "never had one" from "emptied on purpose" and won't put the old text back. Storage has no live sync, so a list is fetched on
  sign-in and re-fetched after each upload or delete. Several files can go up at once —
  pick multiple, drop them on the box, or pick repeatedly (each round **adds** to the
  queue rather than replacing it, which a bare file input does not do); the queue is
  listed before you commit it, with Clear to start over. A file is keyed by its own
  name, so **one name means one file per item** — re-uploading `voucher.pdf` asks first,
  then replaces the copy that's there rather than leaving two identical-looking rows.
  With two or more files attached, each row gains a tick box (plus a select-all in the
  header); ticking any of them swaps the per-row `Delete` for a single
  `Delete selected (n)`, so only one delete control is ever live. That takes one
  confirmation listing the names, deletes in parallel, and names anything that failed
  rather than dropping it silently.
  Original filename, uploader and timestamp are kept in each object's custom metadata; a
  25 MB per-file cap is enforced client-side. The modules (`setupAttachments` / `attachmentsHtml` / `setupStayNotes` in
  `assets/trip.js`) are generic, so the transport page can reuse them.
- **Who can read/write:** managed **from the site**, not from the rules. One Firestore
  document, `config/access` — `{ editors: [email], trips: { slug: [email] } }` — says who
  may sign in and edit, and which trips each of them may open. The **owner** email is the
  one thing still written into [`firestore.rules`](firestore.rules) and
  [`storage.rules`](storage.rules) (keep the two identical), and **only the owner can
  write that document** — otherwise anyone granted access could grant it onward or remove
  the owner. The owner always has access to everything, so there is no way to lock
  yourself out. Manage it from the **Who has access** panel on the landing page, which is
  shown to the owner alone. **The rules only take effect once pasted into the Firebase
  console** (Firestore: Build → Firestore Database → Rules; Storage: Build → Storage →
  Rules → Publish).
- **Live-site setup done once in the console:** enable Google sign-in, add
  `lahavre.github.io` to Authentication → Authorized domains, create Firestore in
  production mode, upgrade to the **Blaze** plan (a card on file; ~$0 at this scale) and
  enable Cloud Storage.
- **Who is travelling.** `travelers` in `data.json` is only the starting point. The
  Overview page carries the live list — signed in, **Edit people** adds and removes
  names — kept in Firestore at `travellers/<slug>`. Everything per-person reads it, so
  adding somebody reaches the accommodation split, the settle-up, and the transport and
  budget splits at once.
- **Budget split.** Alongside the transport split, the budget page totals each category
  (its `actual` where tallied, else `budget`) and divides it between whoever is ticked —
  **Edit split**, then Save. A category starts shared by everyone; untick anyone it does
  not apply to and they read N/A. Both splits share one document, `costSplits/<slug>`
  (`byItem` for transport and activities, `byBudget` for the budget), and each share is
  derived rather than stored, so it can never disagree with the figures or the traveller
  list. **Removing a traveller re-splits** whatever they shared between whoever is left,
  so the columns always add up; their name stays in the document, so adding them back
  restores their shares exactly.
- **Expenses.** Real spending, typed on a phone during the trip. Each one is its own
  document, `expenses/<slug>/items/<id>` — `{ kind, what, category, date, amount,
  currency, homeAmount, homeEstimated, paidBy, shares: [{name, amount}], by, at }` — so
  two people adding at the same moment can't overwrite each other. A share's `amount` is
  null for an equal split. `kind: "payment"` is one traveller paying another back: it
  moves the balances and isn't spending. Balances, totals and the fewest payments that
  settle up are worked out on every draw by `assets/settle.js`, never stored.
  An amount counts at `homeAmount` when one was typed (what the card was charged), else
  at the trip's `exchangeRate`. A third currency has no trip rate, so an estimate is
  looked up once and kept in `homeAmount` with `homeEstimated` set. Someone taken off the
  traveller list keeps their balance, because the money was still spent. The page does
  not feed the budget page's Actual column, and bookings paid in advance count only if
  they are entered as expenses.
- **Edits and additions to stays, flights, hires and legs.** `recordEdits/<slug>` —
  `{ accommodation: {<key>: {field: value}}, flights: …, carRental: …,
  publicTransport: …, added: { accommodation: [{id, …}], flights: […], … } }`. The
  per-section maps hold **only the fields that differ** from `data.json`, keyed on each
  record's original values; `added` holds records that exist nowhere else, stored whole.
  Same contract as the activities overrides below.
- **Activities added on the trip.** The activities page's **+ Add activity** writes to
  `extraActivities/<slug>` — `{ items: [{id, name, city, date, ...}], overrides:
  {<activityKey>: {field: value}} }`. `items` are activities that exist nowhere else;
  `overrides` are per-field edits to activities that live in `data.json`, storing only
  what actually differs so the file stays authoritative. (`costs`, the earlier
  price-only shape, is still read and folded in, so prices typed before this was
  generalised are not stranded.) It is a separate collection from
  `activity/<slug>/entries` below on purpose: the trail is append-only and must never
  fall under a rule that allows overwriting.
- **Activity trail.** Every change to a trip — a to-do added, marked or removed, a
  remark edited, car costs or a split updated, a file attached or deleted — writes an
  entry to `activity/<slug>/entries` recording who, what and when. It shows as a
  **Recent activity** panel on the Overview page, signed-in only, newest first. Entries
  are **append-only**: the rules allow `create` and refuse `update` and `delete` to
  everyone including the owner, and insist an entry names its true author — a trail that
  the person who broke something can quietly rewrite is not worth keeping. They sit under
  the trip rather than in one flat collection so that reading the newest first needs no
  hand-made composite index. Cost is negligible: an entry is ~200 bytes and one extra
  write, against free quotas of 20k writes/day and 1 GiB.
- **Sign-in emails come from `noreply@<project>.firebaseapp.com`.** Firebase can send
  them from your own domain instead — Authentication → Templates → the pencil →
  *Customize domain*, then add the TXT and CNAME records it gives you and wait for
  verification (up to 24 hours). The feature costs nothing; **it needs a domain you
  control the DNS for**, which `lahavre.github.io` is not, so it waits on buying one.
  Worth doing **together with** putting the site itself on that domain — GitHub Pages
  supports custom domains free, so one registration (~$10–15/year) would serve both.
  Until then, Templates also lets you set the **sender name** and **reply-to** with no
  domain at all, which is most of the polish for none of the cost.
## Local preview

The pages use `fetch()`, so they need to be served over HTTP — opening the files
directly with `file://` will not work.

```
python serve.py
```

Then visit <http://localhost:8080>. `serve.py` is `http.server` plus no-cache headers,
so edits to `assets/*.js` and `data.json` show up on a normal refresh instead of
appearing to do nothing until a hard reload.

Dates render day-first (`13 Oct 2023`) on every device — the locale is pinned in
`assets/common.js` rather than following the viewer's browser.

## Tools

`tools/` holds scripts that are not part of the site:

- `fetch_weather.py <data.json>` — fills `temperature[]` in **both** `days[]` and
  `overview[]` (they are separate lists of the same shape for the same dates, and the
  overview's temperature column reads its own — filling only one leaves the other stale),
  from Open-Meteo,
  which needs no key. It picks the forecast API for a trip still ahead and the
  archive for one already past, from the trip's own dates. Coordinates live in a
  `PLACES` table in `../Trips/weather_places.py` (private), taken from Open-Meteo's geocoder and checked against
  the region each place belongs to. **Add a place only once its coordinates are
  verified**: an onsen or a summit often geocodes to a same-named town elsewhere, or
  to a valley hundreds of metres below, and weather from the wrong altitude is worse
  than none. Anything left out keeps whatever the trip recorded.

- `test_settle.js` — checks the expense sums: `node tools/test_settle.js`.

## Publishing

Live at <https://lahavre.github.io/travel/>, served by GitHub Pages from `main`
(Settings → Pages → Source: Deploy from a branch → `main` / `(root)`). Pushing to
`main` redeploys the code only (trips are uploaded on the landing page); allow a minute, and note Pages sets `Cache-Control: max-age=600`,
so a hard refresh may be needed to see a change immediately.

The empty `.nojekyll` file at the repo root is **required**. Without it GitHub Pages
runs the files through Jekyll, which silently drops anything whose name starts with an
underscore — that would 404 the whole of `trips/_template/`. Keep it, and the
published site matches the repo exactly.
