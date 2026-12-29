// The right answers, copied by hand from docs/audit/example-company.md, which was worked
// out from the agreed rules and checked by the user on 2026-12-29. If the app disagrees
// with a figure here, the app is wrong until the user says otherwise.

export const NOVEMBER = {
  revenue: "1244.29", cost: "935", profit: "309.29", exchange: "-20.00", expenses: "300", cashIn: "874.29", cashOut: "1700",
  accounts: {
    "Dollar safe": { balance: "8960.00", cost: "8960.00" },
    "Dinar drawer": { balance: "6260.00", cost: "894.29" },
    "Dinar bank": { balance: "2250.00", cost: "300.00" },
  },
  stock: { FILTER: { quantity: "63", cost: "11.00" }, PAD: { quantity: "26", cost: "22.00" } },
  stockValue: "1265",
};

export const DECEMBER = {
  revenue: "-12", cost: "-9.89", profit: "-2.11", exchange: "20.36", expenses: "0", salaries: "500.00", broken: "12.11",
  cashIn: "1516.45", cashOut: "2044.67",
  accounts: {
    "Dollar safe": { balance: "8938.00", cost: "8938.00" },
    "Dinar drawer": { balance: "2090.00", cost: "295.19" },
    "Dinar bank": { balance: "2980.00", cost: "399.46" },
    "Old till": { balance: "0.00", cost: "0.00" },
  },
  stock: { FILTER: { quantity: "98", cost: "12.11" }, PAD: { quantity: "27", cost: "22.00" } },
  stockValue: "1780.78",
  cashWorthToday: "9672.78",
};

export const BOTH = { revenue: "1232.29", cost: "925.11", profit: "307.18", exchange: "0.36", result: "-504.57" };

/** Exchange gain/loss line by line, as the report should list it over both months. */
export const EXCHANGE_LINES = ["-20.00", "0.00", "1.28", "4.96", "2.48", "10.19", "1.45"];

/** Outstanding on 31 December: [party, currency, side, amount]. */
export const OWED = [
  ["Alpha", "USD", "PAYABLE", "131.00"],
  ["Lender", "USD", "PAYABLE", "600.00"],
  ["Omar", "USD", "PAYABLE", "87.00"],
  ["Salem", "LYD", "RECEIVABLE", "700.00"],
];
