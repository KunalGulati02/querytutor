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
  (1,  'Alice Reed',     'Austin',  'plus',     '2024-01-10', '512-555-0101'),
  (2,  'Ben Ortiz',      'Seattle', 'standard', '2024-02-18', NULL),
  (3,  'Carla Shaw',     'Austin',  'plus',     '2024-03-04', '512-555-0144'),
  (4,  'Devon Park',     'Chicago', 'standard', '2024-05-12', '312-555-0190'),
  (5,  'Elena Gomez',    'Seattle', 'plus',     '2024-06-21', '206-555-0118'),
  (6,  'Farid Khan',     'Chicago', 'standard', '2024-07-09', NULL),
  (7,  'Grace Wells',    'Boston',  'standard', '2024-09-15', '617-555-0162'),
  (8,  'Henry Walsh',    'Austin',  'standard', '2024-10-03', '512-555-0188'),
  (9,  'Irene Choi',     'Boston',  'plus',     '2024-11-19', NULL),
  (10, 'Jonas Baker',    'Seattle', 'standard', '2025-01-08', '206-555-0177'),
  (11, 'Kira Patel',     'Denver',  'standard', '2025-02-14', '303-555-0133'),
  (12, 'Liam Foster',    'Austin',  'plus',     '2025-03-01', '512-555-0155');

INSERT INTO products (id, sku, name, category, price_cents, stock_qty) VALUES
  (1,  'KB-100', 'Mechanical Keyboard', 'Hardware',    8900, 14),
  (2,  'MS-200', 'Wireless Mouse',      'Hardware',    4500, 28),
  (3,  'US-310', 'USB-C Hub',           'Accessories', 3200, 19),
  (4,  'CB-405', 'Braided Cable',       'Accessories', 1500, 50),
  (5,  'MN-500', 'Desk Monitor 24',     'Hardware',   18900,  7),
  (6,  'ST-610', 'Laptop Stand',        'Accessories', 4500, 22),
  (7,  'SW-700', 'SQL Client License',  'Software',    5900, 99),
  (8,  'SW-710', 'Backup Tool License', 'Software',    3900, 99),
  (9,  'HD-800', 'External SSD 1TB',    'Hardware',   11500,  0),
  (10, 'PD-900', 'Desk Mat',            'Accessories', 2500, 35),
  (11, 'CAM-11', 'HD Webcam',           'Hardware',    7200, 12),
  (12, 'MIC-12', 'USB Microphone',      'Hardware',    9500,  5);

INSERT INTO orders (id, customer_id, product_id, quantity, status, notes, ordered_at) VALUES
  (1,  1, 1, 1, 'paid',      'Leave at porch',  '2025-01-12'),
  (2,  1, 3, 2, 'shipped',   NULL,              '2025-01-15'),
  (3,  2, 2, 1, 'paid',      NULL,              '2025-01-18'),
  (4,  3, 5, 1, 'shipped',   'Fragile parcel',  '2025-01-20'),
  (5,  3, 4, 3, 'paid',      NULL,              '2025-01-22'),
  (6,  4, 7, 1, 'paid',      'Digital delivery','2025-02-01'),
  (7,  5, 1, 2, 'shipped',   NULL,              '2025-02-03'),
  (8,  5, 6, 1, 'cancelled', 'Out of color',    '2025-02-04'),
  (9,  6, 4, 2, 'pending',   NULL,              '2025-02-07'),
  (10, 7, 8, 1, 'paid',      NULL,              '2025-02-10'),
  (11, 8, 2, 1, 'shipped',   'Call on arrival', '2025-02-11'),
  (12, 9, 9, 1, 'cancelled', 'Backordered',     '2025-02-12'),
  (13, 1, 4, 1, 'paid',      NULL,              '2025-02-14'),
  (14, 2, 3, 1, 'pending',   NULL,              '2025-02-16'),
  (15, 3, 10, 2,'shipped',   NULL,              '2025-02-18'),
  (16, 5, 7, 1, 'paid',      'Team seat',       '2025-02-20'),
  (17, 10, 6, 1,'paid',      NULL,              '2025-02-22'),
  (18, 4, 2, 2, 'shipped',   NULL,              '2025-02-25');
