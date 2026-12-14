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
  (1,  'Maya Lin',       'maya.lin@school.edu',      'Computer Science', 2026, 3.9),
  (2,  'Daniel Kim',     'daniel.kim@school.edu',    'Computer Science', 2025, 3.6),
  (3,  'Priya Patel',    NULL,                       'Mathematics',      2026, 3.8),
  (4,  'Lucas Meyer',    'lucas.meyer@school.edu',   'History',          2025, 3.1),
  (5,  'Nadia Hassan',   'nadia.hassan@school.edu',  'Computer Science', 2027, 3.7),
  (6,  'Owen Brooks',    NULL,                       'Mathematics',      2025, NULL),
  (7,  'Sofia Cruz',     'sofia.cruz@school.edu',    'Physics',          2026, 3.5),
  (8,  'Hannah Cho',     'hannah.cho@school.edu',    'History',          2026, 3.4),
  (9,  'Ethan Ross',     'ethan.ross@school.edu',    'Computer Science', 2026, 2.9),
  (10, 'Claire Evans',   'claire.evans@school.edu',  'Physics',          2025, 3.8),
  (11, 'Noah Diaz',      'noah.diaz@school.edu',     'Mathematics',      2027, 3.2),
  (12, 'Zoe Grant',      'zoe.grant@school.edu',     'History',          2027, NULL),
  (13, 'Arjun Rao',      'arjun.rao@school.edu',     'Computer Science', 2027, 3.5),
  (14, 'Leah Novak',     'leah.novak@school.edu',    'Physics',          2027, 3.3);

INSERT INTO courses (id, code, title, department, credits, room) VALUES
  (1,  'CS101',  'Intro to Databases',      'Computer Science', 4, 'Hall 201'),
  (2,  'CS204',  'Data Structures',         'Computer Science', 4, 'Hall 204'),
  (3,  'MATH210','Linear Algebra',          'Mathematics',      3, 'Euler 105'),
  (4,  'HIST110','Modern World History',    'History',          3, 'West 112'),
  (5,  'PHYS150','Mechanics',               'Physics',          4, NULL),
  (6,  'CS310',  'Query Optimization',      'Computer Science', 3, 'Hall 201'),
  (7,  'MATH305','Probability Theory',      'Mathematics',      3, 'Euler 210'),
  (8,  'HIST220','Economic History',        'History',          3, NULL),
  (9,  'PHYS240','Electromagnetism',        'Physics',          4, 'Lab 302'),
  (10, 'MATH101','Discrete Structures',     'Mathematics',      3, 'Euler 105');

INSERT INTO enrollments (id, student_id, course_id, term, grade) VALUES
  (1,  1, 1, 'Fall 2025',   95.0),
  (2,  1, 3, 'Fall 2025',   91.0),
  (3,  1, 6, 'Spring 2026', NULL),
  (4,  2, 1, 'Fall 2025',   84.0),
  (5,  2, 2, 'Spring 2026', 88.0),
  (6,  3, 3, 'Fall 2025',   92.0),
  (7,  3, 7, 'Spring 2026', 89.0),
  (8,  4, 4, 'Fall 2025',   78.0),
  (9,  4, 8, 'Spring 2026', 81.0),
  (10, 5, 1, 'Fall 2025',   90.0),
  (11, 5, 2, 'Spring 2026', NULL),
  (12, 6, 3, 'Fall 2025',   74.0),
  (13, 7, 5, 'Fall 2025',   86.0),
  (14, 8, 4, 'Fall 2025',   85.0),
  (15, 9, 1, 'Fall 2025',   71.0),
  (16, 10, 5, 'Fall 2025',  94.0),
  (17, 11, 7, 'Spring 2026', NULL),
  (18, 12, 4, 'Spring 2026', 80.0);
