(function () {
  'use strict';

  function initFairyLights() {
    if (document.querySelector('.fairy-lights-wire')) return;
    const wire = document.createElement('div');
    wire.className = 'fairy-lights-wire';
    const colors = ['gold', 'red', 'warm', 'green'];
    const count = window.innerWidth < 640 ? 12 : 22;

    for (let i = 0; i < count; i++) {
      const bulb = document.createElement('span');
      bulb.className = `fairy-bulb ${colors[i % colors.length]}`;
      bulb.style.animationDuration = `${1.8 + (i % 4) * 0.45}s`;
      bulb.style.animationDelay = `${(i * 0.17).toFixed(2)}s`;
      wire.appendChild(bulb);
    }
    document.body.appendChild(wire);
  }

  function preventMobileZoom() {
    const isTouchPhone = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    if (!isTouchPhone) return;

    ['gesturestart', 'gesturechange', 'gestureend'].forEach((evt) => {
      document.addEventListener(evt, (e) => e.preventDefault(), { passive: false });
    });

    document.addEventListener(
      'touchmove',
      (e) => {
        if (e.touches && e.touches.length > 1) e.preventDefault();
      },
      { passive: false }
    );

    let lastTouchEnd = 0;
    document.addEventListener(
      'touchend',
      (e) => {
        const now = Date.now();
        if (now - lastTouchEnd <= 300) {
          const tag = (e.target && e.target.tagName) || '';
          if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'BUTTON') {
            e.preventDefault();
          }
        }
        lastTouchEnd = now;
      },
      { passive: false }
    );
  }

  function makeGlowSprite(size, innerColor, outerColor) {
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const g = c.getContext('2d');
    const half = size / 2;
    const grad = g.createRadialGradient(half, half, 0, half, half, half);
    grad.addColorStop(0, innerColor);
    grad.addColorStop(0.45, outerColor);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, size, size);
    return c;
  }

  function initSnowCanvas() {
    let canvas = document.getElementById('snow-canvas');
    if (!canvas) {
      canvas = document.createElement('canvas');
      canvas.id = 'snow-canvas';
      document.body.prepend(canvas);
    }
    const ctx = canvas.getContext('2d', { alpha: true });
    let width = (canvas.width = window.innerWidth);
    let height = (canvas.height = window.innerHeight);

    const whiteSprite = makeGlowSprite(24, 'rgba(255,252,245,0.95)', 'rgba(255,252,245,0.35)');
    const goldSprite = makeGlowSprite(28, 'rgba(255,232,163,1)', 'rgba(245,200,76,0.42)');

    const flakeCount = window.innerWidth < 640 ? 36 : 68;
    const flakes = [];

    function createFlake(randomY = true) {
      const isGoldSpark = Math.random() < 0.16;
      return {
        x: Math.random() * width,
        y: randomY ? Math.random() * height : -14,
        size: isGoldSpark ? Math.random() * 8 + 7 : Math.random() * 7 + 5,
        speedY: Math.random() * 0.95 + 0.35,
        speedX: Math.random() * 0.45 - 0.225,
        swayAmp: Math.random() * 0.65 + 0.22,
        swayFreq: Math.random() * 0.014 + 0.006,
        phase: Math.random() * Math.PI * 2,
        opacity: Math.random() * 0.55 + 0.3,
        isGoldSpark,
      };
    }

    for (let i = 0; i < flakeCount; i++) flakes.push(createFlake(true));

    let tick = 0;
    let rafId = null;

    function renderSnow() {
      if (document.hidden) {
        rafId = null;
        return;
      }
      ctx.clearRect(0, 0, width, height);
      tick += 1;
      for (let i = 0; i < flakes.length; i++) {
        const f = flakes[i];
        f.y += f.speedY;
        f.x += f.speedX + Math.sin(tick * f.swayFreq + f.phase) * f.swayAmp;
        if (f.y > height + 14) { flakes[i] = createFlake(false); continue; }
        if (f.x > width + 14) f.x = -14;
        if (f.x < -14) f.x = width + 14;

        ctx.globalAlpha = f.isGoldSpark
          ? f.opacity * (0.55 + 0.45 * Math.sin(tick * 0.05 + f.phase))
          : f.opacity;
        ctx.drawImage(f.isGoldSpark ? goldSprite : whiteSprite, f.x - f.size * 0.5, f.y - f.size * 0.5, f.size, f.size);
      }
      ctx.globalAlpha = 1;
      rafId = requestAnimationFrame(renderSnow);
    }

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && !rafId) renderSnow();
    });

    let resizePending = false;
    window.addEventListener('resize', () => {
      if (resizePending) return;
      resizePending = true;
      requestAnimationFrame(() => {
        width = canvas.width = window.innerWidth;
        height = canvas.height = window.innerHeight;
        resizePending = false;
      });
    });

    renderSnow();
  }

  let confettiCanvas = null;
  let confettiCtx = null;
  let confettiParticles = [];
  let confettiRunning = false;

  function ensureConfettiCanvas() {
    if (!confettiCanvas) {
      confettiCanvas = document.getElementById('confetti-canvas');
      if (!confettiCanvas) {
        confettiCanvas = document.createElement('canvas');
        confettiCanvas.id = 'confetti-canvas';
        document.body.appendChild(confettiCanvas);
      }
      confettiCtx = confettiCanvas.getContext('2d');
      const resize = () => {
        confettiCanvas.width = window.innerWidth;
        confettiCanvas.height = window.innerHeight;
      };
      resize();
      window.addEventListener('resize', resize);
    }
  }

  function animateConfetti() {
    if (!confettiCtx) return;
    confettiCtx.clearRect(0, 0, confettiCanvas.width, confettiCanvas.height);

    for (let i = confettiParticles.length - 1; i >= 0; i--) {
      const p = confettiParticles[i];
      p.vy += p.gravity;
      p.vx *= 0.985;
      p.x += p.vx;
      p.y += p.vy;
      p.rotation += p.rotationSpeed;
      p.alpha -= p.decay;

      if (p.alpha <= 0 || p.y > confettiCanvas.height + 40) {
        confettiParticles.splice(i, 1);
        continue;
      }

      confettiCtx.save();
      confettiCtx.globalAlpha = Math.max(0, p.alpha);
      confettiCtx.translate(p.x, p.y);
      confettiCtx.rotate(p.rotation);
      confettiCtx.fillStyle = p.color;

      if (p.shape === 'star') {
        confettiCtx.beginPath();
        for (let s = 0; s < 5; s++) {
          confettiCtx.lineTo(0, -p.size);
          confettiCtx.rotate(Math.PI / 5);
          confettiCtx.lineTo(0, -p.size * 0.45);
          confettiCtx.rotate(Math.PI / 5);
        }
        confettiCtx.closePath();
        confettiCtx.fill();
      } else {
        confettiCtx.fillRect(-p.size / 2, -p.size * 0.35, p.size, p.size * 0.7);
      }
      confettiCtx.restore();
    }

    if (confettiParticles.length > 0) {
      requestAnimationFrame(animateConfetti);
    } else {
      confettiRunning = false;
    }
  }

  window.lanzarMagiaNavidad = function (originX, originY, amount = 130) {
    ensureConfettiCanvas();
    const x = typeof originX === 'number' ? originX : window.innerWidth / 2;
    const y = typeof originY === 'number' ? originY : window.innerHeight * 0.48;
    const palette = ['#f5c84c', '#ffe8a3', '#e6223f', '#2ecc71', '#ffffff', '#ff9f43'];

    for (let i = 0; i < amount; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = Math.random() * 11 + 3.5;
      confettiParticles.push({
        x, y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 4.5,
        gravity: 0.22 + Math.random() * 0.1,
        size: Math.random() * 9 + 5,
        color: palette[Math.floor(Math.random() * palette.length)],
        shape: Math.random() < 0.42 ? 'star' : 'rect',
        rotation: Math.random() * Math.PI * 2,
        rotationSpeed: (Math.random() - 0.5) * 0.24,
        alpha: 1,
        decay: 0.008 + Math.random() * 0.008,
      });
    }

    if (!confettiRunning) {
      confettiRunning = true;
      animateConfetti();
    }
  };

  let audioCtx = null;

  function playChristmasChime() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      if (!audioCtx) audioCtx = new AudioCtx();
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});

      const now = audioCtx.currentTime;
      const notes = [1046.5, 1318.51, 1567.98, 2093.0]; // C6, E6, G6, C7 sparkle bells
      notes.forEach((freq, idx) => {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.085);
        gain.gain.setValueAtTime(0.0001, now + idx * 0.085);
        gain.gain.exponentialRampToValueAtTime(0.11, now + idx * 0.085 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.085 + 0.55);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now + idx * 0.085);
        osc.stop(now + idx * 0.085 + 0.58);
      });
    } catch {
      // Ignorar si el navegador restringe Web Audio
    }
  }

  window.prepararAudioSanta = function () {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        if (!audioCtx) audioCtx = new AudioCtx();
        if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
      }
      const el = document.getElementById('santa-audio');
      if (el) {
        el.muted = true;
        const p = el.play();
        if (p && typeof p.then === 'function') {
          p.then(() => {
            el.pause();
            el.currentTime = 0;
            el.muted = false;
          }).catch(() => {
            el.muted = false;
          });
        } else {
          el.muted = false;
        }
      }
    } catch {
      // Sin efecto si no está disponible
    }
  };

  window.reproducirSonidoNavidad = function () {
    playChristmasChime();
    try {
      const el = document.getElementById('santa-audio');
      if (!el) return;
      el.muted = false;
      el.volume = 1.0;
      el.currentTime = 0;
      el.play().catch(() => {});
    } catch {
      // Ignorar bloqueo de autoplay si ocurriera
    }
  };

  document.addEventListener('DOMContentLoaded', () => {
    preventMobileZoom();
    initFairyLights();
    initSnowCanvas();
  });
})();
