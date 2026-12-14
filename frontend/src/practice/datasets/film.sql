PRAGMA foreign_keys = ON;

CREATE TABLE directors (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  country TEXT NOT NULL,
  birth_year INTEGER NOT NULL,
  bio_note TEXT
);

CREATE TABLE films (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  director_id INTEGER REFERENCES directors(id),
  genre TEXT NOT NULL,
  release_year INTEGER NOT NULL,
  duration_min INTEGER NOT NULL,
  rating REAL
);

CREATE UNIQUE INDEX idx_directors_name ON directors(name);
CREATE INDEX idx_films_genre ON films(genre);

INSERT INTO directors (id, name, country, birth_year, bio_note) VALUES
  (1,  'Kenji Sato',       'Japan',  1968, 'Known for quiet sci-fi'),
  (2,  'Claire Moreau',    'France', 1974, NULL),
  (3,  'David Bennett',    'USA',    1962, 'Two festival awards'),
  (4,  'Haruka Tanaka',    'Japan',  1980, 'Hand-drawn animation lead'),
  (5,  'Martin Lindqvist', 'Sweden', 1971, NULL),
  (6,  'Rosa Alvarez',     'Spain',  1977, 'Documentary and drama'),
  (7,  'Arthur Pendelton', 'UK',     1959, 'Period ensemble films'),
  (8,  'Nora Vance',       'USA',    1985, NULL),
  (9,  'Luca Conti',       'Italy',  1966, 'Urban drama director'),
  (10, 'Mei Chen',         'USA',    1979, 'Independent feature maker'),
  (11, 'Tarek Zayd',       'France', 1983, 'Short film winner'),
  (12, 'Hanna Berg',       'UK',     1990, NULL);

INSERT INTO films (id, title, director_id, genre, release_year, duration_min, rating) VALUES
  (1,  'Silent Orbit',       1,    'Sci-Fi',    2019, 118, 8.4),
  (2,  'Glass Harbor',       2,    'Drama',     2021, 104, 7.8),
  (3,  'Northbound',         3,    'Drama',     2018, 126, 8.1),
  (4,  'Paper Lantern',      4,    'Animation', 2020,  96, 8.7),
  (5,  'Winter Signal',      5,    'Thriller',  2022, 112, 7.5),
  (6,  'Horizon',            1,    'Sci-Fi',    2023, 131, 8.6),
  (7,  'Horizon',            3,    'Drama',     2015,  99, 6.9),
  (8,  'Sunlit Square',      6,    'Drama',     2020, 108, 7.9),
  (9,  'Copper Clock',       7,    'Thriller',  2017, 115, 7.2),
  (10, 'Neon Skyline',       8,    'Sci-Fi',    2024, 121, NULL),
  (11, 'Rain on Stone',      9,    'Drama',     2016, 102, 7.6),
  (12, 'Cloud Garden',       4,    'Animation', 2023, 101, 8.9),
  (13, 'Midnight Express',   10,   'Thriller',  2021, 109, 7.4),
  (14, 'Archive Six',        NULL, 'Drama',     2019,  88, 7.1),
  (15, 'City Echoes',        NULL, 'Drama',     2022,  94, NULL),
  (16, 'Starlight Loop',     1,    'Sci-Fi',    2021, 110, 8.0),
  (17, 'Blue Notebook',      2,    'Drama',     2024, 106, 8.2),
  (18, 'Summer Train',       6,    'Animation', 2019,  92, 7.7);
