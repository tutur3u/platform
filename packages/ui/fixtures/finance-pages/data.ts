// Invented sample data for the Finance pages fixture. No real workspace data.
const day = (offset: number) =>
  new Date(Date.UTC(2026, 10, 1 + offset)).toISOString().slice(0, 10);

export const wallets = [
  {
    id: 'w1',
    name: 'Everyday account',
    balance: 18_400_000,
    currency: 'VND',
    type: 'STANDARD',
  },
  {
    id: 'w2',
    name: 'Savings',
    balance: 52_000_000,
    currency: 'VND',
    type: 'STANDARD',
  },
];

export const categories = [
  {
    id: 'c1',
    name: 'Meals',
    is_expense: true,
    color: 'ORANGE',
    icon: null,
    amount: 3_200_000,
    transaction_count: 24,
  },
  {
    id: 'c2',
    name: 'Software',
    is_expense: true,
    color: 'BLUE',
    icon: null,
    amount: 1_950_000,
    transaction_count: 6,
  },
  {
    id: 'c3',
    name: 'Travel',
    is_expense: true,
    color: 'PURPLE',
    icon: null,
    amount: 1_600_000,
    transaction_count: 3,
  },
  {
    id: 'c4',
    name: 'Salary',
    is_expense: false,
    color: 'GREEN',
    icon: null,
    amount: 32_000_000,
    transaction_count: 1,
  },
];

export const tags = [
  {
    id: 't1',
    name: 'Team',
    color: '#3b82f6',
    description: 'Shared team costs',
    transaction_count: 12,
    income_count: 0,
    expense_count: 12,
    total_income: 0,
    total_expense: 2_400_000,
    net_total: -2_400_000,
  },
  {
    id: 't2',
    name: 'Reimbursable',
    color: '#22c55e',
    description: null,
    transaction_count: 4,
    income_count: 1,
    expense_count: 3,
    total_income: 500_000,
    total_expense: 900_000,
    net_total: -400_000,
  },
  {
    id: 't3',
    name: 'Subscriptions',
    color: '#a855f7',
    description: 'Monthly tools',
    transaction_count: 7,
    income_count: 0,
    expense_count: 7,
    total_income: 0,
    total_expense: 1_300_000,
    net_total: -1_300_000,
  },
];

export const recurring = [
  {
    id: 'r1',
    name: 'Office rent',
    description: null,
    amount: -8_000_000,
    wallet_id: 'w1',
    category_id: null,
    frequency: 'monthly',
    start_date: day(0),
    end_date: null,
    next_occurrence: day(30),
    is_active: true,
  },
  {
    id: 'r2',
    name: 'Design tool seats',
    description: 'Two seats',
    amount: -1_950_000,
    wallet_id: 'w1',
    category_id: 'c2',
    frequency: 'monthly',
    start_date: day(4),
    end_date: null,
    next_occurrence: day(34),
    is_active: true,
  },
  {
    id: 'r3',
    name: 'Salary',
    description: null,
    amount: 32_000_000,
    wallet_id: 'w2',
    category_id: 'c4',
    frequency: 'monthly',
    start_date: day(24),
    end_date: null,
    next_occurrence: day(54),
    is_active: true,
  },
];

export const upcoming = [
  {
    id: 'r1',
    name: 'Office rent',
    amount: -8_000_000,
    next_occurrence: day(30),
    wallet_name: 'Everyday account',
    category_name: null,
  },
  {
    id: 'r2',
    name: 'Design tool seats',
    amount: -1_950_000,
    next_occurrence: day(34),
    wallet_name: 'Everyday account',
    category_name: 'Software',
  },
];

const budget = (
  id: string,
  name: string,
  amount: number,
  spent: number,
  category_id: string | null
) => ({
  id,
  name,
  amount,
  spent,
  category_id,
  description: null,
  alert_threshold: 80,
  created_at: day(0),
  end_date: null,
  is_active: true,
  period: 'monthly',
  start_date: day(0),
  updated_at: day(0),
  wallet_id: null,
  ws_id: 'ws',
});

export const budgets = [
  budget('b1', 'Meals', 4_000_000, 3_200_000, 'c1'),
  budget('b2', 'Software', 5_000_000, 2_000_000, 'c2'),
  budget('b3', 'Travel', 1_500_000, 1_600_000, 'c3'),
];

export const budgetStatus = budgets.map((b) => ({
  budget_id: b.id,
  budget_name: b.name,
  amount: b.amount,
  spent: b.spent,
  remaining: b.amount - b.spent,
  percentage_used: Math.round((b.spent / b.amount) * 100),
  is_over_budget: b.spent > b.amount,
  is_near_threshold: b.spent / b.amount >= 0.8,
}));

const debt = (
  id: string,
  name: string,
  type: 'debt' | 'loan',
  principal: number,
  paid: number,
  counterparty: string
) => ({
  id,
  name,
  type,
  counterparty,
  ws_id: 'ws',
  description: null,
  principal_amount: principal,
  currency: 'VND',
  interest_rate: null,
  interest_type: null,
  start_date: day(0),
  due_date: day(90),
  status: 'active',
  wallet_id: 'w1',
  creator_id: 'u1',
  created_at: day(0),
  updated_at: day(0),
  total_paid: paid,
  total_interest_paid: 0,
  remaining_balance: principal - paid,
  progress_percentage: Math.round((paid / principal) * 100),
});

export const debts = [
  debt(
    'd1',
    'Laptop instalment',
    'debt',
    24_000_000,
    8_000_000,
    'Electronics store'
  ),
  debt('d2', 'Loan to a friend', 'loan', 5_000_000, 1_000_000, 'Minh'),
  debt('d3', 'Equipment lease', 'debt', 12_000_000, 9_000_000, 'Lease partner'),
];

export const debtSummary = {
  total_debts: 2,
  total_loans: 1,
  active_debt_count: 2,
  active_loan_count: 1,
  total_debt_remaining: 19_000_000,
  total_loan_remaining: 4_000_000,
  net_position: -15_000_000,
};

const series = Array.from({ length: 30 }, (_, i) => ({
  period: day(i),
  total_income: i % 10 === 0 ? 12_000_000 : 400_000 + ((i * 37) % 5) * 150_000,
  total_expense: 600_000 + ((i * 53) % 7) * 180_000,
}));

export const incomeExpense = {
  data: series,
  total_income: series.reduce((s, p) => s + p.total_income, 0),
  total_expense: series.reduce((s, p) => s + p.total_expense, 0),
  average_income: 1_600_000,
  average_expense: 1_100_000,
  net_total: 14_200_000,
  opening_balance: 56_000_000,
  closing_balance: 70_400_000,
};

export const balanceTrend = series.map((p, i) => ({
  date: p.period,
  balance: 56_000_000 + i * 480_000,
}));

export const categoryBreakdown = categories
  .filter((c) => c.is_expense)
  .map((c) => ({
    period: day(0),
    category_id: c.id,
    category_name: c.name,
    category_icon: null,
    category_color: c.color,
    total: c.amount,
  }));

export const incomeWithConfidential = 62_000_000;
export const incomeWithoutConfidential = 41_000_000;

export const overviewRange = { startDate: day(0), endDate: day(29) };

export const overview = {
  walletCount: 2,
  categoryCount: 4,
  invoiceCount: 0,
  inventoryPending: [],
  inventoryReconciliation: {
    chargebackHolds: [],
    grossSales: [],
    netSales: [],
    refunds: [],
  },
};
