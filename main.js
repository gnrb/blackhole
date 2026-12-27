(function () {
  'use strict';

  const DEFAULTS = {
    mass: 1.0,
    spin: 0.25,
    doppler: 1.0,
    rotSpeed: 1.0,
    fov: 48.0,

    theta: 0.0,
    phi: 1.40,
    radius: 15.8
  };

  const LIMITS = {
    phiMin: 0.14,
    phiMax: Math.PI - 0.14,
    radiusMaxRs: 1400.0,
    minEvapMass: 0.055
  };

  const CAMERA_PRESETS = {
    deep: { theta: 0.0, phi: 1.40, radiusRs: 1050.0 },
    gargantua: { theta: 0.0, phi: 1.40, radiusRs: 15.8 },
    grazing: { theta: 0.0, phi: 1.54, radiusRs: 6.8 },
    north: { theta: 0.0, phi: 0.22, radiusRs: 22.0 }
  };

  const dom = {
    container: document.getElementById('canvas-container'),
    panel: document.getElementById('control-panel'),
    btnTogglePanel: document.getElementById('btn-toggle-panel'),
    tabButtons: document.querySelectorAll('.tab-btn'),
    tabPanelPhysics: document.getElementById('tabpanel-physics'),
    tabPanelCamera: document.getElementById('tabpanel-camera'),
    sliderMass: document.getElementById('slider-mass'),
    sliderSpin: document.getElementById('slider-spin'),
    sliderDoppler: document.getElementById('slider-doppler'),
    sliderSpeed: document.getElementById('slider-speed'),
    valueMass: document.getElementById('value-mass'),
    valueSpin: document.getElementById('value-spin'),
    valueDoppler: document.getElementById('value-doppler'),
    valueSpeed: document.getElementById('value-speed'),
    presetButtons: document.querySelectorAll('.preset-btn'),
    btnApproach: document.getElementById('btn-approach'),
    btnInfall: document.getElementById('btn-infall'),
    toggleHawking: document.getElementById('toggle-hawking'),
    btnEvaporate: document.getElementById('btn-evaporate'),
    btnFps60: document.getElementById('btn-fps-60'),
    btnFps30: document.getElementById('btn-fps-30'),
    btnAudio: document.getElementById('btn-audio'),
    btnViewZero: document.getElementById('btn-view-zero'),
    btnExitViewZero: document.getElementById('btn-exit-view-zero'),
    btnCapturePng: document.getElementById('btn-capture-png'),
    btnPause: document.getElementById('btn-pause'),
    btnReset: document.getElementById('btn-reset'),
    telemetryDistance: document.getElementById('telemetry-distance'),
    telemetryDilation: document.getElementById('telemetry-dilation'),
    telemetryHawking: document.getElementById('telemetry-hawking'),
    telemetryFps: document.getElementById('telemetry-fps'),
    eventBanner: document.getElementById('event-banner'),
    eventBannerText: document.getElementById('event-banner-text'),
    btnEventAction: document.getElementById('btn-event-action'),
    overlay: document.getElementById('status-overlay'),
    statusTitle: document.getElementById('status-title'),
    statusMessage: document.getElementById('status-message'),
    btnReload: document.getElementById('btn-reload')
  };

  const isMobile =
    /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ||
    window.innerWidth <= 768;

  const state = {
    mass: DEFAULTS.mass,
    spin: DEFAULTS.spin,
    doppler: DEFAULTS.doppler,
    rotSpeed: DEFAULTS.rotSpeed,
    isPaused: false,
    simTime: 0,
    contextLost: false,
    rafId: null,
    lastFrameMs: 0,

    quality: 1,
    maxPixelRatio: isMobile ? 1.0 : 1.5,
    currentPixelRatio: 1.0,

    targetFps: 60,
    renderAccumMs: 0,
    simAccumDt: 0,

    fpsFrameCount: 0,
    fpsAccumMs: 0,
    lowFpsStreak: 0,
    highFpsStreak: 0,

    infall: {
      phase: 'idle',
      elapsed: 0,
      beta: 0,
      collapse: 0
    },

    hawkingEnabled: false,
    hawkingLevel: 0,
    evapPhase: 'idle',
    evapFlash: 0,
    evaporatedLevel: 0,

    telemetryAccumMs: 0,
    lastTelemetryDist: '',
    lastTelemetryDil: '',
    lastTelemetryHawk: '',

    activeTab: 'physics',
    activePreset: 'gargantua',
    approach: {
      active: false,
      elapsed: 0,
      duration: 14.0,
      startRadius: 1050.0,
      endRadius: 14.0,
      startPhi: 1.42,
      endPhi: 1.40,
      startTheta: -0.32,
      endTheta: 0.0
    },
    audioEnabled: false,
    viewZero: false,
    captureFeedbackTimer: null
  };

  const cameraOrbit = {
    theta: DEFAULTS.theta,
    phi: DEFAULTS.phi,
    radius: DEFAULTS.radius,
    targetTheta: DEFAULTS.theta,
    targetPhi: DEFAULTS.phi,
    targetRadius: DEFAULTS.radius
  };

  let renderer = null;
  let scene = null;
  let camera = null;
  let material = null;
  let uniforms = null;
  let drawingBufferSize = null;

  function showStatusOverlay(title, message, allowReload) {
    dom.statusTitle.textContent = title;
    dom.statusMessage.textContent = message;
    dom.btnReload.classList.toggle('hidden', !allowReload);
    dom.overlay.classList.remove('hidden');
  }

  function hideStatusOverlay() {
    dom.overlay.classList.add('hidden');
  }

  dom.btnReload.addEventListener('click', function () {
    window.location.reload();
  });

  if (typeof window.THREE === 'undefined' || typeof window.BlackHoleShader === 'undefined') {
    showStatusOverlay(
      'No se pudo inicializar Three.js',
      'Comprueba tu conexión a internet para cargar Three.js desde el CDN y vuelve a intentarlo.',
      true
    );
    return;
  }

  function initWebGL() {
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: false,
        alpha: false,
        depth: false,
        stencil: false,
        powerPreference: 'high-performance',
        preserveDrawingBuffer: false
      });
    } catch (err) {
      showStatusOverlay(
        'WebGL no disponible',
        'Tu navegador o dispositivo gráfico no admite WebGL en este momento.',
        true
      );
      return false;
    }

    renderer.setPixelRatio(state.currentPixelRatio);
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    dom.container.appendChild(renderer.domElement);

    scene = new THREE.Scene();
    camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    drawingBufferSize = new THREE.Vector2();
    renderer.getDrawingBufferSize(drawingBufferSize);

    uniforms = {
      uResolution: { value: new THREE.Vector2(drawingBufferSize.x, drawingBufferSize.y) },
      uTime: { value: 0.0 },
      uCameraPos: { value: new THREE.Vector3(0, 2.5, 15.8) },
      uCameraTarget: { value: new THREE.Vector3(0, 0, 0) },
      uFov: { value: DEFAULTS.fov },
      uMass: { value: state.mass },
      uSpin: { value: state.spin },
      uDoppler: { value: state.doppler },
      uRotSpeed: { value: state.rotSpeed },
      uQuality: { value: state.quality },

      uInfallBeta: { value: 0.0 },
      uInfallDir: { value: new THREE.Vector3(0, 0, -1) },
      uCollapse: { value: 0.0 },
      uHawking: { value: 0.0 },
      uEvapFlash: { value: 0.0 },
      uEvaporated: { value: 0.0 }
    };

    material = new THREE.ShaderMaterial({
      vertexShader: window.BlackHoleShader.vertexShader,
      fragmentShader: window.BlackHoleShader.fragmentShader,
      uniforms: uniforms,
      depthWrite: false,
      depthTest: false
    });

    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
    quad.frustumCulled = false;
    scene.add(quad);

    renderer.domElement.addEventListener('webglcontextlost', handleContextLost, false);
    renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored, false);

    return true;
  }

  function updateViewportSize() {
    if (!renderer || !uniforms || state.contextLost) {
      return;
    }
    const width = Math.max(1, window.innerWidth);
    const height = Math.max(1, window.innerHeight);

    renderer.setPixelRatio(state.currentPixelRatio);
    renderer.setSize(width, height, false);
    renderer.getDrawingBufferSize(drawingBufferSize);
    uniforms.uResolution.value.set(drawingBufferSize.x, drawingBufferSize.y);
  }

  function handleContextLost(event) {
    event.preventDefault();
    state.contextLost = true;
    if (state.rafId !== null) {
      cancelAnimationFrame(state.rafId);
      state.rafId = null;
    }
    showStatusOverlay(
      'Contexto WebGL perdido',
      'El controlador gráfico liberó el contexto. Esperando restauración automática...',
      true
    );
  }

  function handleContextRestored() {
    state.contextLost = false;
    hideStatusOverlay();
    if (material) {
      material.needsUpdate = true;
    }
    applyUniformsFromState();
    updateViewportSize();
    state.lastFrameMs = performance.now();
    startLoop();
  }

  window.addEventListener('resize', updateViewportSize);

  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) {

      state.lastFrameMs = performance.now();
      state.fpsFrameCount = 0;
      state.fpsAccumMs = 0;
      state.renderAccumMs = 0;
      state.simAccumDt = 0;
    }
    updateAudio();
  });

  function getMinSafeRadius() {

    return Math.max(5.0, state.mass * 4.5);
  }

  function getMaxSafeRadius() {

    return LIMITS.radiusMaxRs * Math.max(state.mass, 0.55);
  }

  function shortestAngleTarget(current, desired) {
    const twoPi = Math.PI * 2.0;
    let diff = (((desired - current) % twoPi) + twoPi) % twoPi;
    if (diff > Math.PI) {
      diff -= twoPi;
    }
    return current + diff;
  }

  function clampCameraTargets() {
    cameraOrbit.targetPhi = Math.max(
      LIMITS.phiMin,
      Math.min(LIMITS.phiMax, cameraOrbit.targetPhi)
    );
    if (state.infall.phase === 'idle') {
      cameraOrbit.targetRadius = Math.max(
        getMinSafeRadius(),
        Math.min(getMaxSafeRadius(), cameraOrbit.targetRadius)
      );
    }
  }

  function cancelApproach() {
    if (!state.approach.active) {
      return;
    }
    state.approach.active = false;
    cameraOrbit.targetTheta = cameraOrbit.theta;
    cameraOrbit.targetPhi = cameraOrbit.phi;
    cameraOrbit.targetRadius = cameraOrbit.radius;
    clampCameraTargets();
    syncUIFromState();
  }

  function applyCameraPreset(presetKey) {
    const preset = CAMERA_PRESETS[presetKey];
    if (!preset) {
      return;
    }

    cancelApproach();

    if (state.infall.phase !== 'idle') {
      state.infall.phase = 'idle';
      state.infall.elapsed = 0;
      state.infall.collapse = 0;
      if (cameraOrbit.radius < state.mass * 1.45) {
        cameraOrbit.radius = Math.max(state.mass * 1.8, 2.5);
      }
    }

    const refMass = Math.max(state.mass, 0.55);
    cameraOrbit.targetTheta = shortestAngleTarget(cameraOrbit.theta, preset.theta);
    cameraOrbit.targetPhi = preset.phi;
    cameraOrbit.targetRadius = preset.radiusRs * refMass;
    clampCameraTargets();

    state.activePreset = presetKey;
    applyUniformsFromState();
    syncUIFromState();
    updateTelemetry(true);
  }

  function startApproach() {
    if (state.evapPhase === 'evaporated') {
      restoreFromEvaporation();
    }
    if (state.infall.phase !== 'idle') {
      state.infall.phase = 'idle';
      state.infall.elapsed = 0;
      state.infall.beta = 0;
      state.infall.collapse = 0;
    }

    const refMass = Math.max(state.mass, 0.55);
    const maxR = getMaxSafeRadius();
    const startR = Math.min(maxR, Math.max(getMinSafeRadius(), 1050.0 * refMass));
    const endR = Math.min(maxR, Math.max(getMinSafeRadius(), 14.0 * refMass));

    state.approach.active = true;
    state.approach.elapsed = 0;
    state.approach.startRadius = startR;
    state.approach.endRadius = endR;
    state.approach.startPhi = 1.42;
    state.approach.endPhi = 1.40;
    state.approach.startTheta = -0.32;
    state.approach.endTheta = 0.0;

    cameraOrbit.radius = startR;
    cameraOrbit.targetRadius = startR;
    cameraOrbit.phi = state.approach.startPhi;
    cameraOrbit.targetPhi = state.approach.startPhi;
    cameraOrbit.theta = state.approach.startTheta;
    cameraOrbit.targetTheta = state.approach.startTheta;

    state.activePreset = null;
    state.isPaused = false;
    applyUniformsFromState();
    syncUIFromState();
    updateTelemetry(true);
  }

  function initCameraControls() {
    const el = dom.container;
    const activePointers = new Map();
    let lastPinchDist = 0;

    function getPinchDistance() {
      const pts = Array.from(activePointers.values());
      if (pts.length < 2) return 0;
      const dx = pts[0].x - pts[1].x;
      const dy = pts[0].y - pts[1].y;
      return Math.hypot(dx, dy);
    }

    el.addEventListener('pointerdown', function (e) {

      if (e.pointerType === 'mouse' && e.button !== 0) return;

      el.setPointerCapture(e.pointerId);
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (activePointers.size === 1) {
        el.classList.add('is-dragging');
      } else if (activePointers.size === 2) {
        lastPinchDist = getPinchDistance();
      }
    });

    el.addEventListener('pointermove', function (e) {
      if (!activePointers.has(e.pointerId)) return;

      const prev = activePointers.get(e.pointerId);
      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (activePointers.size === 1) {
        if (Math.abs(dx) + Math.abs(dy) > 1.2) {
          cancelApproach();
          if (state.activePreset !== null) {
            state.activePreset = null;
            syncPresetButtons();
          }
        }

        const sensitivity = e.pointerType === 'touch' ? 0.0068 : 0.0052;
        cameraOrbit.targetTheta -= dx * sensitivity;
        cameraOrbit.targetPhi -= dy * sensitivity;
        clampCameraTargets();
      } else if (activePointers.size === 2) {

        const dist = getPinchDistance();
        if (state.infall.phase === 'idle' && lastPinchDist > 0 && dist > 0) {
          cancelApproach();
          if (state.activePreset !== null) {
            state.activePreset = null;
            syncPresetButtons();
          }
          const logSpan = Math.log(LIMITS.radiusMaxRs / 5.0);
          const rRatio = Math.max(1.0, cameraOrbit.targetRadius / getMinSafeRadius());
          const logNorm = Math.max(0.0, Math.min(1.0, Math.log(rRatio) / logSpan));
          const distBoost = 1.0 + 0.45 * logNorm;
          const zoomRatio = Math.pow(lastPinchDist / dist, 1.15 * distBoost);
          cameraOrbit.targetRadius *= zoomRatio;
          clampCameraTargets();
        }
        lastPinchDist = dist;
      }
    });

    function releasePointer(e) {
      activePointers.delete(e.pointerId);
      if (activePointers.size < 2) {
        lastPinchDist = 0;
      }
      if (activePointers.size === 0) {
        el.classList.remove('is-dragging');
      }
    }

    el.addEventListener('pointerup', releasePointer);
    el.addEventListener('pointercancel', releasePointer);

    el.addEventListener(
      'wheel',
      function (e) {
        e.preventDefault();
        if (state.infall.phase !== 'idle') {
          return;
        }
        cancelApproach();
        if (state.activePreset !== null) {
          state.activePreset = null;
          syncPresetButtons();
        }
        const logSpan = Math.log(LIMITS.radiusMaxRs / 5.0);
        const rRatio = Math.max(1.0, cameraOrbit.targetRadius / getMinSafeRadius());
        const logNorm = Math.max(0.0, Math.min(1.0, Math.log(rRatio) / logSpan));
        const distBoost = 1.0 + 0.55 * logNorm;
        const clampedDelta = Math.sign(e.deltaY) * Math.min(Math.abs(e.deltaY), 140);
        const zoomFactor = Math.exp(clampedDelta * 0.0022 * distBoost);
        cameraOrbit.targetRadius *= zoomFactor;
        clampCameraTargets();
      },
      { passive: false }
    );
  }

  function updateCamera(dt) {
    if (state.approach.active && state.infall.phase === 'idle') {
      if (!state.isPaused) {
        state.approach.elapsed += dt;
      }
      const t = Math.min(1.0, state.approach.elapsed / state.approach.duration);

      const u = t * t * t * (t * (t * 6.0 - 15.0) + 10.0);

      const logStart = Math.log(Math.max(state.approach.startRadius, 1.0));
      const logEnd = Math.log(Math.max(state.approach.endRadius, 1.0));
      cameraOrbit.radius = Math.exp(logStart + (logEnd - logStart) * u);
      cameraOrbit.phi = state.approach.startPhi + (state.approach.endPhi - state.approach.startPhi) * u;
      cameraOrbit.theta =
        state.approach.startTheta + (state.approach.endTheta - state.approach.startTheta) * u;

      cameraOrbit.targetRadius = cameraOrbit.radius;
      cameraOrbit.targetPhi = cameraOrbit.phi;
      cameraOrbit.targetTheta = cameraOrbit.theta;

      if (t >= 1.0) {
        state.approach.active = false;
        syncUIFromState();
      }
    } else {

      const smooth = 1.0 - Math.exp(-8.5 * dt);
      cameraOrbit.theta += (cameraOrbit.targetTheta - cameraOrbit.theta) * smooth;
      cameraOrbit.phi += (cameraOrbit.targetPhi - cameraOrbit.phi) * smooth;

      if (state.infall.phase === 'idle') {

        const smoothR = 1.0 - Math.exp(-6.5 * dt);
        const logCur = Math.log(Math.max(cameraOrbit.radius, 0.5));
        const logTgt = Math.log(Math.max(cameraOrbit.targetRadius, 0.5));
        cameraOrbit.radius = Math.exp(logCur + (logTgt - logCur) * smoothR);
      }
    }

    const effectiveR = Math.max(cameraOrbit.radius, 0.02);
    const sinPhi = Math.sin(cameraOrbit.phi);
    const cosPhi = Math.cos(cameraOrbit.phi);
    const x = effectiveR * sinPhi * Math.sin(cameraOrbit.theta);
    const y = effectiveR * cosPhi;
    const z = effectiveR * sinPhi * Math.cos(cameraOrbit.theta);

    uniforms.uCameraPos.value.set(x, y, z);

    const invLen = 1.0 / effectiveR;
    uniforms.uInfallDir.value.set(-x * invLen, -y * invLen, -z * invLen);
  }

  function startInfall() {
    cancelApproach();
    state.activePreset = null;
    if (state.evapPhase === 'evaporated') {
      restoreFromEvaporation();
    }
    state.infall.phase = 'falling';
    state.infall.elapsed = 0;
    state.infall.collapse = 0;
    state.isPaused = false;
    syncUIFromState();
  }

  function escapeFromHorizon() {
    const safeR = Math.max(DEFAULTS.radius, getMinSafeRadius() + 4.0);
    state.infall.phase = 'idle';
    state.infall.elapsed = 0;
    state.infall.collapse = 0;

    if (cameraOrbit.radius < state.mass * 1.45) {
      cameraOrbit.radius = Math.max(state.mass * 1.65, 2.2);
    }
    cameraOrbit.targetRadius = safeR;
    clampCameraTargets();
    applyUniformsFromState();
    syncUIFromState();
  }

  function updateInfall(dt) {
    const rs = Math.max(state.mass, LIMITS.minEvapMass);

    if (state.infall.phase === 'falling') {
      if (!state.isPaused) {
        state.infall.elapsed += dt;

        const startRamp = 1.0 - Math.exp(-state.infall.elapsed * 1.35);
        const radialSpeed =
          (0.55 + 3.25 * Math.sqrt(rs / Math.max(cameraOrbit.radius, rs * 0.5))) * startRamp;

        cameraOrbit.radius = Math.max(rs, cameraOrbit.radius - radialSpeed * dt);
        cameraOrbit.targetRadius = cameraOrbit.radius;

        const betaRamp = Math.min(1.0, state.infall.elapsed / 1.35);
        const targetBeta = Math.min(0.95, Math.sqrt(rs / Math.max(cameraOrbit.radius, rs)) * betaRamp);
        state.infall.beta += (targetBeta - state.infall.beta) * (1.0 - Math.exp(-5.0 * dt));

        if (cameraOrbit.radius <= rs * 1.002) {
          cameraOrbit.radius = rs;
          cameraOrbit.targetRadius = rs;
          state.infall.phase = 'crossed';
          state.infall.collapse = 0.0;
          syncUIFromState();
          updateTelemetry(true);
        }
      }
    } else if (state.infall.phase === 'crossed') {
      if (!state.isPaused) {

        state.infall.collapse = Math.min(1.0, state.infall.collapse + dt / 3.6);
        state.infall.beta = Math.min(0.96, state.infall.beta + dt * 0.25);
        cameraOrbit.radius = Math.max(0.0, rs * (1.0 - state.infall.collapse));
        cameraOrbit.targetRadius = cameraOrbit.radius;
      }
    } else {

      if (state.infall.beta > 0.0005) {
        state.infall.beta *= Math.exp(-5.5 * dt);
        if (state.infall.beta < 0.001) {
          state.infall.beta = 0.0;
        }
      }
      state.infall.collapse = 0.0;
    }

    uniforms.uInfallBeta.value = state.infall.beta;
    uniforms.uCollapse.value = state.infall.collapse;
  }

  function startEvaporation() {
    if (state.infall.phase === 'crossed') {
      escapeFromHorizon();
    }
    state.hawkingEnabled = true;
    state.evapPhase = 'evaporating';
    state.evaporatedLevel = 0.0;
    state.evapFlash = 0.0;
    state.isPaused = false;
    syncUIFromState();
  }

  function stopEvaporation() {
    state.evapPhase = 'idle';
    syncUIFromState();
  }

  function restoreFromEvaporation() {
    state.mass = DEFAULTS.mass;
    state.evapPhase = 'idle';
    state.evaporatedLevel = 0.0;
    state.evapFlash = 0.0;
    clampCameraTargets();
    applyUniformsFromState();
    syncUIFromState();
    updateTelemetry(true);
  }

  function updateEvaporation(dt) {

    const targetHawking = state.hawkingEnabled ? 1.0 : 0.0;
    state.hawkingLevel += (targetHawking - state.hawkingLevel) * (1.0 - Math.exp(-7.0 * dt));
    if (Math.abs(targetHawking - state.hawkingLevel) < 0.001) {
      state.hawkingLevel = targetHawking;
    }

    if (state.evapPhase === 'evaporating' && !state.isPaused) {

      const mSafe = Math.max(state.mass, 0.16);
      const lossRate = 0.032 + 0.014 / (mSafe * mSafe);
      state.mass = Math.max(LIMITS.minEvapMass, state.mass - lossRate * dt);

      const sliderClamped = Math.max(parseFloat(dom.sliderMass.min), Math.min(parseFloat(dom.sliderMass.max), state.mass));
      dom.sliderMass.value = sliderClamped.toFixed(2);
      dom.valueMass.innerHTML = state.mass.toFixed(2) + ' r<sub>s</sub>';

      if (state.mass <= LIMITS.minEvapMass + 0.002) {

        state.mass = LIMITS.minEvapMass;
        state.evapPhase = 'evaporated';
        state.evapFlash = 1.0;
        state.evaporatedLevel = 1.0;
        if (window.CosmicAudio) {
          window.CosmicAudio.triggerEvapFlash();
        }
        if (state.infall.phase !== 'idle') {
          escapeFromHorizon();
        }
        syncUIFromState();
        updateTelemetry(true);
      }
    }

    if (state.evapFlash > 0.0005 && !state.isPaused) {
      state.evapFlash *= Math.exp(-1.45 * dt);
      if (state.evapFlash < 0.001) {
        state.evapFlash = 0.0;
      }
    }

    uniforms.uMass.value = state.mass;
    uniforms.uHawking.value = state.hawkingLevel;
    uniforms.uEvapFlash.value = state.evapFlash;
    uniforms.uEvaporated.value = state.evaporatedLevel;
  }

  function updateTelemetry(force) {
    let distHtml;
    let dilText;
    let dilExtreme = false;
    let hawkHtml;
    let hawkExtreme = false;

    if (state.evapPhase === 'evaporated') {
      distHtml = '—';
      dilText = '1.000×';
      hawkHtml = state.evapFlash > 0.04 ? '∞ (destello)' : '0.00 T<sub>0</sub>';
      hawkExtreme = state.evapFlash > 0.04;
    } else {
      const rs = Math.max(state.mass, LIMITS.minEvapMass);
      const r = Math.max(0.0, cameraOrbit.radius);
      const distRs = r / rs;
      distHtml = distRs.toFixed(2) + ' r<sub>s</sub>';

      if (state.infall.phase === 'crossed' || r <= rs * 1.0005) {
        dilText = '∞';
        dilExtreme = true;
      } else {
        const factor = 1.0 / Math.sqrt(Math.max(1.0 - rs / r, 1e-6));
        if (factor >= 100.0) {
          dilText = factor.toFixed(1) + '×';
        } else if (factor >= 10.0) {
          dilText = factor.toFixed(2) + '×';
        } else {
          dilText = factor.toFixed(3) + '×';
        }
        dilExtreme = factor >= 2.0;
      }

      const tempRel = DEFAULTS.mass / rs;
      hawkHtml = (tempRel >= 10.0 ? tempRel.toFixed(1) : tempRel.toFixed(2)) + ' T<sub>0</sub>';
      hawkExtreme = tempRel >= 4.0;
    }

    if (force || distHtml !== state.lastTelemetryDist) {
      dom.telemetryDistance.innerHTML = distHtml;
      state.lastTelemetryDist = distHtml;
    }

    if (force || dilText !== state.lastTelemetryDil) {
      dom.telemetryDilation.textContent = dilText;
      state.lastTelemetryDil = dilText;
    }
    dom.telemetryDilation.classList.toggle('is-active', dilExtreme);

    if (force || hawkHtml !== state.lastTelemetryHawk) {
      dom.telemetryHawking.innerHTML = hawkHtml;
      state.lastTelemetryHawk = hawkHtml;
    }
    dom.telemetryHawking.classList.toggle('is-active', state.hawkingEnabled || hawkExtreme);
  }

  function syncEventBanner() {
    if (state.infall.phase === 'crossed') {
      dom.eventBannerText.textContent = 'Horizonte cruzado · Colapso hacia la singularidad';
      dom.btnEventAction.textContent = 'Escapar del horizonte';
      dom.eventBanner.classList.remove('hidden');
    } else if (state.evapPhase === 'evaporated') {
      dom.eventBannerText.textContent = 'Agujero negro evaporado';
      dom.btnEventAction.textContent = 'Restaurar agujero negro';
      dom.eventBanner.classList.remove('hidden');
    } else {
      dom.eventBanner.classList.add('hidden');
    }
  }

  function syncUIFromState() {
    const sliderMassVal = Math.max(
      parseFloat(dom.sliderMass.min),
      Math.min(parseFloat(dom.sliderMass.max), state.mass)
    );
    dom.sliderMass.value = sliderMassVal.toFixed(2);
    dom.valueMass.innerHTML =
      state.evapPhase === 'evaporated' ? '0.00 r<sub>s</sub>' : state.mass.toFixed(2) + ' r<sub>s</sub>';

    dom.sliderSpin.value = state.spin.toFixed(2);
    const spinSign = state.spin > 0.005 ? '+' : '';
    dom.valueSpin.textContent = spinSign + state.spin.toFixed(2);

    dom.sliderDoppler.value = state.doppler.toFixed(2);
    dom.valueDoppler.textContent = state.doppler.toFixed(2) + '×';

    dom.sliderSpeed.value = state.rotSpeed.toFixed(2);
    dom.valueSpeed.textContent = state.rotSpeed.toFixed(2) + '×';

    const isInfalling = state.infall.phase !== 'idle';
    dom.btnInfall.textContent = isInfalling ? 'Escapar' : 'Caer al horizonte';
    dom.btnInfall.setAttribute('aria-pressed', String(isInfalling));
    dom.btnInfall.classList.toggle('is-active', isInfalling);

    dom.toggleHawking.checked = state.hawkingEnabled;
    if (state.evapPhase === 'evaporating') {
      dom.btnEvaporate.textContent = 'Detener evaporación';
      dom.btnEvaporate.setAttribute('aria-pressed', 'true');
      dom.btnEvaporate.classList.add('is-active');
    } else if (state.evapPhase === 'evaporated') {
      dom.btnEvaporate.textContent = 'Restaurar masa';
      dom.btnEvaporate.setAttribute('aria-pressed', 'false');
      dom.btnEvaporate.classList.remove('is-active');
    } else {
      dom.btnEvaporate.textContent = 'Evaporar';
      dom.btnEvaporate.setAttribute('aria-pressed', 'false');
      dom.btnEvaporate.classList.remove('is-active');
    }

    const isEco30 = state.targetFps === 30;
    dom.btnFps60.classList.toggle('is-active', !isEco30);
    dom.btnFps60.setAttribute('aria-pressed', String(!isEco30));
    dom.btnFps30.classList.toggle('is-active', isEco30);
    dom.btnFps30.setAttribute('aria-pressed', String(isEco30));

    syncPresetButtons();
    dom.btnApproach.textContent = state.approach.active ? 'Cancelar acercamiento' : 'Acercamiento';
    dom.btnApproach.setAttribute('aria-pressed', String(state.approach.active));
    dom.btnApproach.classList.toggle('is-active', state.approach.active);

    dom.btnAudio.textContent = state.audioEnabled ? 'Audio: ON' : 'Audio: OFF';
    dom.btnAudio.setAttribute('aria-pressed', String(state.audioEnabled));
    dom.btnAudio.classList.toggle('is-active', state.audioEnabled);

    dom.btnViewZero.setAttribute('aria-pressed', String(state.viewZero));
    dom.btnViewZero.classList.toggle('is-active', state.viewZero);

    dom.btnPause.textContent = state.isPaused ? 'Reanudar' : 'Pausa';
    dom.btnPause.setAttribute('aria-pressed', String(state.isPaused));
    dom.btnPause.classList.toggle('is-active', state.isPaused);

    syncEventBanner();
  }

  function syncPresetButtons() {
    if (!dom.presetButtons) return;
    dom.presetButtons.forEach(function (btn) {
      const isMatch = btn.dataset.preset === state.activePreset;
      btn.classList.toggle('is-active', isMatch);
      btn.setAttribute('aria-pressed', String(isMatch));
    });
  }

  function updateAudio() {
    if (!window.CosmicAudio || !state.audioEnabled) {
      return;
    }
    const rs = Math.max(state.mass, LIMITS.minEvapMass);
    window.CosmicAudio.update({
      distRs: Math.max(0.5, cameraOrbit.radius / rs),
      infallPhase: state.infall.phase,
      infallBeta: state.infall.beta,
      collapse: state.infall.collapse,
      hawkingLevel: state.hawkingLevel,
      spin: state.spin,
      isEvaporated: state.evapPhase === 'evaporated',
      isPaused: state.isPaused,
      isHidden: document.hidden
    });
  }

  function setViewZero(enabled) {
    state.viewZero = Boolean(enabled);
    document.body.classList.toggle('view-zero', state.viewZero);
    dom.btnViewZero.setAttribute('aria-pressed', String(state.viewZero));
    dom.btnViewZero.classList.toggle('is-active', state.viewZero);
  }

  function capturePngScreenshot() {
    if (!renderer || !scene || !camera || state.contextLost) {
      return;
    }

    try {

      renderer.render(scene, camera);
      const dataUrl = renderer.domElement.toDataURL('image/png');

      const now = new Date();
      const pad = function (n) {
        return String(n).padStart(2, '0');
      };
      const stamp =
        now.getFullYear() +
        pad(now.getMonth() + 1) +
        pad(now.getDate()) +
        '-' +
        pad(now.getHours()) +
        pad(now.getMinutes()) +
        pad(now.getSeconds());

      const link = document.createElement('a');
      link.href = dataUrl;
      link.download = 'hn-221512-' + stamp + '.png';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      if (state.captureFeedbackTimer) {
        clearTimeout(state.captureFeedbackTimer);
      }
      dom.btnCapturePng.textContent = 'PNG ✓';
      dom.btnCapturePng.classList.add('is-active');
      state.captureFeedbackTimer = setTimeout(function () {
        dom.btnCapturePng.textContent = 'PNG';
        dom.btnCapturePng.classList.remove('is-active');
        state.captureFeedbackTimer = null;
      }, 1300);
    } catch (err) {

    }
  }

  function applyUniformsFromState() {
    if (!uniforms) return;
    uniforms.uMass.value = state.mass;
    uniforms.uSpin.value = state.spin;
    uniforms.uDoppler.value = state.doppler;
    uniforms.uRotSpeed.value = state.rotSpeed;
    uniforms.uQuality.value = state.quality;
    uniforms.uInfallBeta.value = state.infall.beta;
    uniforms.uCollapse.value = state.infall.collapse;
    uniforms.uHawking.value = state.hawkingLevel;
    uniforms.uEvapFlash.value = state.evapFlash;
    uniforms.uEvaporated.value = state.evaporatedLevel;
  }

  function setPanelCollapsed(collapsed) {
    dom.panel.classList.toggle('collapsed', collapsed);
    dom.btnTogglePanel.setAttribute('aria-expanded', String(!collapsed));
  }

  function setActiveTab(tabName) {
    const nextTab = tabName === 'camera' ? 'camera' : 'physics';
    state.activeTab = nextTab;

    dom.tabButtons.forEach(function (btn) {
      const isSelected = btn.dataset.tab === nextTab;
      btn.classList.toggle('is-active', isSelected);
      btn.setAttribute('aria-selected', String(isSelected));
    });

    if (dom.tabPanelPhysics) {
      dom.tabPanelPhysics.hidden = nextTab !== 'physics';
    }
    if (dom.tabPanelCamera) {
      dom.tabPanelCamera.hidden = nextTab !== 'camera';
    }

    if (dom.panel.classList.contains('collapsed')) {
      setPanelCollapsed(false);
    }
  }

  function setTargetFps(fps) {
    state.targetFps = fps === 30 ? 30 : 60;
    state.renderAccumMs = 0;
    state.simAccumDt = 0;
    state.fpsFrameCount = 0;
    state.fpsAccumMs = 0;
    state.lowFpsStreak = 0;
    state.highFpsStreak = 0;
    syncUIFromState();
  }

  function initUI() {

    if (window.innerWidth <= 640) {
      setPanelCollapsed(true);
    }

    dom.btnTogglePanel.addEventListener('click', function () {
      const nextCollapsed = !dom.panel.classList.contains('collapsed');
      setPanelCollapsed(nextCollapsed);
    });

    dom.tabButtons.forEach(function (btn) {
      btn.addEventListener('click', function () {
        setActiveTab(btn.dataset.tab);
      });
    });

    dom.sliderMass.addEventListener('input', function (e) {
      state.mass = parseFloat(e.target.value);
      if (state.evapPhase !== 'idle') {
        state.evapPhase = 'idle';
        state.evaporatedLevel = 0.0;
        state.evapFlash = 0.0;
      }
      clampCameraTargets();
      applyUniformsFromState();
      syncUIFromState();
      updateTelemetry(true);
    });

    dom.sliderSpin.addEventListener('input', function (e) {
      state.spin = parseFloat(e.target.value);
      applyUniformsFromState();
      syncUIFromState();
    });

    dom.sliderDoppler.addEventListener('input', function (e) {
      state.doppler = parseFloat(e.target.value);
      applyUniformsFromState();
      syncUIFromState();
    });

    dom.sliderSpeed.addEventListener('input', function (e) {
      state.rotSpeed = parseFloat(e.target.value);
      applyUniformsFromState();
      syncUIFromState();
    });

    dom.presetButtons.forEach(function (btn) {
      btn.addEventListener('click', function () {
        applyCameraPreset(btn.dataset.preset);
      });
    });

    dom.btnApproach.addEventListener('click', function () {
      if (state.approach.active) {
        cancelApproach();
      } else {
        startApproach();
      }
    });

    dom.btnInfall.addEventListener('click', function () {
      if (state.infall.phase === 'idle') {
        startInfall();
      } else {
        escapeFromHorizon();
      }
    });

    dom.toggleHawking.addEventListener('change', function (e) {
      state.hawkingEnabled = Boolean(e.target.checked);
      syncUIFromState();
      updateTelemetry(true);
    });

    dom.btnEvaporate.addEventListener('click', function () {
      if (state.evapPhase === 'idle') {
        startEvaporation();
      } else if (state.evapPhase === 'evaporating') {
        stopEvaporation();
      } else {
        restoreFromEvaporation();
      }
    });

    dom.btnEventAction.addEventListener('click', function () {
      if (state.infall.phase === 'crossed') {
        escapeFromHorizon();
      } else if (state.evapPhase === 'evaporated') {
        restoreFromEvaporation();
      }
    });

    dom.btnFps60.addEventListener('click', function () {
      setTargetFps(60);
    });
    dom.btnFps30.addEventListener('click', function () {
      setTargetFps(30);
    });

    if (!window.CosmicAudio || !window.CosmicAudio.isSupported()) {
      dom.btnAudio.disabled = true;
      dom.btnAudio.textContent = 'Audio no disponible';
    } else {
      dom.btnAudio.addEventListener('click', function () {
        state.audioEnabled = window.CosmicAudio.toggle();
        syncUIFromState();
        updateAudio();
      });
    }

    dom.btnViewZero.addEventListener('click', function () {
      setViewZero(!state.viewZero);
    });
    dom.btnExitViewZero.addEventListener('click', function () {
      setViewZero(false);
    });

    dom.btnCapturePng.addEventListener('click', capturePngScreenshot);

    dom.btnPause.addEventListener('click', function () {
      state.isPaused = !state.isPaused;
      syncUIFromState();
      updateAudio();
    });

    dom.btnReset.addEventListener('click', function () {
      cancelApproach();
      state.mass = DEFAULTS.mass;
      state.spin = DEFAULTS.spin;
      state.doppler = DEFAULTS.doppler;
      state.rotSpeed = DEFAULTS.rotSpeed;
      state.isPaused = false;

      state.infall.phase = 'idle';
      state.infall.elapsed = 0;
      state.infall.beta = 0;
      state.infall.collapse = 0;

      state.hawkingEnabled = false;
      state.hawkingLevel = 0;
      state.evapPhase = 'idle';
      state.evapFlash = 0;
      state.evaporatedLevel = 0;

      state.activePreset = 'gargantua';
      cameraOrbit.targetTheta = shortestAngleTarget(cameraOrbit.theta, DEFAULTS.theta);
      cameraOrbit.targetPhi = DEFAULTS.phi;
      cameraOrbit.targetRadius = DEFAULTS.radius;
      if (cameraOrbit.radius < DEFAULTS.mass * 2.0) {
        cameraOrbit.radius = DEFAULTS.radius * 0.65;
      }

      applyUniformsFromState();
      syncUIFromState();
      updateTelemetry(true);
      updateAudio();
    });

    window.addEventListener('keydown', function (e) {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        state.isPaused = !state.isPaused;
        syncUIFromState();
        updateAudio();
      } else if (e.key === 'r' || e.key === 'R') {
        dom.btnReset.click();
      } else if (e.key === 'h' || e.key === 'H') {
        e.preventDefault();
        setViewZero(!state.viewZero);
      }
    });

    syncUIFromState();
    updateTelemetry(true);
  }

  function monitorPerformance(dtMs) {
    state.fpsFrameCount += 1;
    state.fpsAccumMs += dtMs;

    if (state.fpsAccumMs < 1100) {
      return;
    }

    const fps = Math.round((state.fpsFrameCount * 1000) / state.fpsAccumMs);
    const modeTag = state.targetFps === 30 ? ' ECO' : '';
    if (dom.telemetryFps) {
      dom.telemetryFps.textContent = fps + ' FPS' + modeTag;
    }

    const minTargetFps = state.targetFps === 30 ? 22 : isMobile ? 32 : 44;
    const maxTargetFps = state.targetFps === 30 ? 28 : isMobile ? 52 : 57;

    if (fps < minTargetFps) {
      state.lowFpsStreak += 1;
      state.highFpsStreak = 0;

      if (state.lowFpsStreak >= 2) {
        state.lowFpsStreak = 0;
        const minDpr = isMobile ? 0.65 : 0.85;
        if (state.currentPixelRatio > minDpr + 0.05) {
          state.currentPixelRatio = Math.max(minDpr, state.currentPixelRatio - 0.2);
          updateViewportSize();
        } else if (state.quality > 0) {
          state.quality -= 1;
          uniforms.uQuality.value = state.quality;
        }
      }
    } else if (fps >= maxTargetFps) {
      state.highFpsStreak += 1;
      state.lowFpsStreak = 0;

      if (state.highFpsStreak >= 3) {
        state.highFpsStreak = 0;
        const targetQuality = isMobile ? 1 : 2;
        const capDpr = Math.min(window.devicePixelRatio || 1, state.maxPixelRatio);

        if (state.quality < targetQuality) {
          state.quality += 1;
          uniforms.uQuality.value = state.quality;
        } else if (state.currentPixelRatio < capDpr - 0.05) {
          state.currentPixelRatio = Math.min(capDpr, state.currentPixelRatio + 0.15);
          updateViewportSize();
        }
      }
    } else {
      state.lowFpsStreak = 0;
      state.highFpsStreak = 0;
    }

    state.fpsFrameCount = 0;
    state.fpsAccumMs = 0;
  }

  function stepAndRender(stepDt, frameDtMs) {
    if (!state.isPaused) {
      state.simTime += stepDt;
      uniforms.uTime.value = state.simTime;
    }

    updateInfall(stepDt);
    updateEvaporation(stepDt);
    updateCamera(stepDt);
    updateAudio();
    renderer.render(scene, camera);

    state.telemetryAccumMs += frameDtMs;
    if (state.telemetryAccumMs >= 65) {
      state.telemetryAccumMs = 0;
      updateTelemetry(false);
    }

    if (!document.hidden && frameDtMs > 0 && frameDtMs < 500) {
      monitorPerformance(frameDtMs);
    }
  }

  function animate(nowMs) {
    if (state.contextLost) {
      return;
    }

    state.rafId = requestAnimationFrame(animate);

    const rawDtMs = nowMs - state.lastFrameMs;
    state.lastFrameMs = nowMs;

    const clampedDt = Math.min(Math.max(rawDtMs / 1000, 0.001), 0.1);

    if (state.targetFps === 30) {

      const safeRawMs = Math.min(Math.max(rawDtMs, 0), 120);
      state.renderAccumMs += safeRawMs;
      state.simAccumDt += clampedDt;

      const targetIntervalMs = 1000 / 30 - 1.5;
      if (state.renderAccumMs < targetIntervalMs) {
        return;
      }

      const frameDtMs = state.renderAccumMs;
      const stepDt = Math.min(state.simAccumDt, 0.1);
      state.renderAccumMs = Math.max(0, Math.min(state.renderAccumMs - 1000 / 30, 16.0));
      state.simAccumDt = 0;

      stepAndRender(stepDt, frameDtMs);
    } else {
      stepAndRender(clampedDt, rawDtMs);
    }
  }

  function startLoop() {
    if (state.rafId !== null) {
      cancelAnimationFrame(state.rafId);
    }
    state.lastFrameMs = performance.now();
    state.renderAccumMs = 0;
    state.simAccumDt = 0;
    state.rafId = requestAnimationFrame(animate);
  }

  if (initWebGL()) {
    initCameraControls();
    initUI();
    updateViewportSize();
    startLoop();
  }
})();
