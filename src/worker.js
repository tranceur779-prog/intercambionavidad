const ADMIN_PASSWORD = '1234';
const COOKIE_NAME = 'navidad_session';

let schemaReady = false;

function jsonResponse(payload, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

function normalizeUsername(str) {
  return String(str ?? '').trim().toLowerCase();
}

function generateParticipantId() {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return 'p_' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function randomInt(maxExclusive) {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return arr[0] % maxExclusive;
}

/* ==========================================================================
   Cookies firmadas con HMAC-SHA256 (Web Crypto API)
   ========================================================================== */
function toBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function getHmacKey(secret) {
  const enc = new TextEncoder();
  return crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

async function createSessionCookie(payload, secret, isSecure) {
  const enc = new TextEncoder();
  const dataB64 = toBase64Url(enc.encode(JSON.stringify(payload)));
  const key = await getHmacKey(secret);
  const sigBuf = await crypto.subtle.sign('HMAC', key, enc.encode(dataB64));
  const sigB64 = toBase64Url(new Uint8Array(sigBuf));
  const value = `${dataB64}.${sigB64}`;
  const secureAttr = isSecure ? '; Secure' : '';
  return `${COOKIE_NAME}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800${secureAttr}`;
}

function clearSessionCookie(isSecure) {
  const secureAttr = isSecure ? '; Secure' : '';
  return `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureAttr}`;
}

async function readSession(request, secret) {
  const cookieHeader = request.headers.get('Cookie') || '';
  const match = cookieHeader.match(new RegExp(`(?:^|;\\s*)${COOKIE_NAME}=([^;]+)`));
  if (!match) return null;

  const parts = match[1].split('.');
  if (parts.length !== 2) return null;

  try {
    const [dataB64, sigB64] = parts;
    const enc = new TextEncoder();
    const key = await getHmacKey(secret);
    const valid = await crypto.subtle.verify('HMAC', key, fromBase64Url(sigB64), enc.encode(dataB64));
    if (!valid) return null;
    const decoded = new TextDecoder().decode(fromBase64Url(dataB64));
    return JSON.parse(decoded);
  } catch {
    return null;
  }
}

/* ==========================================================================
   Inicialización automática de tablas en Cloudflare D1
   ========================================================================== */
async function ensureSchema(db) {
  if (schemaReady) return;
  await db.batch([
    db.prepare(`
      CREATE TABLE IF NOT EXISTS evento (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        titulo TEXT NOT NULL DEFAULT 'Intercambio de Navidad',
        presupuesto TEXT NOT NULL DEFAULT '',
        fecha_intercambio TEXT NOT NULL DEFAULT '',
        notas TEXT NOT NULL DEFAULT '¡Guarda el secreto y sorprende a tu amigo secreto esta Navidad!',
        sorteo_realizado INTEGER NOT NULL DEFAULT 0,
        fecha_sorteo TEXT
      )
    `),
    db.prepare(`
      INSERT OR IGNORE INTO evento (id, titulo, notas)
      VALUES (1, 'Intercambio de Navidad', '¡Guarda el secreto y sorprende a tu amigo secreto esta Navidad!')
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS participantes (
        id TEXT PRIMARY KEY,
        nombre TEXT NOT NULL,
        usuario TEXT NOT NULL,
        usuario_norm TEXT NOT NULL UNIQUE,
        clave TEXT NOT NULL,
        pista_regalo TEXT NOT NULL DEFAULT '',
        asignado_a_id TEXT,
        revelado INTEGER NOT NULL DEFAULT 0,
        fecha_revelado TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      )
    `),
  ]);
  schemaReady = true;
}

async function getEvento(db) {
  const row = await db.prepare('SELECT * FROM evento WHERE id = 1').first();
  return {
    titulo: row?.titulo || 'Intercambio de Navidad',
    presupuesto: row?.presupuesto || '',
    fecha_intercambio: row?.fecha_intercambio || '',
    notas: row?.notas || '',
    sorteo_realizado: Boolean(row?.sorteo_realizado),
    fecha_sorteo: row?.fecha_sorteo || null,
  };
}

async function resetDrawInDb(db) {
  await db.batch([
    db.prepare('UPDATE evento SET sorteo_realizado = 0, fecha_sorteo = NULL WHERE id = 1'),
    db.prepare('UPDATE participantes SET asignado_a_id = NULL, revelado = 0, fecha_revelado = NULL'),
  ]);
}

/* ==========================================================================
   Manejador de la API (/api)
   ========================================================================== */
async function handleApi(request, env) {
  if (!env.DB) {
    return jsonResponse(
      {
        ok: false,
        error: 'Falta conectar la base de datos D1 con el nombre de variable "DB" en Cloudflare → Settings → Bindings.',
      },
      500
    );
  }

  await ensureSchema(env.DB);

  const url = new URL(request.url);
  const isSecure = url.protocol === 'https:';
  const sessionSecret = env.SESSION_SECRET || 'intercambio-navidad-d1-secret-2026';

  let body = {};
  if (request.method === 'POST') {
    try {
      body = await request.json();
    } catch {
      body = {};
    }
  }

  const action = url.searchParams.get('action') || body.action || '';
  const session = await readSession(request, sessionSecret);
  const db = env.DB;

  /* 1. Estado actual según sesión */
  if (action === 'get_state') {
    const evento = await getEvento(db);

    if (session?.role === 'admin') {
      const { results } = await db.prepare('SELECT * FROM participantes ORDER BY created_at ASC, nombre ASC').all();
      const byId = new Map(results.map((p) => [p.id, p.nombre]));
      let revelados = 0;

      const list = results.map((p) => {
        if (p.revelado) revelados++;
        return {
          id: p.id,
          nombre: p.nombre,
          usuario: p.usuario,
          clave: p.clave,
          pista_regalo: p.pista_regalo || '',
          revelado: Boolean(p.revelado),
          fecha_revelado: p.fecha_revelado || null,
          asignado_a_nombre: p.asignado_a_id ? byId.get(p.asignado_a_id) || null : null,
        };
      });

      return jsonResponse({
        ok: true,
        role: 'admin',
        evento,
        stats: { total: list.length, revelados },
        participantes: list,
      });
    }

    if (session?.role === 'participant' && session.id) {
      const me = await db.prepare('SELECT * FROM participantes WHERE id = ?').bind(session.id).first();
      if (!me) {
        return jsonResponse(
          { ok: true, role: 'guest', evento, total_participantes: 0 },
          200,
          { 'Set-Cookie': clearSessionCookie(isSecure) }
        );
      }

      let asignado = null;
      if (evento.sorteo_realizado && me.revelado && me.asignado_a_id) {
        const target = await db
          .prepare('SELECT nombre, pista_regalo FROM participantes WHERE id = ?')
          .bind(me.asignado_a_id)
          .first();
        if (target) {
          asignado = {
            nombre: target.nombre,
            pista_regalo: target.pista_regalo || '',
          };
        }
      }

      return jsonResponse({
        ok: true,
        role: 'participant',
        evento,
        perfil: {
          id: me.id,
          nombre: me.nombre,
          usuario: me.usuario,
          pista_regalo: me.pista_regalo || '',
          revelado: Boolean(me.revelado),
          fecha_revelado: me.fecha_revelado || null,
          tiene_asignacion: Boolean(evento.sorteo_realizado && me.asignado_a_id),
          asignado,
        },
      });
    }

    const countRow = await db.prepare('SELECT COUNT(*) AS total FROM participantes').first();
    return jsonResponse({
      ok: true,
      role: 'guest',
      evento: {
        titulo: evento.titulo,
        fecha_intercambio: evento.fecha_intercambio,
        presupuesto: evento.presupuesto,
        sorteo_realizado: evento.sorteo_realizado,
      },
      total_participantes: Number(countRow?.total || 0),
    });
  }

  /* 2. Login Administrador */
  if (action === 'login_admin') {
    const clave = String(body.clave ?? '');
    if (clave !== ADMIN_PASSWORD) {
      return jsonResponse({ ok: false, error: 'Contraseña de administrador incorrecta.' }, 401);
    }
    const cookie = await createSessionCookie({ role: 'admin' }, sessionSecret, isSecure);
    return jsonResponse({ ok: true }, 200, { 'Set-Cookie': cookie });
  }

  /* 3. Login Participante */
  if (action === 'login_user') {
    const usuarioNorm = normalizeUsername(body.usuario);
    const clave = String(body.clave ?? '').trim();
    if (!usuarioNorm || !clave) {
      return jsonResponse({ ok: false, error: 'Ingresa tu usuario y contraseña.' }, 400);
    }
    const user = await db
      .prepare('SELECT id, clave FROM participantes WHERE usuario_norm = ?')
      .bind(usuarioNorm)
      .first();
    if (!user || String(user.clave) !== clave) {
      return jsonResponse({ ok: false, error: 'Usuario o contraseña incorrectos. Verifica con el administrador.' }, 401);
    }
    const cookie = await createSessionCookie({ role: 'participant', id: user.id }, sessionSecret, isSecure);
    return jsonResponse({ ok: true }, 200, { 'Set-Cookie': cookie });
  }

  /* 4. Logout */
  if (action === 'logout') {
    return jsonResponse({ ok: true }, 200, { 'Set-Cookie': clearSessionCookie(isSecure) });
  }

  /* 5. Participante: revelar amigo secreto */
  if (action === 'user_reveal') {
    if (session?.role !== 'participant' || !session.id) {
      return jsonResponse({ ok: false, error: 'Debes iniciar sesión primero.' }, 401);
    }
    const evento = await getEvento(db);
    if (!evento.sorteo_realizado) {
      return jsonResponse({ ok: false, error: 'El administrador aún no ha realizado el sorteo.' }, 400);
    }

    const me = await db.prepare('SELECT * FROM participantes WHERE id = ?').bind(session.id).first();
    if (!me || !me.asignado_a_id) {
      return jsonResponse({ ok: false, error: 'Aún no tienes una persona asignada. Consulta al administrador.' }, 400);
    }

    if (!me.revelado) {
      const now = new Date().toISOString();
      await db
        .prepare('UPDATE participantes SET revelado = 1, fecha_revelado = ? WHERE id = ?')
        .bind(now, me.id)
        .run();
    }

    const target = await db
      .prepare('SELECT nombre, pista_regalo FROM participantes WHERE id = ?')
      .bind(me.asignado_a_id)
      .first();
    if (!target) {
      return jsonResponse({ ok: false, error: 'No se encontró la persona asignada.' }, 404);
    }

    return jsonResponse({
      ok: true,
      asignado: {
        nombre: target.nombre,
        pista_regalo: target.pista_regalo || '',
      },
    });
  }

  /* 6. Participante: actualizar su pista de regalo */
  if (action === 'user_update_hint') {
    if (session?.role !== 'participant' || !session.id) {
      return jsonResponse({ ok: false, error: 'Debes iniciar sesión primero.' }, 401);
    }
    const pista = String(body.pista_regalo ?? '').trim().slice(0, 240);
    await db.prepare('UPDATE participantes SET pista_regalo = ? WHERE id = ?').bind(pista, session.id).run();
    return jsonResponse({ ok: true });
  }

  /* ========================================================================
     ACCIONES EXCLUSIVAS DEL ADMINISTRADOR
     ======================================================================== */
  if (session?.role !== 'admin') {
    return jsonResponse({ ok: false, error: 'Acceso restringido al administrador.' }, 403);
  }

  if (action === 'admin_add_participant') {
    const nombre = String(body.nombre ?? '').trim();
    const usuario = String(body.usuario ?? '').trim();
    const usuarioNorm = normalizeUsername(usuario);
    const clave = String(body.clave ?? '').trim();
    const pista = String(body.pista_regalo ?? '').trim().slice(0, 240);

    if (!nombre || !usuario || !clave) {
      return jsonResponse({ ok: false, error: 'Nombre, usuario y contraseña son obligatorios.' }, 400);
    }

    const dup = await db.prepare('SELECT id FROM participantes WHERE usuario_norm = ?').bind(usuarioNorm).first();
    if (dup) {
      return jsonResponse({ ok: false, error: 'Ese nombre de usuario ya existe. Elige otro.' }, 409);
    }

    await db
      .prepare(
        'INSERT INTO participantes (id, nombre, usuario, usuario_norm, clave, pista_regalo) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .bind(generateParticipantId(), nombre, usuario, usuarioNorm, clave, pista)
      .run();

    const evento = await getEvento(db);
    if (evento.sorteo_realizado) {
      await resetDrawInDb(db);
    }

    return jsonResponse({ ok: true });
  }

  if (action === 'admin_edit_participant') {
    const id = String(body.id ?? '').trim();
    const nombre = String(body.nombre ?? '').trim();
    const usuario = String(body.usuario ?? '').trim();
    const usuarioNorm = normalizeUsername(usuario);
    const clave = String(body.clave ?? '').trim();
    const pista = String(body.pista_regalo ?? '').trim().slice(0, 240);

    if (!id || !nombre || !usuario || !clave) {
      return jsonResponse({ ok: false, error: 'Completa nombre, usuario y contraseña.' }, 400);
    }

    const dup = await db
      .prepare('SELECT id FROM participantes WHERE usuario_norm = ? AND id != ?')
      .bind(usuarioNorm, id)
      .first();
    if (dup) {
      return jsonResponse({ ok: false, error: 'Ese nombre de usuario ya está en uso por otra persona.' }, 409);
    }

    await db
      .prepare(
        'UPDATE participantes SET nombre = ?, usuario = ?, usuario_norm = ?, clave = ?, pista_regalo = ? WHERE id = ?'
      )
      .bind(nombre, usuario, usuarioNorm, clave, pista, id)
      .run();

    return jsonResponse({ ok: true });
  }

  if (action === 'admin_delete_participant') {
    const id = String(body.id ?? '').trim();
    await db.prepare('DELETE FROM participantes WHERE id = ?').bind(id).run();
    await resetDrawInDb(db);
    return jsonResponse({ ok: true });
  }

  if (action === 'admin_update_event') {
    const titulo = String(body.titulo ?? '').trim() || 'Intercambio de Navidad';
    const presupuesto = String(body.presupuesto ?? '').trim();
    const fecha = String(body.fecha_intercambio ?? '').trim();
    const notas = String(body.notas ?? '').trim();

    await db
      .prepare('UPDATE evento SET titulo = ?, presupuesto = ?, fecha_intercambio = ?, notas = ? WHERE id = 1')
      .bind(titulo, presupuesto, fecha, notas)
      .run();
    return jsonResponse({ ok: true });
  }

  if (action === 'admin_run_draw') {
    const { results } = await db.prepare('SELECT id FROM participantes').all();
    const count = results.length;
    if (count < 2) {
      return jsonResponse({ ok: false, error: 'Se necesitan al menos 2 participantes para realizar el sorteo.' }, 400);
    }

    const ids = results.map((r) => r.id);
    for (let i = count - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [ids[i], ids[j]] = [ids[j], ids[i]];
    }

    const now = new Date().toISOString();
    const stmts = [
      db.prepare('UPDATE evento SET sorteo_realizado = 1, fecha_sorteo = ? WHERE id = 1').bind(now),
    ];

    for (let k = 0; k < count; k++) {
      const giverId = ids[k];
      const receiverId = ids[(k + 1) % count];
      stmts.push(
        db
          .prepare('UPDATE participantes SET asignado_a_id = ?, revelado = 0, fecha_revelado = NULL WHERE id = ?')
          .bind(receiverId, giverId)
      );
    }

    await db.batch(stmts);
    return jsonResponse({ ok: true });
  }

  if (action === 'admin_reset_draw') {
    await resetDrawInDb(db);
    return jsonResponse({ ok: true });
  }

  return jsonResponse({ ok: false, error: 'Acción no válida.' }, 400);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api' || url.pathname === '/api.php') {
      return handleApi(request, env);
    }
    return env.ASSETS.fetch(request);
  },
};
