/* The landing page: the trips this account may open, and — for the owner — the
   box that uploads one. Uploading replaces the push to GitHub: a trip goes live
   the moment it is saved. */
const Home = (() => {
  const esc = (s) =>
    String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const DATE = { day: "2-digit", month: "short", year: "numeric" };
  const dates = (t) =>
    `${TravelSite.formatDate(t.startDate, DATE)} – ${TravelSite.formatDate(t.endDate, DATE)}`;

  let trips = [];
  let picked = null; // the parsed file waiting for its Upload press
  let status = "";

  const grid = () => document.getElementById("trip-grid");
  function message(text) {
    grid().innerHTML = `<div class="empty-state">${esc(text)}</div>`;
  }

  function renderTrips() {
    if (!trips.length) {
      message(
        TravelSite.isOwner()
          ? "No trips uploaded yet. Add the first one below."
          : "No trips have been shared with this account yet."
      );
      return;
    }
    grid().innerHTML = TravelSite.sortTripsByDate(trips)
      .map((t) => {
        const when = TravelSite.tripStatus(t.startDate, t.endDate);
        const label = { current: "In progress", past: "Past", upcoming: "Upcoming" }[when];
        return `
          <a class="trip-card" href="trip/index.html?trip=${encodeURIComponent(t.slug)}">
            <span class="emoji">${esc(t.emoji || "🧳")}</span>
            <div class="trip-name">${esc(t.title)}</div>
            <div class="trip-dates">${esc(t.destination || "")} · ${dates(t)}</div>
            <span class="${when === "past" ? "badge past" : "badge"}">${label}</span>
          </a>`;
      })
      .join("");
  }

  function renderUpload() {
    const host = document.getElementById("trip-upload");
    if (!TravelSite.isOwner()) {
      host.innerHTML = "";
      return;
    }
    const existing = picked && trips.find((t) => t.slug === picked.slug);
    const saved = existing && existing.updatedAt ? ` saved ${new Date(existing.updatedAt).toLocaleString("en-GB")}` : "";
    host.innerHTML = `
      <h2>Upload a trip</h2>
      <p class="section-note">Choose the trip's <code>data.json</code>. It goes live as soon as you
        upload it, for you and anyone ticked against it below. Notes, splits and to-dos typed on
        the site are kept.</p>
      <div class="attach-actions">
        <input type="file" accept=".json,application/json" data-trip-file aria-label="Trip file" />
        ${
          picked
            ? `<button type="button" class="todo-edit-btn" data-trip-upload>${existing ? "Replace" : "Upload"}</button>`
            : ""
        }
        <span class="attach-status">${esc(status)}</span>
      </div>
      ${
        picked
          ? `<p><strong>${esc(picked.title)}</strong>, ${dates(picked)}. ${
              existing ? `Replaces the copy${esc(saved)}.` : "This is a new trip."
            }</p>`
          : ""
      }
      ${
        trips.length
          ? `<p class="section-note">Download the live copy: ${trips
              .map((t) => `<button type="button" class="auth-btn" data-trip-download="${esc(t.slug)}">${esc(t.title)}</button>`)
              .join(" ")}</p>`
          : ""
      }`;
  }

  async function refresh() {
    trips = await TravelSite.listTrips();
    renderTrips();
    renderUpload();
    AccessAdmin.mount(trips);
  }

  function wire() {
    const host = document.getElementById("trip-upload");
    host.addEventListener("change", async (e) => {
      const input = e.target.closest("[data-trip-file]");
      if (!input || !input.files.length) return;
      picked = null;
      try {
        const trip = JSON.parse(await input.files[0].text());
        status = TravelSite.tripProblem(trip) || "";
        if (!status) picked = trip;
      } catch (err) {
        status = "That file isn't valid JSON, so nothing was uploaded.";
      }
      renderUpload();
    });
    host.addEventListener("click", async (e) => {
      const download = e.target.closest("[data-trip-download]");
      try {
        if (e.target.closest("[data-trip-upload]") && picked) {
          const trip = picked;
          picked = null; // a second press can't send it twice
          status = "Uploading…";
          renderUpload();
          await TravelSite.saveTrip(trip);
          status = `${trip.title} is live.`;
          await refresh();
        } else if (download) {
          const trip = await TravelSite.readTrip(download.dataset.tripDownload);
          const url = URL.createObjectURL(
            new Blob([JSON.stringify(trip, null, 2) + "\n"], { type: "application/json" })
          );
          const a = document.createElement("a");
          a.href = url;
          a.download = `${trip.slug}.json`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        }
      } catch (err) {
        status = "That didn't work: " + err.message;
        renderUpload();
      }
    });
  }

  async function start() {
    TravelSite.renderHeader({ root: ".", siteTitle: "Travel" });
    wire();
    message("Loading…");
    if (TravelSite.IS_LOCAL) {
      // A local preview lists the files on this computer without a sign-in.
      const drafts = await TravelSite.fetchJSON("trips.json").catch(() => null);
      if (drafts) {
        trips = drafts;
        renderTrips();
        return;
      }
    }
    try {
      const user = await TravelSite.whenAuthKnown();
      TravelSite.whenAccountChanges(user ? user.email : null, () => window.location.reload());
      if (!user) {
        message("Sign in at the top of the page to see your trips.");
        return;
      }
      await refresh();
    } catch (err) {
      message(
        err.code === "permission-denied"
          ? "This account doesn't have access to any trips."
          : err.code
            ? "Couldn't load your trips. Check your connection and refresh."
            : err.message
      );
    }
  }

  return { start };
})();
