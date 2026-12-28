(function () {
  'use strict';

  const API_URL = '/api';

  let state = null;
  let showSecretsInAdmin = false;
  let editingParticipantId = null;

  const $ = (id) => document.getElementById(id);

  function showToast(msg) {
    const toast = $('toast-banner');
    toast.textContent = msg;
    toast.classList.add('show');
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => toast.classList.remove('show'), 3400);
  }

  async function api(action, body = null) {
    const opts = body
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action, ...body }),
        }
      : { method: 'GET' };

    const url = `${API_URL}?action=${encodeURIComponent(action)}`;
    const res = await fetch(url, opts);
    const data = await res.json();
    if (!res.ok || !data.ok) {
      throw new Error(data.error || 'Ocurrió un error inesperado.');
    }
    return data;
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  async function refreshState() {
    try {
      state = await api('get_state');
      render();
    } catch (err) {
      showToast(err.message);
    }
  }

  function render() {
    const container = $('main-container');
    $('view-auth').classList.add('hidden');
    $('view-admin').classList.add('hidden');
    $('view-participant').classList.add('hidden');
    $('btn-open-admin-login').classList.add('hidden');

    if (state.role === 'admin') {
      container.classList.add('align-top');
      $('view-admin').classList.remove('hidden');
      renderAdmin();
    } else if (state.role === 'participant') {
      container.classList.remove('align-top');
      $('view-participant').classList.remove('hidden');
      renderParticipant();
    } else {
      container.classList.remove('align-top');
      $('view-auth').classList.remove('hidden');
      $('btn-open-admin-login').classList.remove('hidden');
      renderGuest();
    }
  }

  function renderGuest() {
    const ev = state.evento || {};
    $('guest-event-title').textContent = ev.titulo || 'Intercambio de Navidad';
  }

  function renderAdmin() {
    const ev = state.evento || {};
    const stats = state.stats || { total: 0, revelados: 0 };
    const list = state.participantes || [];

    $('admin-event-title-display').textContent = ev.titulo || 'Intercambio de Navidad';
    $('stat-total').textContent = stats.total;
    $('stat-revelados').textContent = `${stats.revelados} / ${stats.total}`;
    $('stat-estado').textContent = ev.sorteo_realizado ? 'Sorteado ✨' : 'Pendiente';

    $('ev-titulo').value = ev.titulo || '';
    $('ev-notas').value = ev.notas || '';

    const btnDraw = $('btn-run-draw');
    btnDraw.disabled = list.length < 2;
    btnDraw.textContent = ev.sorteo_realizado
      ? '🎲 Volver a Sortear (Nuevo Intercambio)'
      : '🎲 Realizar Sorteo';

    $('btn-reset-draw').classList.toggle('hidden', !ev.sorteo_realizado);
    $('btn-toggle-secrets').textContent = showSecretsInAdmin
      ? '🙈 Ocultar Parejas Secretas'
      : '👁️ Ver Parejas Secretas';

    const tbody = $('participants-tbody');
    if (list.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="7" class="empty-cell" style="text-align:center; padding:24px; color:rgba(255,248,235,0.65);">
            Aún no hay participantes registrados. Usa el formulario de arriba para agregar a las personas del intercambio.
          </td>
        </tr>`;
      return;
    }

    tbody.innerHTML = list
      .map((p, idx) => {
        const estadoHtml = !ev.sorteo_realizado
          ? `<span class="pill pill-muted">Sin sortear</span>`
          : p.revelado
          ? `<span class="pill pill-green">✓ Ya lo vio</span>`
          : `<span class="pill pill-gold">⏳ Sin abrir</span>`;

        const asignadoHtml = !ev.sorteo_realizado
          ? `<span style="color:rgba(255,248,235,0.45);">—</span>`
          : showSecretsInAdmin
          ? `<strong style="color:var(--nav-gold);">${escapeHtml(p.asignado_a_nombre || '—')}</strong>`
          : `<span class="pill pill-muted">🔒 Oculto</span>`;

        const grupoHtml = p.grupo_casa
          ? `<span class="pill pill-gold">🏠 Casa ${escapeHtml(p.grupo_casa)}</span>`
          : `<span style="color:rgba(255,248,235,0.45);">—</span>`;

        return `
          <tr class="fade-soft">
            <td data-label="Participante"><strong>${idx + 1}. ${escapeHtml(p.nombre)}</strong></td>
            <td data-label="Casa / Grupo">${grupoHtml}</td>
            <td data-label="Usuario"><span class="cred-chip">${escapeHtml(p.usuario)}</span></td>
            <td data-label="Clave"><span class="cred-chip">${escapeHtml(p.clave)}</span></td>
            <td data-label="Estado">${estadoHtml}</td>
            <td data-label="Le regala a">${asignadoHtml}</td>
            <td data-label="Acciones">
              <div class="row-actions">
                <button class="btn-navidad btn-sm btn-ghost" type="button" data-copy="${p.id}" title="Copiar datos de acceso">📋 Copiar</button>
                <button class="btn-navidad btn-sm btn-gold" type="button" data-edit="${p.id}" title="Editar">✏️</button>
                <button class="btn-navidad btn-sm btn-danger" type="button" data-del="${p.id}" title="Eliminar">🗑️</button>
              </div>
            </td>
          </tr>
        `;
      })
      .join('');
  }

  function resetParticipantForm() {
    editingParticipantId = null;
    $('p-nombre').value = '';
    $('p-usuario').value = '';
    $('p-clave').value = '';
    $('p-grupo').value = '';
    $('p-form-title').textContent = '➕ Registrar Participante';
    $('btn-save-participant').textContent = '🎁 Guardar';
    $('btn-cancel-edit').classList.add('hidden');
  }

  function renderParticipant() {
    const ev = state.evento || {};
    const me = state.perfil;

    $('user-event-title').textContent = ev.titulo || 'Intercambio de Navidad';
    $('user-welcome-name').textContent = `¡Hola, ${me.nombre}!`;
    $('user-notes-text').textContent =
      ev.notas || '¡Guarda el secreto y sorprende a tu amigo secreto este fin de año!';

    $('stage-waiting').classList.add('hidden');
    $('stage-ready').classList.add('hidden');
    $('stage-revealed').classList.add('hidden');

    if (!me.tiene_asignacion) {
      $('stage-waiting').classList.remove('hidden');
      return;
    }

    if (me.revelado && me.asignado) {
      $('stage-revealed').classList.remove('hidden');
      $('revealed-person-name').textContent = me.asignado.nombre;
      return;
    }

    $('stage-ready').classList.remove('hidden');
    const giftImg = $('user-gift-box');
    giftImg.classList.remove('is-shaking', 'is-opened');
    giftImg.style.display = 'block';
    $('suspense-text').textContent = 'Toca el regalo o presiona el botón para descubrir a tu Amigo Secreto';
    $('btn-reveal-match').disabled = false;
  }

  async function runGiftRevealSequence() {
    const btn = $('btn-reveal-match');
    const giftImg = $('user-gift-box');
    const suspense = $('suspense-text');

    if (btn.disabled) return;
    btn.disabled = true;

    if (typeof window.prepararAudioSanta === 'function') {
      window.prepararAudioSanta();
    }

    try {
      const revealPromise = api('user_reveal', {});
      giftImg.classList.add('is-shaking');
      suspense.textContent = '🎅 Santa está revisando su lista mágica...';

      await new Promise((r) => setTimeout(r, 900));
      suspense.textContent = '✨ Preparando tu regalo secreto...';

      await new Promise((r) => setTimeout(r, 950));
      const res = await revealPromise;

      giftImg.classList.remove('is-shaking');
      giftImg.classList.add('is-opened');
      suspense.textContent = '🎅 ¡Jo, jo, jo! ¡Sorpresa!';

      if (typeof window.reproducirSonidoNavidad === 'function') {
        window.reproducirSonidoNavidad();
      }

      const rect = giftImg.getBoundingClientRect();
      if (typeof window.lanzarMagiaNavidad === 'function') {
        window.lanzarMagiaNavidad(rect.left + rect.width / 2, rect.top + rect.height / 2, 160);
        setTimeout(() => {
          window.lanzarMagiaNavidad(window.innerWidth * 0.28, window.innerHeight * 0.42, 80);
          window.lanzarMagiaNavidad(window.innerWidth * 0.72, window.innerHeight * 0.42, 80);
        }, 320);
      }

      await new Promise((r) => setTimeout(r, 480));

      state.perfil.revelado = true;
      state.perfil.asignado = res.asignado;
      renderParticipant();
    } catch (err) {
      giftImg.classList.remove('is-shaking', 'is-opened');
      btn.disabled = false;
      suspense.textContent = 'Toca el regalo o presiona el botón para intentar de nuevo';
      showToast(err.message);
    }
  }

  function openAdminModal() {
    $('admin-modal-error').classList.add('hidden');
    $('login-admin-clave').value = '';
    $('modal-admin-login').classList.remove('hidden');
    setTimeout(() => $('login-admin-clave').focus(), 60);
  }

  function closeAdminModal() {
    $('modal-admin-login').classList.add('hidden');
  }

  function openQrModal() {
    const appUrl = window.location.origin + '/';
    $('qr-url-label').textContent = appUrl;
    try {
      $('qr-svg-container').innerHTML = window.createQrSvg(appUrl, 4);
    } catch {
      $('qr-svg-container').textContent = 'No se pudo generar el QR.';
    }
    $('modal-qr').classList.remove('hidden');
  }

  function closeQrModal() {
    $('modal-qr').classList.add('hidden');
  }

  document.addEventListener('DOMContentLoaded', () => {
    $('btn-open-admin-login').addEventListener('click', openAdminModal);
    $('btn-close-admin-modal').addEventListener('click', closeAdminModal);
    $('modal-admin-login').addEventListener('click', (e) => {
      if (e.target === $('modal-admin-login')) closeAdminModal();
    });

    $('btn-show-qr').addEventListener('click', openQrModal);
    $('btn-close-qr-modal').addEventListener('click', closeQrModal);
    $('btn-close-qr-btn').addEventListener('click', closeQrModal);
    $('modal-qr').addEventListener('click', (e) => {
      if (e.target === $('modal-qr')) closeQrModal();
    });
    $('btn-copy-qr-url').addEventListener('click', async () => {
      const appUrl = window.location.origin + '/';
      try {
        await navigator.clipboard.writeText(appUrl);
        showToast('Enlace de la página copiado 📋');
      } catch {
        prompt('Copia este enlace:', appUrl);
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeAdminModal();
        closeQrModal();
      }
    });

    $('form-login-user').addEventListener('submit', async (e) => {
      e.preventDefault();
      $('auth-error').classList.add('hidden');
      try {
        await api('login_user', {
          usuario: $('login-usuario').value,
          clave: $('login-clave').value,
        });
        $('login-clave').value = '';
        await refreshState();
      } catch (err) {
        $('auth-error').textContent = err.message;
        $('auth-error').classList.remove('hidden');
      }
    });

    $('form-login-admin').addEventListener('submit', async (e) => {
      e.preventDefault();
      $('admin-modal-error').classList.add('hidden');
      try {
        await api('login_admin', { clave: $('login-admin-clave').value });
        $('login-admin-clave').value = '';
        closeAdminModal();
        await refreshState();
      } catch (err) {
        $('admin-modal-error').textContent = err.message;
        $('admin-modal-error').classList.remove('hidden');
      }
    });

    document.querySelectorAll('[data-logout]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await api('logout', {});
          showSecretsInAdmin = false;
        resetParticipantForm();
        await refreshState();
      });
    });

    $('form-participant').addEventListener('submit', async (e) => {
      e.preventDefault();
      const payload = {
        nombre: $('p-nombre').value,
        usuario: $('p-usuario').value,
        clave: $('p-clave').value,
        grupo_casa: $('p-grupo').value.trim(),
      };
      try {
        if (editingParticipantId) {
          await api('admin_edit_participant', { id: editingParticipantId, ...payload });
          showToast('Participante actualizado correctamente ✨');
        } else {
          await api('admin_add_participant', payload);
          showToast('Participante registrado en el intercambio 🎄');
        }
        resetParticipantForm();
        await refreshState();
      } catch (err) {
        showToast(err.message);
      }
    });

    $('btn-cancel-edit').addEventListener('click', resetParticipantForm);

    $('btn-gen-pass').addEventListener('click', () => {
      $('p-clave').value = String(Math.floor(1000 + Math.random() * 9000));
    });

    $('form-event-config').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('admin_update_event', {
          titulo: $('ev-titulo').value,
          notas: $('ev-notas').value,
        });
        showToast('Detalles del intercambio guardados 🎁');
        await refreshState();
      } catch (err) {
        showToast(err.message);
      }
    });

    $('btn-run-draw').addEventListener('click', async () => {
      const alreadyDone = state?.evento?.sorteo_realizado;
      if (alreadyDone && !confirm('¿Seguro que quieres volver a sortear? Se reemplazarán las parejas actuales y todos deberán abrir su regalo nuevamente.')) {
        return;
      }
      try {
        await api('admin_run_draw', {});
        if (typeof window.lanzarMagiaNavidad === 'function') {
          window.lanzarMagiaNavidad(window.innerWidth / 2, window.innerHeight * 0.35, 130);
        }
        showToast('¡Sorteo realizado con éxito! Ya todos pueden entrar a ver a quién le regalan 🎄');
        await refreshState();
      } catch (err) {
        showToast(err.message);
      }
    });

    $('btn-reset-draw').addEventListener('click', async () => {
      if (!confirm('¿Reiniciar el sorteo actual? Los participantes permanecerán registrados, pero sin asignaciones.')) {
        return;
      }
      try {
        await api('admin_reset_draw', {});
        showToast('Sorteo reiniciado.');
        await refreshState();
      } catch (err) {
        showToast(err.message);
      }
    });

    $('btn-toggle-secrets').addEventListener('click', () => {
      showSecretsInAdmin = !showSecretsInAdmin;
      renderAdmin();
    });

    $('participants-tbody').addEventListener('click', async (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      const list = state?.participantes || [];

      if (btn.dataset.copy) {
        const p = list.find((x) => x.id === btn.dataset.copy);
        if (!p) return;
        const link = window.location.origin + '/';
        const msg = `🎄 ${state.evento.titulo}\nHola ${p.nombre}, entra aquí para descubrir a quién te toca regalarle:\n${link}\n👤 Usuario: ${p.usuario}\n🔑 Clave: ${p.clave}`;
        try {
          await navigator.clipboard.writeText(msg);
          showToast(`Acceso de ${p.nombre} copiado para enviar por WhatsApp 📋`);
        } catch {
          prompt('Copia este mensaje:', msg);
        }
      } else if (btn.dataset.edit) {
        const p = list.find((x) => x.id === btn.dataset.edit);
        if (!p) return;
        editingParticipantId = p.id;
        $('p-nombre').value = p.nombre;
        $('p-usuario').value = p.usuario;
        $('p-clave').value = p.clave;
        $('p-grupo').value = p.grupo_casa || '';
        $('p-form-title').textContent = `✏️ Editando a ${p.nombre}`;
        $('btn-save-participant').textContent = '💾 Actualizar';
        $('btn-cancel-edit').classList.remove('hidden');
        $('p-nombre').focus();
      } else if (btn.dataset.del) {
        const p = list.find((x) => x.id === btn.dataset.del);
        if (!p) return;
        if (!confirm(`¿Eliminar a ${p.nombre} del intercambio?`)) return;
        try {
          await api('admin_delete_participant', { id: p.id });
          if (editingParticipantId === p.id) resetParticipantForm();
          showToast(`${p.nombre} eliminado.`);
          await refreshState();
        } catch (err) {
          showToast(err.message);
        }
      }
    });

    $('btn-reveal-match').addEventListener('click', runGiftRevealSequence);
    $('user-gift-box').addEventListener('click', runGiftRevealSequence);

    $('btn-replay-magic').addEventListener('click', () => {
      if (typeof window.reproducirSonidoNavidad === 'function') {
        window.reproducirSonidoNavidad();
      }
      if (typeof window.lanzarMagiaNavidad === 'function') {
        window.lanzarMagiaNavidad(window.innerWidth / 2, window.innerHeight * 0.45, 130);
      }
    });

    // Registro de Service Worker e instalación PWA (Android + iPhone)
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }

    let deferredInstallPrompt = null;
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      window.navigator.standalone === true;
    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
    const dismissedKey = 'navidad_pwa_dismissed';

    const showPwaBanner = () => {
      if (isStandalone || sessionStorage.getItem(dismissedKey)) return;
      $('pwa-install-banner').classList.remove('hidden');
    };

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      showPwaBanner();
    });

    window.addEventListener('appinstalled', () => {
      deferredInstallPrompt = null;
      $('pwa-install-banner').classList.add('hidden');
      showToast('¡App instalada con éxito! 🎅');
    });

    if (isIOS && !isStandalone) {
      setTimeout(showPwaBanner, 900);
    }

    $('btn-pwa-install').addEventListener('click', async () => {
      if (deferredInstallPrompt) {
        deferredInstallPrompt.prompt();
        const choice = await deferredInstallPrompt.userChoice;
        deferredInstallPrompt = null;
        if (choice && choice.outcome === 'accepted') {
          $('pwa-install-banner').classList.add('hidden');
        }
      } else if (isIOS) {
        $('modal-ios-install').classList.remove('hidden');
      } else {
        showToast('Abre el menú del navegador y toca "Instalar aplicación" 📲');
      }
    });

    $('btn-pwa-dismiss').addEventListener('click', () => {
      sessionStorage.setItem(dismissedKey, '1');
      $('pwa-install-banner').classList.add('hidden');
    });

    const closeIosModal = () => $('modal-ios-install').classList.add('hidden');
    $('btn-close-ios-modal').addEventListener('click', closeIosModal);
    $('btn-close-ios-ok').addEventListener('click', closeIosModal);
    $('modal-ios-install').addEventListener('click', (e) => {
      if (e.target === $('modal-ios-install')) closeIosModal();
    });

    refreshState();
  });
})();
