CREATE TABLE IF NOT EXISTS evento (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  titulo TEXT NOT NULL DEFAULT 'Intercambio de Navidad',
  presupuesto TEXT NOT NULL DEFAULT '',
  fecha_intercambio TEXT NOT NULL DEFAULT '',
  notas TEXT NOT NULL DEFAULT '¡Guarda el secreto y sorprende a tu amigo secreto este fin de año!',
  sorteo_realizado INTEGER NOT NULL DEFAULT 0,
  fecha_sorteo TEXT
);

INSERT OR IGNORE INTO evento (id, titulo, notas)
VALUES (1, 'Intercambio de Navidad', '¡Guarda el secreto y sorprende a tu amigo secreto este fin de año!');

CREATE TABLE IF NOT EXISTS participantes (
  id TEXT PRIMARY KEY,
  nombre TEXT NOT NULL,
  usuario TEXT NOT NULL,
  usuario_norm TEXT NOT NULL UNIQUE,
  clave TEXT NOT NULL,
  pista_regalo TEXT NOT NULL DEFAULT '',
  grupo_casa TEXT NOT NULL DEFAULT '',
  asignado_a_id TEXT,
  revelado INTEGER NOT NULL DEFAULT 0,
  fecha_revelado TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
