/* Checks assets/settle.js.   node tools/test_settle.js */
const assert = require("assert");
const Settle = require("../assets/settle.js");

const equal = (...names) => names.map((name) => ({ name, amount: null }));
const cents = (e) => e.cents;
const balances = (l) => Object.fromEntries(l.rows.map((r) => [r.name, r.balance]));

// Shares add up to the total, and the odd cent moves around.
assert.deepStrictEqual(Settle.allocate(900, [1, 1, 1]), [300, 300, 300]);
assert.deepStrictEqual(Settle.allocate(1000, [1, 1, 1], 0), [334, 333, 333]);
assert.notDeepStrictEqual(Settle.allocate(1000, [1, 1, 1], 1), [334, 333, 333]);
assert.deepStrictEqual(Settle.allocate(100, [0, 3, 1]), [0, 75, 25]);

// An equal split, a split by amount, and one person's own purchase.
let l = Settle.ledger(
  [
    { id: "a", paidBy: "A", cents: 9000, category: "Food", shares: equal("A", "B", "C") },
    { id: "b", paidBy: "B", cents: 1000, category: "Food", shares: [{ name: "A", amount: 700 }, { name: "C", amount: 300 }] },
    { id: "c", paidBy: "C", cents: 500, shares: equal("C") },
  ],
  ["A", "B", "C"],
  cents
);
assert.deepStrictEqual(balances(l), { A: 5300, B: -2000, C: -3300 });
assert.strictEqual(l.spent, 10500);
assert.deepStrictEqual([...l.byCategory], [["Food", 10000], ["Other", 500]]);
assert.deepStrictEqual(Settle.payments(l.rows), [
  { from: "C", to: "A", cents: 3300 },
  { from: "B", to: "A", cents: 2000 },
]);

// A payment moves the balance, not the spending.
l = Settle.ledger(
  [
    { id: "a", paidBy: "A", cents: 9000, shares: equal("A", "B") },
    { id: "p", kind: "payment", paidBy: "B", cents: 4500, shares: equal("A") },
  ],
  ["A", "B"],
  cents
);
assert.deepStrictEqual(balances(l), { A: 0, B: 0 });
assert.strictEqual(l.spent, 9000);
assert.deepStrictEqual(Settle.payments(l.rows), []);

// Someone taken off the traveller list still counts; what can't be converted is reported.
l = Settle.ledger(
  [
    { id: "a", paidBy: "A", cents: 1000, shares: equal("A", "Gone") },
    { id: "b", paidBy: "A", cents: null, shares: equal("A") },
    { id: "c", paidBy: "A", cents: 1000, shares: [] },
  ],
  ["A"],
  cents
);
assert.deepStrictEqual(balances(l), { A: 500, Gone: -500 });
assert.deepStrictEqual(l.skipped.map((e) => e.id), ["b", "c"]);

// Two sets that cancel out on their own: 3 payments, where largest-first takes 4.
const rows = [["A", 600], ["B", 500], ["C", -500], ["D", -400], ["E", -200]].map(([name, balance]) => ({ name, balance }));
assert.strictEqual(Settle.payments(rows).length, 3);

// Random groups: balances sum to zero and the payments clear every one of them.
let state = 7;
const rand = (n) => (state = (state * 48271) % 2147483647) % n;
for (let run = 0; run < 500; run++) {
  const people = "ABCDEFGH".slice(0, 2 + rand(7)).split("");
  const entries = Array.from({ length: 1 + rand(12) }, (_, i) => {
    const among = people.filter(() => rand(2));
    return { id: "e" + run + i, paidBy: people[rand(people.length)], cents: 1 + rand(99999), shares: equal(...(among.length ? among : people)) };
  });
  const { rows: r } = Settle.ledger(entries, people, cents);
  assert.strictEqual(r.reduce((s, x) => s + x.balance, 0), 0);
  const after = Object.fromEntries(r.map((x) => [x.name, x.balance]));
  const pays = Settle.payments(r);
  pays.forEach((p) => {
    assert(p.cents > 0);
    after[p.from] += p.cents;
    after[p.to] -= p.cents;
  });
  assert(Object.values(after).every((v) => v === 0));
  assert(pays.length < people.length);
}
console.log("settle.js: all checks passed");
