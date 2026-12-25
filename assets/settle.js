/* The sums behind the expenses page: who has paid what, whose share it was, and the
   fewest payments that settle it. No page and no Firebase here, so
   tools/test_settle.js can check it on its own. Everything is added up in whole cents
   (minor units of the home currency), so the balances always come to exactly zero. */
const Settle = (() => {
  /**
   * Divide `total` whole cents in proportion to `weights`. The parts always add up to
   * the total. Cents left over go to the largest remainders; between equal ones `seed`
   * picks who, so the same person doesn't absorb the odd cent every time.
   */
  function allocate(total, weights, seed = 0) {
    const sum = weights.reduce((a, b) => a + b, 0);
    if (!weights.length || !(sum > 0)) return weights.map(() => 0);
    const n = weights.length;
    const exact = weights.map((w) => (total * w) / sum);
    const parts = exact.map((v) => Math.floor(v + 1e-9));
    let left = total - parts.reduce((a, b) => a + b, 0);
    const order = weights
      .map((w, i) => i)
      .filter((i) => weights[i] > 0)
      .sort((a, b) => {
        const gap = exact[b] - parts[b] - (exact[a] - parts[a]);
        return Math.abs(gap) > 1e-6 ? gap : ((a + seed) % n) - ((b + seed) % n);
      });
    for (let i = 0; left > 0; i++, left--) parts[order[i % order.length]] += 1;
    return parts;
  }

  /** A small stable number from an expense's id, for `seed` above. */
  function seedOf(id) {
    let h = 0;
    for (const ch of String(id || "")) h = (h * 31 + ch.charCodeAt(0)) % 9973;
    return h;
  }

  /**
   * Add everything up. An entry is
   *   { id, kind: "expense" | "payment", paidBy, shares: [{ name, amount }] }
   * where a share's amount is null for an equal split. A payment is money handed from
   * paidBy to the one name in shares: it moves the balances but isn't spending.
   * `centsOf(entry)` gives its value in home cents, or null when it can't be converted;
   * those are returned in `skipped` for the page to say so.
   * Anyone named in an entry is counted even if they have since left the traveller
   * list: their money was still spent.
   */
  function ledger(entries, people, centsOf) {
    const rows = new Map();
    const row = (name) => {
      if (!rows.has(name)) rows.set(name, { name, paid: 0, share: 0, sent: 0, received: 0, balance: 0 });
      return rows.get(name);
    };
    people.forEach(row);
    const skipped = [];
    const byCategory = new Map();
    let spent = 0;

    entries.forEach((e) => {
      const cents = centsOf(e);
      const shares = Array.isArray(e.shares) ? e.shares.filter((s) => s && s.name) : [];
      const byAmount = shares.some((s) => s.amount != null);
      const weights = shares.map((s) => (byAmount ? Number(s.amount) || 0 : 1));
      if (cents == null || !e.paidBy || !weights.some((w) => w > 0)) {
        skipped.push(e);
        return;
      }
      const isPayment = e.kind === "payment";
      row(e.paidBy)[isPayment ? "sent" : "paid"] += cents;
      allocate(cents, weights, seedOf(e.id)).forEach((part, i) => {
        row(shares[i].name)[isPayment ? "received" : "share"] += part;
      });
      if (!isPayment) {
        spent += cents;
        const category = e.category || "Other";
        byCategory.set(category, (byCategory.get(category) || 0) + cents);
      }
    });

    rows.forEach((r) => (r.balance = r.paid + r.sent - r.share - r.received));
    return { rows: [...rows.values()], spent, byCategory, skipped };
  }

  /** Largest debt to largest credit until nothing is left: at most n - 1 payments. */
  function greedy(group) {
    const left = group.map((g) => ({ ...g }));
    const out = [];
    for (;;) {
      left.sort((a, b) => a.balance - b.balance);
      const from = left[0];
      const to = left[left.length - 1];
      if (!from || from.balance >= 0 || to.balance <= 0) return out;
      const cents = Math.min(-from.balance, to.balance);
      out.push({ from: from.name, to: to.name, cents });
      from.balance += cents;
      to.balance -= cents;
    }
  }

  /**
   * The fewest payments that clear every balance. Greedy alone can take one too many:
   * when some of the group cancel out among themselves, settling them separately saves
   * a payment. So split the group into as many such sets as it has, and settle each.
   */
  function payments(rows) {
    const open = rows.filter((r) => r.balance !== 0).map(({ name, balance }) => ({ name, balance }));
    const n = open.length;
    if (n > 14) return greedy(open); // the search doubles with each person
    const size = 1 << n;
    const sum = new Array(size).fill(0);
    const best = new Int8Array(size); // most zero-sum sets found within this subset
    const via = new Int8Array(size); // the person whose removal gave that best
    for (let mask = 1; mask < size; mask++) {
      const low = 31 - Math.clz32(mask & -mask);
      sum[mask] = sum[mask & (mask - 1)] + open[low].balance;
      let top = -1;
      for (let i = 0; i < n; i++) {
        if (mask & (1 << i) && best[mask ^ (1 << i)] > top) {
          top = best[mask ^ (1 << i)];
          via[mask] = i;
        }
      }
      best[mask] = top + (sum[mask] === 0 ? 1 : 0);
    }
    // Walk back, closing a set each time what remains adds up to zero.
    const out = [];
    let group = [];
    for (let mask = size - 1; mask; ) {
      const i = via[mask];
      group.push(open[i]);
      mask ^= 1 << i;
      if (sum[mask] === 0) {
        out.push(...greedy(group));
        group = [];
      }
    }
    return out;
  }

  return { allocate, ledger, payments };
})();

if (typeof module !== "undefined") module.exports = Settle;
