import type {
  BarcodeRecord,
  DashboardData,
  Expense,
  StockMovement,
  User,
} from "./types";

export const stockMovements: StockMovement[] = [
  { id: "mv-001", date: "2025-06-21 11:58", productId: "p-003", type: "sale", qty: -2, reference: "S-2025-1003", user: "Luca Fontana" },
  { id: "mv-002", date: "2025-06-21 10:05", productId: "p-020", type: "sale", qty: -20, reference: "S-2025-1002", user: "Sara De Santis" },
  { id: "mv-003", date: "2025-06-21 09:12", productId: "p-010", type: "sale", qty: -1, reference: "S-2025-1001", user: "Sara De Santis" },
  { id: "mv-004", date: "2025-06-20 17:40", productId: "p-064", type: "adjustment", qty: -3, reference: "ADJ-0091", user: "Davide Moretti", note: "Cycle count: 3 boxes missing, possible theft" },
  { id: "mv-005", date: "2025-06-20 14:22", productId: "p-022", type: "return", qty: 40, reference: "R-2025-504", user: "Sara De Santis", note: "Broken bricks returned by Costruzioni Rossi" },
  { id: "mv-006", date: "2025-06-19 16:05", productId: "p-020", type: "purchase", qty: 200, reference: "GR-2025-401", user: "Davide Moretti" },
  { id: "mv-007", date: "2025-06-19 16:02", productId: "p-024", type: "purchase", qty: 100, reference: "GR-2025-401", user: "Davide Moretti" },
  { id: "mv-008", date: "2025-06-19 10:30", productId: "p-005", type: "damage", qty: -2, reference: "DMG-0014", user: "Davide Moretti", note: "Water damage from roof leak, shelf A1-06" },
  { id: "mv-009", date: "2025-06-18 15:10", productId: "p-071", type: "sale", qty: -2, reference: "S-2025-1009", user: "Giulia Marini" },
  { id: "mv-010", date: "2025-06-18 09:00", productId: "p-001", type: "transfer", qty: 6, reference: "TR-0032", user: "Davide Moretti", note: "Moved to warehouse overflow rack W-2" },
  { id: "mv-011", date: "2025-06-17 13:45", productId: "p-015", type: "return", qty: 1, reference: "R-2025-501", user: "Giulia Marini" },
  { id: "mv-012", date: "2025-06-16 11:20", productId: "p-033", type: "sale", qty: -6, reference: "S-2025-1005", user: "Sara De Santis" },
  { id: "mv-013", date: "2025-06-15 10:15", productId: "p-042", type: "adjustment", qty: 1, reference: "ADJ-0088", user: "Davide Moretti", note: "Found tap under counter, returned to stock" },
  { id: "mv-014", date: "2025-06-14 16:50", productId: "p-002", type: "purchase", qty: 10, reference: "GR-2025-402", user: "Davide Moretti" },
  { id: "mv-015", date: "2025-06-13 09:30", productId: "p-050", type: "sale", qty: -4, reference: "S-2025-0995", user: "Luca Fontana" },
];

export const barcodes: BarcodeRecord[] = [
  { id: "bc-001", productId: "p-001", barcode: "4002395123041", type: "EAN13", label: "Bosch drill 18V", printedCount: 24, status: "active" },
  { id: "bc-002", productId: "p-002", barcode: "4007817518893", type: "EAN13", label: "Makita grinder", printedCount: 15, status: "active" },
  { id: "bc-003", productId: "p-010", barcode: "0808561000001", type: "EAN13", label: "Stanley hammer", printedCount: 42, status: "active" },
  { id: "bc-004", productId: "p-011", barcode: "0808561000025", type: "EAN13", label: "Stanley tape 25m", printedCount: 67, status: "active" },
  { id: "bc-005", productId: "p-020", barcode: "8001234000025", type: "CODE128", label: "Cement 25kg", printedCount: 210, status: "active" },
  { id: "bc-006", productId: "p-022", barcode: "8001234000247", type: "CODE128", label: "Clay brick", printedCount: 0, status: "printed" },
  { id: "bc-007", productId: "p-033", barcode: "8712345678901", type: "EAN13", label: "Philips LED E27", printedCount: 230, status: "active" },
  { id: "bc-008", productId: "p-050", barcode: "8712345111111", type: "EAN13", label: "Sikkens paint 9L", printedCount: 16, status: "active" },
  { id: "bc-009", productId: "p-060", barcode: "4012345000035", type: "EAN13", label: "Wood screws 3.5x40", printedCount: 72, status: "active" },
  { id: "bc-010", productId: "p-073", barcode: "8012345999991", type: "QR", label: "Potting soil 50L", printedCount: 64, status: "active" },
  { id: "bc-011", productId: "p-005", barcode: "4002395998871", type: "EAN13", label: "Bosch impact driver", printedCount: 8, status: "disabled" },
  { id: "bc-012", productId: "p-080", barcode: "4002395333311", type: "EAN13", label: "Bosch silicone", printedCount: 88, status: "active" },
];

export const expenses: Expense[] = [
  { id: "ex-001", date: "2025-06-01", category: "Rent", description: "Store rent — June 2025", vendor: "Immobiliare Duomo", amount: 2400.0, paymentMethod: "transfer", hasReceipt: true },
  { id: "ex-002", date: "2025-06-03", category: "Utilities", description: "Electricity bill (May)", vendor: "A2A Energia", amount: 612.4, paymentMethod: "transfer", hasReceipt: true },
  { id: "ex-003", date: "2025-06-05", category: "Salaries", description: "Staff payroll — June (advance)", vendor: "Payroll", amount: 8900.0, paymentMethod: "transfer", hasReceipt: true },
  { id: "ex-004", date: "2025-06-08", category: "Transport", description: "Forklift fuel + delivery van", vendor: "Q8", amount: 148.9, paymentMethod: "card", hasReceipt: true },
  { id: "ex-005", date: "2025-06-10", category: "Marketing", description: "Local newspaper ad — weekend promo", vendor: "Giornale di Brescia", amount: 320.0, paymentMethod: "transfer", hasReceipt: true },
  { id: "ex-006", date: "2025-06-12", category: "Maintenance", description: "Shelf bracket replacement, aisle F", vendor: "Metalfer S.r.l.", amount: 96.5, paymentMethod: "cash", hasReceipt: false },
  { id: "ex-007", date: "2025-06-15", category: "Supplies", description: "Receipt paper, bags, label rolls", vendor: "UfficiPoint", amount: 58.2, paymentMethod: "card", hasReceipt: true },
  { id: "ex-008", date: "2025-06-16", category: "Insurance", description: "Liability insurance — quarterly", vendor: "Generali", amount: 740.0, paymentMethod: "transfer", hasReceipt: true },
  { id: "ex-009", date: "2025-06-18", category: "Maintenance", description: "POS printer repair", vendor: "TechAssist", amount: 85.0, paymentMethod: "card", hasReceipt: true },
  { id: "ex-010", date: "2025-06-20", category: "Transport", description: "Yard brick delivery — fuel surcharge", vendor: "Trasporti Lombardi", amount: 210.0, paymentMethod: "transfer", hasReceipt: true },
  { id: "ex-011", date: "2025-06-21", category: "Other", description: "Coffee & water for staff", vendor: "Supermercato", amount: 42.6, paymentMethod: "cash", hasReceipt: false },
  { id: "ex-012", date: "2025-05-28", category: "Utilities", description: "Internet + phone (May)", vendor: "Fastweb", amount: 64.9, paymentMethod: "card", hasReceipt: true },
];

export const users: User[] = [
  { id: "u-001", name: "Marco Verdi", email: "marco.verdi@trueerp.app", role: "admin", status: "active", lastLogin: "2025-06-21 08:45" },
  { id: "u-002", name: "Sara De Santis", email: "sara.desantis@trueerp.app", role: "cashier", status: "active", lastLogin: "2025-06-21 09:02" },
  { id: "u-003", name: "Luca Fontana", email: "luca.fontana@trueerp.app", role: "cashier", status: "active", lastLogin: "2025-06-21 11:30" },
  { id: "u-004", name: "Giulia Marini", email: "giulia.marini@trueerp.app", role: "manager", status: "active", lastLogin: "2025-06-20 17:12" },
  { id: "u-005", name: "Davide Moretti", email: "davide.moretti@trueerp.app", role: "stock-keeper", status: "active", lastLogin: "2025-06-21 07:58" },
  { id: "u-006", name: "Elena Russo", email: "elena.russo@trueerp.app", role: "cashier", status: "invited", lastLogin: "—" },
];

export const dashboard: DashboardData = {
  salesTrend: [
    { label: "Jan", revenue: 38200, orders: 612 },
    { label: "Feb", revenue: 35400, orders: 574 },
    { label: "Mar", revenue: 41800, orders: 655 },
    { label: "Apr", revenue: 44100, orders: 690 },
    { label: "May", revenue: 47600, orders: 731 },
    { label: "Jun", revenue: 42350, orders: 668 },
  ],
  categorySales: [
    { category: "Construction", revenue: 11240 },
    { category: "Power Tools", revenue: 8930 },
    { category: "Fasteners", revenue: 5210 },
    { category: "Electrical", revenue: 4870 },
    { category: "Paint", revenue: 4120 },
    { category: "Plumbing", revenue: 3540 },
    { category: "Hand Tools", revenue: 2480 },
    { category: "Garden", revenue: 1960 },
  ],
  topProducts: [
    { productId: "p-020", name: "Palmer CEM II Cement 25kg", qty: 412, revenue: 3666.8 },
    { productId: "p-001", name: "Bosch GSB 18V-55 Drill", qty: 31, revenue: 4309.0 },
    { productId: "p-022", name: "Clay Brick (piece)", qty: 3850, revenue: 2502.5 },
    { productId: "p-033", name: "Philips LED Bulb E27", qty: 604, revenue: 2355.6 },
    { productId: "p-050", name: "Sikkens Wall Paint 9L", qty: 41, revenue: 2455.9 },
  ],
  paymentMix: [
    { method: "card", amount: 21480 },
    { method: "cash", amount: 9860 },
    { method: "account", amount: 8720 },
    { method: "transfer", amount: 2290 },
  ],
  recentActivity: [
    { id: "a1", text: "Sale S-2025-1003 completed — €92.48 (card)", time: "11:40", kind: "sale" },
    { id: "a2", text: "Low stock alert: DeWalt DCD796N drill (4 left)", time: "11:12", kind: "stock" },
    { id: "a3", text: "Goods receipt GR-2025-403 posted — 60 items", time: "10:55", kind: "purchase" },
    { id: "a4", text: "Quote Q-2025-201 sent to Costruzioni Rossi S.r.l.", time: "10:31", kind: "customer" },
    { id: "a5", text: "Sale S-2025-1002 completed — €602.70 (account)", time: "10:05", kind: "sale" },
    { id: "a6", text: "Stock adjustment ADJ-0091: −3 boxes nails", time: "09:47", kind: "stock" },
    { id: "a7", text: "New customer registered: Elettricità S.r.l.", time: "09:20", kind: "customer" },
    { id: "a8", text: "Sale S-2025-1001 completed — €42.58 (cash)", time: "09:12", kind: "sale" },
  ],
};