PRAGMA foreign_keys = ON;

CREATE TABLE students (
  id INTEGER PRIMARY KEY,
  full_name TEXT NOT NULL,
  email TEXT,
  major TEXT NOT NULL,
  grad_year INTEGER NOT NULL,
  gpa REAL
);

CREATE TABLE courses (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  department TEXT NOT NULL,
  credits INTEGER NOT NULL,
  room TEXT
);

CREATE TABLE enrollments (
  id INTEGER PRIMARY KEY,
  student_id INTEGER NOT NULL REFERENCES students(id),
  course_id INTEGER NOT NULL REFERENCES courses(id),
  term TEXT NOT NULL,
  grade REAL
);

CREATE INDEX idx_students_major ON students(major);
CREATE INDEX idx_enrollments_student ON enrollments(student_id);

INSERT INTO students (id, full_name, email, major, grad_year, gpa) VALUES
  (1,  'Samira Bello',    'samira.bello@school.edu',   'Biology',          2026, 3.95),
  (2,  'Owen Takahashi',  NULL,                        'Computer Science', 2025, 3.85),
  (3,  'Tessa Lindholm',  'tessa.lindholm@school.edu', 'Mathematics',      2026, 3.75),
  (4,  'Caleb Okafor',    'caleb.okafor@school.edu',   'History',          2025, NULL),
  (5,  'Mina Park',       'mina.park@school.edu',      'Computer Science', 2027, 3.65),
  (6,  'Gavin Mercer',    'gavin.mercer@school.edu',   'Physics',          2026, 2.4),
  (7,  'Amina Yusuf',     NULL,                        'Computer Science', 2027, 3.55),
  (8,  'Felix Bauer',     'felix.bauer@school.edu',    'History',          2026, 3.45),
  (9,  'Nora Alverez',    'nora.alverez@school.edu',   'Biology',          2027, NULL),
  (10, 'Tariq Mansour',   'tariq.mansour@school.edu',  'Mathematics',      2025, 3.35),
  (11, 'Iris Chen',       NULL,                        'Physics',          2026, 3.25),
  (12, 'Roman Silva',     'roman.silva@school.edu',    'Computer Science', 2027, 3.15),
  (13, 'Klara Novak',     'klara.novak@school.edu',    'Mathematics',      2027, 3.05),
  (14, 'Derek Shaw',      'derek.shaw@school.edu',     'Biology',          2026, 2.85);

INSERT INTO courses (id, code, title, department, credits, room) VALUES
  (1,  'BIO120', 'Cell Biology',             'Biology',          4, 'Bio 102'),
  (2,  'CS150',  'Systems Programming',      'Computer Science', 4, 'Eng 201'),
  (3,  'MATH220','Differential Equations',   'Mathematics',      3, NULL),
  (4,  'HIST205','Archive Methods',          'History',          3, 'Humanities 14'),
  (5,  'PHYS210','Thermodynamics',           'Physics',          4, 'Lab 110'),
  (6,  'CS340',  'Compiler Design',          'Computer Science', 4, 'Eng 310'),
  (7,  'MATH310','Number Theory',            'Mathematics',      3, 'Euler 108'),
  (8,  'BIO240', 'Genetics Lab',             'Biology',          4, NULL),
  (9,  'PHYS330','Optics Seminar',           'Physics',          3, 'Lab 220'),
  (10, 'HIST315','Maritime Trade History',   'History',          3, 'Humanities 22');

INSERT INTO enrollments (id, student_id, course_id, term, grade) VALUES
  (1,  1,  1, 'Fall 2025',   96.0),
  (2,  1,  8, 'Spring 2026', 93.0),
  (3,  2,  2, 'Fall 2025',   NULL),
  (4,  2,  6, 'Spring 2026', 91.5),
  (5,  3,  3, 'Fall 2025',   88.0),
  (6,  3,  7, 'Spring 2026', NULL),
  (7,  4,  4, 'Fall 2025',   76.0),
  (8,  5,  2, 'Fall 2025',   89.0),
  (9,  5,  6, 'Spring 2026', 92.0),
  (10, 6,  5, 'Fall 2025',   72.0),
  (11, 7,  2, 'Spring 2026', 87.5),
  (12, 8,  4, 'Fall 2025',   65.0),
  (13, 9,  1, 'Fall 2025',   84.0),
  (14, 10, 3, 'Spring 2026', 90.0),
  (15, 11, 5, 'Spring 2026', NULL),
  (16, 12, 6, 'Fall 2025',   83.0),
  (17, 10, 7, 'Fall 2025',   85.0),
  (18, 7,  1, 'Fall 2025',   94.0);
