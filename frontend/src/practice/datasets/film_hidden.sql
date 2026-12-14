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
  (1,  'Mateo Silva',      'Brazil',  1972, 'Festival Jury winner'),
  (2,  'Astrid Holm',      'Norway',  1981, NULL),
  (3,  'Rohan Verma',      'India',   1969, 'Historical epics'),
  (4,  'Yuki Aoki',        'Japan',   1976, NULL),
  (5,  'Claire Dubois',    'Canada',  1984, 'Experimental thriller'),
  (6,  'Tomasz Kowalski',  'Poland',  1965, 'Studio drama veteran'),
  (7,  'Nadia Mansour',    'Egypt',   1978, NULL),
  (8,  'Gavin Bell',       'Ireland', 1973, 'Coastal dramas'),
  (9,  'Mei-Ling Zhou',    'Taiwan',  1982, 'Animated features'),
  (10, 'Henrik Lind',      'Denmark', 1970, NULL),
  (11, 'Sofia Costa',      'Portugal',1988, 'Independent shorts'),
  (12, 'Daniel Osei',      'UK',      1975, 'Feature documentaries');

INSERT INTO films (id, title, director_id, genre, release_year, duration_min, rating) VALUES
  (1,  'Meridian',          1,    'Sci-Fi',    2020, 122, 8.5),
  (2,  'Meridian',          3,    'Drama',     2017,  98, 7.1),
  (3,  'Cedar Bridge',      2,    'Drama',     2019, 111, 8.2),
  (4,  'Amber Lantern',     4,    'Animation', 2021,  95, 8.8),
  (5,  'Static Signal',     5,    'Thriller',  2022, 107, 7.4),
  (6,  'Frost Harbor',      6,    'Drama',     2020, 114, 7.9),
  (7,  'Delta Station',     1,    'Sci-Fi',    2022, 128, 8.6),
  (8,  'Silver Tide',       8,    'Drama',     2023, 103, 8.0),
  (9,  'Paper Compass',     9,    'Animation', 2019,  99, 8.3),
  (10, 'Orbit Nine',        7,    'Sci-Fi',    2024, 119, NULL),
  (11, 'Broken Slate',      10,   'Thriller',  2018, 105, 7.3),
  (12, 'Velvet Canyon',     3,    'Drama',     2021, 116, 7.7),
  (13, 'Glass Kites',       9,    'Animation', 2022,  94, 8.4),
  (14, 'Unnamed Reel',      NULL, 'Drama',     2020,  89, 6.8),
  (15, 'Distant Shore',     NULL, 'Thriller',  2023,  97, NULL),
  (16, 'Solar Drift',       1,    'Sci-Fi',    2019, 124, 8.1),
  (17, 'Salt & Iron',       6,    'Drama',     2016, 109, 7.5),
  (18, 'Wind Corridor',     4,    'Animation', 2024, 100, 8.7);
