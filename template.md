---
name: Hardware Store
repo: trustable-ai/truerp-templates
file: HardwareStore.md
edited: false
---

# 1. Build the Main Hardware Store ERP Interface

Build the initial user interface for a complete hardware store management ERP.

Business type: A retail hardware store selling tools, construction materials, electrical supplies, plumbing products, paint, fasteners, gardening equipment, and general hardware supplies.

Technology stack:

- React for the frontend.
- Nuvolaris OpenServerless for backend infrastructure.
- Python Actions for all backend business logic.
- PostgreSQL as the primary relational database.
- Redis only when genuinely needed.
- Milvus only when semantic or vector search is genuinely required.

At this stage, focus exclusively on the frontend using mock data.

Create a professional, modern, responsive interface with the following sections:

- Dashboard
- Point of Sale (POS)
- Products
- Product Categories
- Brands
- Customers
- Suppliers
- Sales
- Sales Returns
- Quotes
- Purchase Orders
- Goods Receiving
- Inventory
- Stock Movements
- Barcode Management
- Expenses
- Reports
- Users and Settings

Implement a sidebar, top navigation, search bar, tables, filters, product cards, detail pages, modals, status badges, and dashboard charts.

The interface must be designed for fast daily operations, especially counter sales and product lookup.

Use realistic sample products and business data.

Do not implement the backend or database yet.

---

# 2. Analyze the Provided 16-Tool Image and Build the Visual Product Catalog

Use the image provided by the user, which contains 16 small images of different tools.

Inspect the entire image and identify each individual tool.

Treat the provided image as the visual reference for the initial product catalog.

Your tasks:

1. Identify all 16 tools.
2. Describe each tool and its likely purpose.
3. Assign a suitable product name to each image.
4. Organize the tools into appropriate product categories.
5. Identify any ambiguous objects instead of inventing their names.
6. Determine whether individual image crops can be extracted from the original image.
7. If possible, extract each tool into a separate image file.
8. Preserve the original image as a reference asset.
9. Create a mapping between each extracted image and its corresponding product.

Use the 16 tools as the first products displayed in the catalog.

Do not invent brands, models, technical specifications, or prices that cannot be identified from the image.

For missing product information, use clearly marked sample data.

Create a structured product catalog containing:

- Product name.
- Product image.
- Category.
- Description.
- SKU.
- Brand, if known.
- Unit of measurement.
- Selling price.
- Purchase cost.
- Stock quantity.

If image extraction is not possible, keep the original image and document the limitation. Do not replace the supplied tools with unrelated stock images.

---

# 3. Analyze the ERP Architecture and Design the Database

Analyze the frontend and define the complete backend architecture.

Use exclusively:

- React.
- Nuvolaris OpenServerless.
- Python Actions.
- PostgreSQL.

Redis and Milvus must remain optional.

Design the database around the following entities:

- products
- product_images
- product_categories
- brands
- product_variants
- units_of_measure
- barcodes
- customers
- suppliers
- addresses
- contacts
- sales
- sale_items
- sale_payments
- sale_returns
- return_items
- quotes
- quote_items
- purchase_orders
- purchase_order_items
- goods_receipts
- goods_receipt_items
- warehouses
- inventory
- inventory_movements
- stock_adjustments
- expenses
- users
- roles
- permissions
- audit_logs

Define:

- Primary keys and foreign keys.
- Relationships.
- Appropriate data types.
- Indexes.
- Unique constraints.
- Product variants.
- Stock tracking.
- Price management.
- Sequential document numbering.
- Date handling.
- Soft deletion where appropriate.
- Transactional operations.

Produce a complete ER diagram and explain the relationships.

Ensure that the architecture supports a small retail business without introducing unnecessary enterprise-level complexity.

---

# 4. Implement the PostgreSQL Database

Create the PostgreSQL database schema based on the approved architecture.

Implement SQL migrations for all required tables.

Pay particular attention to:

- Primary keys.
- Foreign keys.
- Unique SKU codes.
- Unique barcode values where applicable.
- Numeric monetary values.
- Quantity precision.
- VAT rates.
- Timestamps.
- Inventory constraints.
- Referential integrity.
- Indexes for frequent searches.

Prepare initial sample data.

Include the 16 identified tools as initial catalog records, using the product-image mapping created in Step 2.

Ensure the database supports multiple product categories, brands, variants, and units of measurement.

Do not expose database credentials or connection details to React.

Verify that all migrations execute successfully.

---

# 5. Configure the Nuvolaris OpenServerless Python Actions Backend

Set up the backend infrastructure using Nuvolaris OpenServerless and Python Actions.

Every Python Action must follow this entry-point convention:

"def main(args):"

Organize Actions by functional domain.

Define:

- Project directory structure.
- Action naming conventions.
- Parameter validation.
- PostgreSQL connection management.
- Transaction handling.
- Error handling.
- JSON response formats.
- HTTP status codes.
- Logging.
- Environment variables.
- Secret management.

React must communicate with the backend through HTTP/JSON using OpenServerless endpoints.

Use a consistent response structure:

"{"success": true, "data": {}, "error": null}"

Use parameterized SQL queries.

Ensure the PostgreSQL connection strategy is compatible with serverless execution.

Do not introduce Node.js/Express, FastAPI, Flask, or another traditional backend.

---

# 6. Backend: Product Catalog and Categories

Implement the product catalog backend.

Create Python Actions for:

- Creating products.
- Updating products.
- Archiving products.
- Retrieving product details.
- Listing products.
- Searching products.
- Filtering by category.
- Filtering by brand.
- Filtering by stock availability.
- Pagination.
- Managing product images.
- Managing product variants.
- Managing units of measurement.
- Managing SKU codes.
- Managing barcodes.

Support hardware store categories such as:

- Hand Tools.
- Power Tools.
- Screws and Fasteners.
- Electrical Supplies.
- Plumbing Supplies.
- Paint and Accessories.
- Construction Materials.
- Adhesives and Sealants.
- Gardening Tools.
- Safety Equipment.
- Measuring Tools.
- Household Hardware.

Make categories configurable rather than hardcoded.

Ensure that every product has a stable internal identifier.

---

# 7. Frontend: Connect the Product Catalog

Connect the React product catalog to the Python Actions implemented in the previous step.

Remove mock product data from the connected screens.

Implement:

- Product listing.
- Product search.
- Category filters.
- Brand filters.
- Stock filters.
- Product creation.
- Product editing.
- Product archival.
- Product detail pages.
- Image display.
- SKU display.
- Barcode display.
- Pagination.

Display the 16 tools from the provided image as the initial visual product collection.

Use the extracted individual images when available.

Ensure that product images are correctly associated with their database records.

Implement reusable React components for product cards and product selectors.

Verify that all changes persist in PostgreSQL.

---

# 8. Backend: Pricing, Brands, Variants, and Barcodes

Implement advanced product management.

Support:

- Multiple brands.
- Product variants.
- Different sizes.
- Different colors.
- Different packaging.
- Different units of measurement.
- Purchase costs.
- Selling prices.
- VAT rates.
- Minimum selling prices.
- Discount rules.
- Barcode assignments.
- Alternative product codes.

Allow products to be sold individually or in predefined packages where appropriate.

Support units such as:

- Piece.
- Box.
- Pack.
- Meter.
- Square meter.
- Kilogram.
- Liter.
- Roll.

Make units configurable.

Implement barcode lookup through Python Actions.

Ensure that prices and quantities are validated server-side.

---

# 9. Frontend: Product Variants and Barcode Management

Connect the React catalog to the advanced product management APIs.

Implement:

- Brand management.
- Product variant selection.
- Packaging options.
- Unit selection.
- Price configuration.
- VAT configuration.
- Barcode assignment.
- Barcode search.
- Alternative product codes.

Allow users to scan or enter a barcode to open the corresponding product.

Prepare the interface for barcode scanners that behave like keyboard input devices.

Make product selection fast and intuitive.

---

# 10. Backend: Customers and Suppliers

Implement customer and supplier management.

For customers, support:

- Customer creation.
- Customer updates.
- Customer search.
- Customer details.
- Contact information.
- Billing information.
- Purchase history.
- Total spending.
- Notes.

For suppliers, support:

- Supplier creation.
- Supplier updates.
- Supplier search.
- Supplier details.
- Contact information.
- Product associations.
- Purchase history.
- Supplier notes.

Implement CRUD operations, filtering, and pagination using Python Actions.

Validate all inputs server-side.

---

# 11. Frontend: Customers and Suppliers

Connect the React customer and supplier screens to their APIs.

Implement:

- Customer list.
- Supplier list.
- Search.
- Filters.
- Pagination.
- Creation forms.
- Editing forms.
- Detail pages.
- Purchase history.
- Supplier product associations.

Allow users to quickly select an existing customer during a sale.

Ensure that all information is retrieved from PostgreSQL through the backend.

Implement loading states, validation messages, and error handling.

---

# 12. Backend: Point of Sale and Sales Management

Implement a complete Point of Sale (POS) backend.

The POS must support fast counter sales.

Implement:

- New sale creation.
- Product lookup.
- Barcode lookup.
- Quantity selection.
- Unit selection.
- Price calculation.
- Discounts.
- VAT calculation.
- Sale totals.
- Customer association.
- Anonymous customer sales where legally and operationally appropriate.
- Payment registration.
- Receipt generation.
- Sale cancellation.
- Sale history.

Support multiple payment methods:

- Cash.
- Card.
- Bank transfer.
- Other configurable methods.

Support split payments where appropriate.

The backend must validate all prices, discounts, VAT calculations, and quantities.

Use PostgreSQL transactions to ensure that sales, payments, and inventory movements remain consistent.

Prevent duplicate sale submissions.

---

# 13. Frontend: Point of Sale Interface

Build and connect the React POS interface.

Prioritize speed, clarity, and usability.

Implement:

- Large product search field.
- Barcode input.
- Product category navigation.
- Quick product selection.
- Product cards.
- Shopping cart.
- Quantity editing.
- Item removal.
- Discount controls.
- Customer selection.
- Payment method selection.
- Split payments.
- Total calculation.
- Sale confirmation.
- Receipt preview.

Display the 16 tool images in the relevant product selection area where appropriate.

Support keyboard navigation and fast product selection.

Make the POS responsive while prioritizing desktop and tablet use at the sales counter.

Ensure that the final sale is confirmed and calculated by the backend.

---

# 14. Backend: Inventory and Stock Movements

Implement inventory management.

Support:

- Current stock levels.
- Multiple warehouses.
- Stock entries.
- Stock exits.
- Stock adjustments.
- Inventory transfers.
- Minimum stock levels.
- Low-stock alerts.
- Stock history.
- Product availability.

Automatically register stock movements when a sale is completed.

Prevent stock inconsistencies when multiple sales occur simultaneously.

Use PostgreSQL transactions and appropriate locking strategies.

Support inventory corrections with a recorded reason and responsible user.

Every movement must include:

- Product.
- Quantity.
- Movement type.
- Date.
- Reference.
- User.
- Notes.

Never silently modify historical stock movements.

---

# 15. Frontend: Inventory Management

Connect the inventory screens to the backend.

Implement:

- Inventory dashboard.
- Product stock table.
- Stock availability.
- Minimum stock indicators.
- Low-stock alerts.
- Stock entry forms.
- Stock exit forms.
- Stock adjustments.
- Warehouse transfers.
- Movement history.
- Inventory filters.

Allow users to open a product and view its complete stock history.

Ensure that stock levels are always retrieved from the backend.

Verify that sales automatically update inventory.

---

# 16. Backend: Purchase Orders and Goods Receiving

Implement supplier purchasing and goods receiving.

Support:

- Purchase order creation.
- Supplier selection.
- Product selection.
- Quantities.
- Purchase prices.
- VAT.
- Discounts.
- Order totals.
- Expected delivery dates.
- Order statuses.
- Partial deliveries.
- Complete deliveries.
- Purchase history.

Manage purchase order statuses:

- Draft.
- Sent.
- Partially received.
- Received.
- Cancelled.

When goods are received, automatically update inventory.

Prevent duplicate goods receiving.

Maintain the relationship between purchase orders, received goods, suppliers, and stock movements.

Use transactions to ensure data consistency.

---

# 17. Frontend: Purchases and Supplier Deliveries

Connect the purchasing interface to the backend.

Implement:

- Purchase order list.
- Purchase order creation.
- Supplier selection.
- Product selection.
- Purchase price editing.
- Delivery status.
- Expected delivery date.
- Partial goods receiving.
- Complete goods receiving.
- Purchase history.

Display products that need replenishment.

Allow users to quickly identify low-stock products and create purchase orders for them.

Verify that receiving goods correctly updates inventory.

---

# 18. Backend: Returns, Quotes, Expenses, and Reports

Implement the remaining business management modules.

Sales returns:

- Return registration.
- Original sale reference.
- Returned products.
- Returned quantities.
- Return reasons.
- Refund management.
- Stock restoration where applicable.

Quotes:

- Quote creation.
- Customer association.
- Product selection.
- Quantities.
- Discounts.
- VAT.
- Total.
- Expiration date.
- Quote status.
- PDF generation.

Expenses:

- Expense registration.
- Expense categories.
- Amounts.
- Dates.
- Notes.
- Supplier references where applicable.

Reports:

- Daily sales.
- Monthly sales.
- Revenue.
- Sales by category.
- Best-selling products.
- Low-stock products.
- Purchase totals.
- Expenses.
- Payment methods.
- Indicative profit margins.

Ensure reports are based on actual PostgreSQL data.

---

# 19. Authentication, Security, and System Reliability

Implement authentication and authorization.

Support:

- Login.
- Logout.
- Secure password hashing.
- User management.
- Roles.
- Permissions.
- Protected endpoints.
- Session or token management.

Define roles such as:

- Owner.
- Administrator.
- Sales Assistant.
- Warehouse Employee.

Enforce permissions on the backend, not only in the React interface.

Review the entire application for:

- SQL injection.
- Invalid input.
- Unauthorized access.
- Exposed secrets.
- Incorrect CORS configuration.
- Duplicate requests.
- Concurrent inventory updates.
- Inconsistent transactions.
- Improper error handling.

Implement audit logs for important operations.

Document PostgreSQL backup and recovery procedures.

Use Redis only if there is a concrete technical need.

Do not introduce unnecessary infrastructure.

---

# 20. End-to-End Testing, Optimization, and Final Documentation

Perform a complete end-to-end verification of the ERP.

Test the following business workflows:

1. Open the product catalog.
2. Verify all 16 tools and their image associations.
3. Search for a product by name.
4. Search for a product by barcode.
5. Create a new product.
6. Update product prices.
7. Create a customer.
8. Create a supplier.
9. Complete a counter sale.
10. Register a cash payment.
11. Register a card payment.
12. Generate a receipt.
13. Verify inventory deductions.
14. Create a purchase order.
15. Receive goods.
16. Verify inventory increases.
17. Process a product return.
18. Register business expenses.
19. Generate sales and inventory reports.
20. Verify user permissions.

Test all Python Actions, HTTP endpoints, React screens, database relationships, and transaction handling.

Verify that the ERP works correctly with real PostgreSQL data and does not rely on mock data in production workflows.

Fix all identified problems without breaking working features.

Finally, produce technical documentation describing:

- Project architecture.
- React frontend structure.
- Python Actions structure.
- PostgreSQL schema.
- API endpoints.
- Product image asset mapping.
- Environment variables.
- Local development setup.
- Nuvolaris OpenServerless deployment.
- Authentication.
- Backup and recovery.
- Maintenance procedures.

The final result must be a complete, reliable, modular, and production-oriented hardware store ERP.
