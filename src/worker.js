const COOKIE_NAME = 'navidad_session';
const DEFAULT_NOTE = '¡Guarda el secreto y sorprende a tu amigo secreto este fin de año!';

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

async function ensureSchema(db) {
  if (schemaReady) return;
  await db.batch([
    db.prepare(`
      CREATE TABLE IF NOT EXISTS evento (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        titulo TEXT NOT NULL DEFAULT 'Intercambio de Navidad',
        presupuesto TEXT NOT NULL DEFAULT '',
        fecha_intercambio TEXT NOT NULL DEFAULT '',
        notas TEXT NOT NULL DEFAULT '¡Guarda el secreto y sorprende a tu amigo secreto este fin de año!',
        sorteo_realizado INTEGER NOT NULL DEFAULT 0,
        fecha_sorteo TEXT
      )
    `),
    db.prepare(`
      INSERT OR IGNORE INTO evento (id, titulo, notas)
      VALUES (1, 'Intercambio de Navidad', ?)
    `).bind(DEFAULT_NOTE),
    db.prepare(`
      UPDATE evento
      SET notas = ?
      WHERE id = 1 AND notas LIKE '%esta Navidad%'
    `).bind(DEFAULT_NOTE),
    db.prepare(`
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
      )
    `),
  ]);
  try {
    await db.prepare("ALTER TABLE participantes ADD COLUMN grupo_casa TEXT NOT NULL DEFAULT ''").run();
  } catch {
    // La columna grupo_casa ya existe en la tabla
  }
  schemaReady = true;
}

async function getEvento(db) {
  const row = await db.prepare('SELECT * FROM evento WHERE id = 1').first();
  return {
    titulo: row?.titulo || 'Intercambio de Navidad',
    presupuesto: row?.presupuesto || '',
    fecha_intercambio: row?.fecha_intercambio || '',
    notas: row?.notas || DEFAULT_NOTE,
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
  const sessionSecret = env.SESSION_SECRET || env.ADMIN_PASSWORD || 'intercambio-navidad-d1-secret-2026';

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
          grupo_casa: p.grupo_casa || '',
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
          { ok: true, role: 'guest', evento: { titulo: evento.titulo } },
          200,
          { 'Set-Cookie': clearSessionCookie(isSecure) }
        );
      }

      let asignado = null;
      if (evento.sorteo_realizado && me.revelado && me.asignado_a_id) {
        const target = await db
          .prepare('SELECT nombre FROM participantes WHERE id = ?')
          .bind(me.asignado_a_id)
          .first();
        if (target) {
          asignado = { nombre: target.nombre };
        }
      }

      return jsonResponse({
        ok: true,
        role: 'participant',
        evento: {
          titulo: evento.titulo,
          notas: evento.notas,
          sorteo_realizado: evento.sorteo_realizado,
        },
        perfil: {
          id: me.id,
          nombre: me.nombre,
          usuario: me.usuario,
          revelado: Boolean(me.revelado),
          fecha_revelado: me.fecha_revelado || null,
          tiene_asignacion: Boolean(evento.sorteo_realizado && me.asignado_a_id),
          asignado,
        },
      });
    }

    return jsonResponse({
      ok: true,
      role: 'guest',
      evento: {
        titulo: evento.titulo,
      },
    });
  }

  if (action === 'login_admin') {
    const adminSecret = String(env.ADMIN_PASSWORD ?? '');
    if (!adminSecret) {
      return jsonResponse(
        {
          ok: false,
          error: 'Falta configurar el secreto ADMIN_PASSWORD en Cloudflare → Settings → Variables and Secrets.',
        },
        500
      );
    }
    const clave = String(body.clave ?? '');
    if (clave !== adminSecret) {
      return jsonResponse({ ok: false, error: 'Contraseña de administrador incorrecta.' }, 401);
    }
    const cookie = await createSessionCookie({ role: 'admin' }, sessionSecret, isSecure);
    return jsonResponse({ ok: true }, 200, { 'Set-Cookie': cookie });
  }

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

  if (action === 'logout') {
    return jsonResponse({ ok: true }, 200, { 'Set-Cookie': clearSessionCookie(isSecure) });
  }

  if (action === 'user_reveal') {
    if (session?.role !== 'participant' || !session.id) {
      return jsonResponse({ ok: false, error: 'Debes iniciar sesión primero.' }, 401);
    }
    const evento = await getEvento(db);
    if (!evento.sorteo_realizado) {
      return jsonResponse({ ok: false, error: 'El sorteo aún no está disponible.' }, 400);
    }

    const me = await db.prepare('SELECT * FROM participantes WHERE id = ?').bind(session.id).first();
    if (!me || !me.asignado_a_id) {
      return jsonResponse({ ok: false, error: 'Aún no tienes una persona asignada.' }, 400);
    }

    if (!me.revelado) {
      const now = new Date().toISOString();
      await db
        .prepare('UPDATE participantes SET revelado = 1, fecha_revelado = ? WHERE id = ?')
        .bind(now, me.id)
        .run();
    }

    const target = await db
      .prepare('SELECT nombre FROM participantes WHERE id = ?')
      .bind(me.asignado_a_id)
      .first();
    if (!target) {
      return jsonResponse({ ok: false, error: 'No se encontró la persona asignada.' }, 404);
    }

    return jsonResponse({
      ok: true,
      asignado: { nombre: target.nombre },
    });
  }

  /* ACCIONES DEL ADMINISTRADOR */
  if (session?.role !== 'admin') {
    return jsonResponse({ ok: false, error: 'Acceso restringido al administrador.' }, 403);
  }

  if (action === 'admin_add_participant') {
    const nombre = String(body.nombre ?? '').trim();
    const usuario = String(body.usuario ?? '').trim();
    const usuarioNorm = normalizeUsername(usuario);
    const clave = String(body.clave ?? '').trim();
    const grupoCasa = String(body.grupo_casa ?? '').trim().slice(0, 20);

    if (!nombre || !usuario || !clave) {
      return jsonResponse({ ok: false, error: 'Nombre, usuario y contraseña son obligatorios.' }, 400);
    }

    const dup = await db.prepare('SELECT id FROM participantes WHERE usuario_norm = ?').bind(usuarioNorm).first();
    if (dup) {
      return jsonResponse({ ok: false, error: 'Ese nombre de usuario ya existe. Elige otro.' }, 409);
    }

    await db
      .prepare(
        'INSERT INTO participantes (id, nombre, usuario, usuario_norm, clave, pista_regalo, grupo_casa) VALUES (?, ?, ?, ?, ?, ?, ?)'
      )
      .bind(generateParticipantId(), nombre, usuario, usuarioNorm, clave, '', grupoCasa)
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
    const grupoCasa = String(body.grupo_casa ?? '').trim().slice(0, 20);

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
      .prepare('UPDATE participantes SET nombre = ?, usuario = ?, usuario_norm = ?, clave = ?, grupo_casa = ? WHERE id = ?')
      .bind(nombre, usuario, usuarioNorm, clave, grupoCasa, id)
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
    const notas = String(body.notas ?? '').trim() || DEFAULT_NOTE;

    await db
      .prepare('UPDATE evento SET titulo = ?, presupuesto = ?, fecha_intercambio = ?, notas = ? WHERE id = 1')
      .bind(titulo, presupuesto, fecha, notas)
      .run();
    return jsonResponse({ ok: true });
  }

  if (action === 'admin_run_draw') {
    const { results } = await db.prepare('SELECT id, grupo_casa FROM participantes').all();
    const count = results.length;
    if (count < 2) {
      return jsonResponse({ ok: false, error: 'Se necesitan al menos 2 participantes para realizar el sorteo.' }, 400);
    }

    const items = results.map((r) => ({
      id: r.id,
      group: String(r.grupo_casa ?? '').trim(),
    }));

    const groupCounts = new Map();
    for (const it of items) {
      if (it.group) groupCounts.set(it.group, (groupCounts.get(it.group) || 0) + 1);
    }
    const maxAllowed = Math.floor(count / 2);
    for (const [grp, cnt] of groupCounts.entries()) {
      if (cnt > maxAllowed) {
        return jsonResponse(
          {
            ok: false,
            error: `No se puede sortear sin repetir casa: el grupo #${grp} tiene ${cnt} de ${count} participantes (máximo ${maxAllowed}). Agrega personas de otras casas o ajusta los números.`,
          },
          400
        );
      }
    }

    const isValidCycle = (arr) => {
      for (let i = 0; i < arr.length; i++) {
        const a = arr[i];
        const b = arr[(i + 1) % arr.length];
        if (a.id === b.id) return false;
        if (a.group && b.group && a.group === b.group) return false;
      }
      return true;
    };

    const shuffle = (arr) => {
      for (let i = arr.length - 1; i > 0; i--) {
        const j = randomInt(i + 1);
        [arr[i], arr[j]] = [arr[j], arr[i]];
      }
      return arr;
    };

    let cycle = null;
    const candidate = items.slice();
    for (let attempt = 0; attempt < 400; attempt++) {
      shuffle(candidate);
      if (isValidCycle(candidate)) {
        cycle = candidate.slice();
        break;
      }
    }

    if (!cycle) {
      const buckets = new Map();
      let singleIdx = 0;
      for (const it of items) {
        const key = it.group ? `g:${it.group}` : `s:${singleIdx++}`;
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key).push(it);
      }
      const bucketList = Array.from(buckets.values()).map((b) => shuffle(b));
      shuffle(bucketList);
      bucketList.sort((a, b) => b.length - a.length);

      const flat = bucketList.flat();
      const arranged = new Array(count);
      let pos = 0;
      for (let i = 0; i < count; i += 2) arranged[i] = flat[pos++];
      for (let i = 1; i < count; i += 2) arranged[i] = flat[pos++];

      for (let s = 0; s < count * 4; s++) {
        const i = randomInt(count);
        const j = randomInt(count);
        if (i === j) continue;
        [arranged[i], arranged[j]] = [arranged[j], arranged[i]];
        if (!isValidCycle(arranged)) {
          [arranged[i], arranged[j]] = [arranged[j], arranged[i]];
        }
      }

      if (isValidCycle(arranged)) {
        cycle = arranged;
      }
    }

    if (!cycle) {
      return jsonResponse(
        { ok: false, error: 'No se pudo generar un sorteo válido con los números de casa actuales. Revisa los grupos.' },
        400
      );
    }

    const now = new Date().toISOString();
    const stmts = [
      db.prepare('UPDATE evento SET sorteo_realizado = 1, fecha_sorteo = ? WHERE id = 1').bind(now),
    ];

    for (let k = 0; k < count; k++) {
      const giverId = cycle[k].id;
      const receiverId = cycle[(k + 1) % count].id;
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
