PRAGMA foreign_keys = ON;

CREATE TABLE customers (
  id INTEGER PRIMARY KEY,
  full_name TEXT NOT NULL,
  city TEXT NOT NULL,
  tier TEXT NOT NULL,
  joined_date TEXT NOT NULL,
  phone TEXT
);

CREATE TABLE products (
  id INTEGER PRIMARY KEY,
  sku TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  price_cents INTEGER NOT NULL,
  stock_qty INTEGER NOT NULL
);

CREATE TABLE orders (
  id INTEGER PRIMARY KEY,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  product_id INTEGER NOT NULL REFERENCES products(id),
  quantity INTEGER NOT NULL,
  status TEXT NOT NULL,
  notes TEXT,
  ordered_at TEXT NOT NULL
);

CREATE INDEX idx_orders_status ON orders(status);
CREATE INDEX idx_orders_customer ON orders(customer_id);

INSERT INTO customers (id, full_name, city, tier, joined_date, phone) VALUES
  (1,  'Maya Haddad',    'Portland', 'plus',     '2024-01-15', '503-555-0111'),
  (2,  'Lukas Weber',    'Denver',   'standard', '2024-02-22', NULL),
  (3,  'Sora Takahashi', 'Seattle',  'plus',     '2024-04-10', '206-555-0149'),
  (4,  'Nolan Briggs',   'Austin',   'standard', '2024-05-19', NULL),
  (5,  'Anya Volkov',    'Boston',   'plus',     '2024-07-02', '617-555-0174'),
  (6,  'Victor Mendez',  'Chicago',  'standard', '2024-08-11', '312-555-0122'),
  (7,  'Talia Green',    'Portland', 'standard', '2024-09-25', NULL),
  (8,  'Owen Gallagher', 'Boston',   'plus',     '2024-11-04', '617-555-0195'),
  (9,  'Zara Abbas',     'Denver',   'standard', '2024-12-01', '303-555-0166'),
  (10, 'Colin Murphy',   'Chicago',  'standard', '2025-01-12', NULL),
  (11, 'Eleanor Price',  'Austin',   'plus',     '2025-02-05', '512-555-0181'),
  (12, 'Jude Harrison',  'Seattle',  'standard', '2025-03-08', '206-555-0130');

INSERT INTO products (id, sku, name, category, price_cents, stock_qty) VALUES
  (1,  'DK-101', 'Docking Station',     'Hardware',    14200, 11),
  (2,  'KY-202', 'Compact Keypad',      'Hardware',     3500, 30),
  (3,  'AD-303', 'DisplayPort Adapter', 'Accessories',  2400, 15),
  (4,  'CS-404', 'Travel Case',         'Accessories',  3500, 40),
  (5,  'MN-505', 'Portable Monitor',    'Hardware',    22000,  6),
  (6,  'ST-606', 'Monitor Riser',       'Accessories',  4800, 10),
  (7,  'LIC-01', 'Schema Diff Pro',     'Software',     6900, 80),
  (8,  'LIC-02', 'Query Profiler',      'Software',     4900, 80),
  (9,  'SS-909', 'NVMe Enclosure',      'Hardware',    16400,  4),
  (10, 'CL-010', 'Keycap Puller Kit',   'Accessories',  1900, 28),
  (11, 'AU-011', 'Desktop Speaker',     'Hardware',     8200,  9),
  (12, 'CH-012', 'GaN Charger 65W',     'Accessories',  4200, 12);

INSERT INTO orders (id, customer_id, product_id, quantity, status, notes, ordered_at) VALUES
  (1,  1,  5,  1, 'paid',      NULL,             '2025-01-09'),
  (2,  1,  3,  3, 'shipped',   'Front desk',     '2025-01-14'),
  (3,  2,  2,  2, 'paid',      NULL,             '2025-01-19'),
  (4,  3,  1,  1, 'shipped',   'Signed receipt', '2025-01-23'),
  (5,  3,  4,  2, 'paid',      NULL,             '2025-01-27'),
  (6,  3,  6,  1, 'cancelled', 'Ordered wrong',  '2025-01-29'),
  (7,  4,  7,  1, 'paid',      NULL,             '2025-02-02'),
  (8,  5,  9,  2, 'shipped',   NULL,             '2025-02-05'),
  (9,  5,  8,  1, 'paid',      'License email',  '2025-02-08'),
  (10, 6,  3,  3, 'pending',   NULL,             '2025-02-11'),
  (11, 7,  10, 1, 'cancelled', 'Changed mind',   '2025-02-13'),
  (12, 8,  2,  1, 'pending',   'Hold for batch', '2025-02-15'),
  (13, 1,  7,  1, 'paid',      NULL,             '2025-02-17'),
  (14, 2,  4,  1, 'shipped',   NULL,             '2025-02-19'),
  (15, 5,  10, 2, 'paid',      NULL,             '2025-02-21'),
  (16, 9,  8,  1, 'shipped',   NULL,             '2025-02-23'),
  (17, 4,  6,  1, 'paid',      NULL,             '2025-02-25'),
  (18, 8,  1,  1, 'shipped',   NULL,             '2025-02-27');
