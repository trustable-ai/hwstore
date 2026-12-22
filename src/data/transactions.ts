import type {
  GoodsReceipt,
  LineItem,
  PurchaseOrder,
  Quote,
  Sale,
  SalesReturn,
} from "./types";

const item = (
  productId: string,
  name: string,
  sku: string,
  qty: number,
  unitPrice: number,
  discount = 0,
): LineItem => ({ productId, name, sku, qty, unitPrice, discount });

export const sales: Sale[] = [
  {
    id: "sale-1001", number: "S-2025-1001", date: "2025-06-21 09:12", customerId: null, cashier: "Sara De Santis",
    items: [item("p-010", "Stanley FatMax Claw Hammer 20oz", "HT-STN-HAM", 1, 21.9), item("p-012", "Stanley Retractable Utility Knife", "HT-STN-SCH", 2, 6.5)],
    subtotal: 34.9, discountTotal: 0, tax: 7.68, total: 42.58, paymentMethod: "cash", status: "completed",
  },
  {
    id: "sale-1002", number: "S-2025-1002", date: "2025-06-21 10:05", customerId: "c-002", cashier: "Sara De Santis",
    items: [item("p-020", "Palmer CEM II 42.5 Cement 25kg", "CM-CEM-25", 20, 8.9, 5), item("p-022", "Clay Brick 24x11.5x7.5cm", "CM-BRK-PAL", 500, 0.65)],
    subtotal: 503.0, discountTotal: 8.9, tax: 108.6, total: 602.7, paymentMethod: "account", status: "completed",
  },
  {
    id: "sale-1003", number: "S-2025-1003", date: "2025-06-21 11:40", customerId: "c-003", cashier: "Luca Fontana",
    items: [item("p-050", "Sikkens S40 Interior Wall Paint White 9L", "PT-SIK-WHT", 1, 59.9), item("p-054", "Roller Kit 250mm + Tray + Pole", "PT-ROL-SET", 1, 15.9)],
    subtotal: 75.8, discountTotal: 0, tax: 16.68, total: 92.48, paymentMethod: "card", status: "completed",
  },
  {
    id: "sale-1004", number: "S-2025-1004", date: "2025-06-20 16:22", customerId: "c-004", cashier: "Luca Fontana",
    items: [item("p-060", "Wood Screws 3.5x40mm Box 500pc", "FS-SCR-35", 4, 8.5), item("p-062", "Rawlplug Anchor 10x60mm (pack 50)", "FS-ANR-10", 3, 9.9)],
    subtotal: 63.7, discountTotal: 0, tax: 14.01, total: 77.71, paymentMethod: "account", status: "completed",
  },
  {
    id: "sale-1005", number: "S-2025-1005", date: "2025-06-20 12:15", customerId: null, cashier: "Sara De Santis",
    items: [item("p-033", "Philips LED Bulb E27 9W Warm White", "EL-LED-B12", 6, 3.9)],
    subtotal: 23.4, discountTotal: 0, tax: 5.15, total: 28.55, paymentMethod: "card", status: "completed",
  },
  {
    id: "sale-1006", number: "S-2025-1006", date: "2025-06-20 09:48", customerId: "c-005", cashier: "Giulia Marini",
    items: [item("p-040", "PPR Pipe 32mm PN20 (1m)", "PL-PPE-32", 12, 4.9), item("p-041", "PPR Elbow 90° 32mm", "PL-ELB-32", 18, 2.2), item("p-043", "Brass Ball Valve 1/2\" Full Bore", "PL-VLV-GB", 2, 11.9)],
    subtotal: 125.0, discountTotal: 0, tax: 27.5, total: 152.5, paymentMethod: "account", status: "completed",
  },
  {
    id: "sale-1007", number: "S-2025-1007", date: "2025-06-19 17:55", customerId: "c-007", cashier: "Luca Fontana",
    items: [item("p-001", "Bosch GSB 18V-55 Cordless Drill Driver", "PT-BOS-DR18", 1, 139.0, 10), item("p-060", "Wood Screws 3.5x40mm Box 500pc", "FS-SCR-35", 2, 8.5)],
    subtotal: 156.0, discountTotal: 13.9, tax: 31.16, total: 173.26, paymentMethod: "card", status: "completed",
  },
  {
    id: "sale-1008", number: "S-2025-1008", date: "2025-06-19 11:30", customerId: null, cashier: "Sara De Santis",
    items: [item("p-011", "Stanley 25m Tape Measure", "HT-STN-TAP", 1, 14.9), item("p-090", "Cut-Resistant Gloves Level 5 (pair)", "SF-GLV-CUT", 1, 8.9)],
    subtotal: 23.8, discountTotal: 0, tax: 5.24, total: 29.04, paymentMethod: "cash", status: "completed",
  },
  {
    id: "sale-1009", number: "S-2025-1009", date: "2025-06-18 15:10", customerId: "c-009", cashier: "Giulia Marini",
    items: [item("p-071", "Gardena Comfort Hose 20mm x 25m", "GD-HOS-20", 2, 52.9), item("p-072", "Pruning Shears Bypass 21cm", "GD-PRU-10", 3, 16.9)],
    subtotal: 156.5, discountTotal: 0, tax: 34.43, total: 190.93, paymentMethod: "transfer", status: "completed",
  },
  {
    id: "sale-1010", number: "S-2025-1010", date: "2025-06-18 10:20", customerId: "c-011", cashier: "Luca Fontana",
    items: [item("p-030", "H07V-K 2.5mm² Copper Cable (100m)", "EL-CAB-25", 2, 64.9), item("p-032", "Miniature Circuit Breaker 16A C-Curve", "EL-BRK-16", 6, 9.5)],
    subtotal: 186.8, discountTotal: 0, tax: 41.1, total: 227.9, paymentMethod: "account", status: "completed",
  },
  {
    id: "sale-1011", number: "S-2025-1011", date: "2025-06-17 14:02", customerId: null, cashier: "Giulia Marini",
    items: [item("p-080", "Bosch Silicone Sealant Transparent 310ml", "AD-SIL-TR", 3, 6.5), item("p-044", "PTFE Thread Seal Tape 12mm x 12m", "PL-SEAL-PT", 5, 1.2)],
    subtotal: 25.5, discountTotal: 0, tax: 5.61, total: 31.11, paymentMethod: "cash", status: "completed",
  },
  {
    id: "sale-1012", number: "S-2025-1012", date: "2025-06-17 09:35", customerId: "c-002", cashier: "Sara De Santis",
    items: [item("p-024", "Ready-Mix Concrete B22.5 20kg", "CM-CON-20", 15, 5.9), item("p-063", "Hex Bolt M8x50mm Gr 8.8 (pack 25)", "FS-BLT-M8", 2, 12.9)],
    subtotal: 114.3, discountTotal: 0, tax: 25.15, total: 139.45, paymentMethod: "account", status: "completed",
  },
  {
    id: "sale-1013", number: "S-2025-1013", date: "2025-06-21 12:30", customerId: null, cashier: "Luca Fontana",
    items: [item("p-002", "Makita GR-180L Angle Grinder 180mm", "PT-MAK-GR18", 1, 109.9)],
    subtotal: 109.9, discountTotal: 0, tax: 24.18, total: 134.08, paymentMethod: "card", status: "held",
  },
  {
    id: "sale-1014", number: "S-2025-1014", date: "2025-06-16 16:45", customerId: "c-006", cashier: "Giulia Marini",
    items: [item("p-015", "Wiha Precision Screwdriver Set 32pc", "HT-SDR-SET", 1, 24.9)],
    subtotal: 24.9, discountTotal: 0, tax: 5.48, total: 30.38, paymentMethod: "card", status: "refunded",
  },
];

export const salesReturns: SalesReturn[] = [
  {
    id: "ret-501", number: "R-2025-501", saleNumber: "S-2025-1014", date: "2025-06-17", customerId: "c-006",
    items: [item("p-015", "Wiha Precision Screwdriver Set 32pc", "HT-SDR-SET", 1, 24.9)],
    total: 30.38, reason: "Wrong size — customer needed insulated 1000V set", status: "completed", refundMethod: "card",
  },
  {
    id: "ret-502", number: "R-2025-502", saleNumber: "S-2025-1003", date: "2025-06-20", customerId: "c-003",
    items: [item("p-054", "Roller Kit 250mm + Tray + Pole", "PT-ROL-SET", 1, 15.9)],
    total: 19.4, reason: "Unopened, changed mind", status: "pending", refundMethod: "card",
  },
  {
    id: "ret-503", number: "R-2025-503", saleNumber: "S-2025-1007", date: "2025-06-21", customerId: "c-007",
    items: [item("p-060", "Wood Screws 3.5x40mm Box 500pc", "FS-SCR-35", 1, 8.5)],
    total: 10.37, reason: "Partial return — box damaged in transit", status: "approved", refundMethod: "account",
  },
  {
    id: "ret-504", number: "R-2025-504", saleNumber: "S-2025-1002", date: "2025-06-21", customerId: "c-002",
    items: [item("p-022", "Clay Brick 24x11.5x7.5cm", "CM-BRK-PAL", 40, 0.65)],
    total: 39.52, reason: "Broken bricks found on delivery", status: "pending", refundMethod: "account",
  },
  {
    id: "ret-505", number: "R-2025-505", saleNumber: "S-2025-0998", date: "2025-06-15", customerId: "c-010",
    items: [item("p-033", "Philips LED Bulb E27 9W Warm White", "EL-LED-B12", 2, 3.9)],
    total: 9.51, reason: "Defective batch — flickering", status: "rejected", refundMethod: "cash",
  },
];

export const quotes: Quote[] = [
  {
    id: "q-201", number: "Q-2025-201", date: "2025-06-21", customerId: "c-002", validUntil: "2025-07-05",
    items: [item("p-020", "Palmer CEM II 42.5 Cement 25kg", "CM-CEM-25", 120, 8.9, 8), item("p-021", "Palmer Mortar M5 Ready-Mix 25kg", "CM-MOR-25", 80, 7.5, 8), item("p-022", "Clay Brick 24x11.5x7.5cm", "CM-BRK-PAL", 2000, 0.65, 10)],
    subtotal: 2528.0, tax: 556.16, total: 3084.16, status: "sent",
  },
  {
    id: "q-202", number: "Q-2025-202", date: "2025-06-20", customerId: "c-009", validUntil: "2025-07-04",
    items: [item("p-071", "Gardena Comfort Hose 20mm x 25m", "GD-HOS-20", 4, 52.9, 5), item("p-073", "Universal Potting Soil 50L", "GD-SOIL-50", 10, 7.9)],
    subtotal: 289.4, tax: 63.67, total: 353.07, status: "accepted",
  },
  {
    id: "q-203", number: "Q-2025-203", date: "2025-06-19", customerId: "c-004", validUntil: "2025-07-03",
    items: [item("p-023", "Gypsum Drywall Panel 120x250x12.5", "CM-DRY-PLT", 40, 11.9), item("p-061", "Drywall Screws 3.5x35mm Box 1000pc", "FS-SCR-DBL", 6, 6.9)],
    subtotal: 517.4, tax: 113.83, total: 631.23, status: "sent",
  },
  {
    id: "q-204", number: "Q-2025-204", date: "2025-06-18", customerId: "c-011", validUntil: "2025-07-02",
    items: [item("p-030", "H07V-K 2.5mm² Copper Cable (100m)", "EL-CAB-25", 6, 64.9, 5), item("p-031", "Legrand Double Socket 16A with Switch", "EL-SOC-DBL", 30, 8.9)],
    subtotal: 655.8, tax: 144.28, total: 800.08, status: "draft",
  },
  {
    id: "q-205", number: "Q-2025-205", date: "2025-06-12", customerId: "c-005", validUntil: "2025-06-26",
    items: [item("p-042", "Grohe Eurosmart Basin Mixer Tap", "PL-TAP-KT", 5, 79.9, 10)],
    subtotal: 359.55, tax: 79.1, total: 438.65, status: "expired",
  },
  {
    id: "q-206", number: "Q-2025-206", date: "2025-06-10", customerId: "c-007", validUntil: "2025-06-24",
    items: [item("p-004", "Einhell Power X-Change Jigsaw", "PT-EIN-JS18", 2, 79.9), item("p-013", "Staedtler Wrench Set 8-19mm (8pc)", "HT-STA-WRN", 1, 32.9)],
    subtotal: 192.7, tax: 42.39, total: 235.09, status: "rejected",
  },
];

export const purchaseOrders: PurchaseOrder[] = [
  {
    id: "po-301", number: "PO-2025-301", supplierId: "s-001", date: "2025-06-18", expectedDate: "2025-06-24",
    items: [item("p-001", "Bosch GSB 18V-55 Cordless Drill Driver", "PT-BOS-DR18", 12, 89.9), item("p-005", "Bosch GDR 18V Impact Driver", "PT-BOS-GRD", 8, 98.0)],
    subtotal: 1862.8, tax: 409.82, total: 2272.62, status: "ordered", notes: "Urgent — impact driver out of stock",
  },
  {
    id: "po-302", number: "PO-2025-302", supplierId: "s-003", date: "2025-06-17", expectedDate: "2025-06-19",
    items: [item("p-020", "Palmer CEM II 42.5 Cement 25kg", "CM-CEM-25", 200, 5.9), item("p-024", "Ready-Mix Concrete B22.5 20kg", "CM-CON-20", 100, 3.9)],
    subtotal: 1570.0, tax: 345.4, total: 1915.4, status: "received",
  },
  {
    id: "po-303", number: "PO-2025-303", supplierId: "s-002", date: "2025-06-16", expectedDate: "2025-06-23",
    items: [item("p-064", "Steel Nails 3.0x60mm 1kg", "FS-NIL-60", 40, 2.1), item("p-012", "Stanley Retractable Utility Knife", "HT-STN-SCH", 60, 3.1)],
    subtotal: 270.0, tax: 59.4, total: 329.4, status: "partial", notes: "Knives shipped, nails backordered",
  },
  {
    id: "po-304", number: "PO-2025-304", supplierId: "s-004", date: "2025-06-20", expectedDate: "2025-06-27",
    items: [item("p-031", "Legrand Double Socket 16A with Switch", "EL-SOC-DBL", 50, 4.6), item("p-032", "Miniature Circuit Breaker 16A C-Curve", "EL-BRK-16", 30, 5.2)],
    subtotal: 386.0, tax: 84.92, total: 470.92, status: "ordered",
  },
  {
    id: "po-305", number: "PO-2025-305", supplierId: "s-006", date: "2025-06-21", expectedDate: "2025-06-25",
    items: [item("p-050", "Sikkens S40 Interior Wall Paint White 9L", "PT-SIK-WHT", 18, 38.0), item("p-051", "Sikkens Primer Undercoat 2.5L", "PT-SIK-PRM", 12, 16.5)],
    subtotal: 882.0, tax: 194.04, total: 1076.04, status: "draft", notes: "Awaiting manager approval",
  },
  {
    id: "po-306", number: "PO-2025-306", supplierId: "s-008", date: "2025-06-14", expectedDate: "2025-06-21",
    items: [item("p-002", "Makita GR-180L Angle Grinder 180mm", "PT-MAK-GR18", 10, 74.5)],
    subtotal: 745.0, tax: 163.9, total: 908.9, status: "received",
  },
  {
    id: "po-307", number: "PO-2025-307", supplierId: "s-007", date: "2025-06-19", expectedDate: "2025-06-26",
    items: [item("p-070", "Gardena Classic Shovel Stainless Steel", "GD-SHO-CL", 15, 14.8), item("p-072", "Pruning Shears Bypass 21cm", "GD-PRU-10", 20, 9.4)],
    subtotal: 410.0, tax: 90.2, total: 500.2, status: "ordered",
  },
  {
    id: "po-308", number: "PO-2025-308", supplierId: "s-005", date: "2025-06-10", expectedDate: "2025-06-17",
    items: [item("p-042", "Grohe Eurosmart Basin Mixer Tap", "PL-TAP-KT", 8, 48.0)],
    subtotal: 384.0, tax: 84.48, total: 468.48, status: "cancelled", notes: "Cancelled — pricing error on supplier side",
  },
];

export const goodsReceipts: GoodsReceipt[] = [
  { id: "gr-401", number: "GR-2025-401", poNumber: "PO-2025-302", supplierId: "s-003", date: "2025-06-19", receivedBy: "Davide Moretti", itemCount: 2, qtyTotal: 300, status: "completed", notes: "All quantities verified, 2 cement bags damaged — credit requested" },
  { id: "gr-402", number: "GR-2025-402", poNumber: "PO-2025-306", supplierId: "s-008", date: "2025-06-21", receivedBy: "Davide Moretti", itemCount: 1, qtyTotal: 10, status: "completed" },
  { id: "gr-403", number: "GR-2025-403", poNumber: "PO-2025-303", supplierId: "s-002", date: "2025-06-20", receivedBy: "Sara De Santis", itemCount: 1, qtyTotal: 60, status: "completed", notes: "Partial: utility knives only" },
  { id: "gr-404", number: "GR-2025-404", poNumber: "PO-2025-301", supplierId: "s-001", date: "2025-06-22", receivedBy: "Davide Moretti", itemCount: 2, qtyTotal: 20, status: "draft", notes: "Delivery booked, awaiting dock" },
];