(function (global) {
  'use strict';

  const CONFIG = {

    masterVolume: 0.52,
    fadeInTime: 0.45,
    fadeOutTime: 0.30,
    paramTau: 0.18,

    drone: {
      baseFreq: 40.0,
      osc1Gain: 0.54,
      osc2Ratio: 1.498,
      osc2Detune: -7.5,
      osc2Gain: 0.24,
      osc3Ratio: 0.749,
      osc3Detune: 6.0,
      osc3Gain: 0.16,
      filterMinHz: 68.0,
      filterMaxHz: 235.0,
      filterQ: 2.1,
      lfoRateHz: 0.072,
      lfoDepthHz: 24.0
    },

    wind: {
      bufferDurationSec: 4.0,
      filterMinHz: 115.0,
      filterMaxHz: 540.0,
      filterQ: 1.05,
      lfoRateHz: 0.052,
      lfoDepthHz: 58.0,
      gainMin: 0.035,
      gainMax: 0.22
    },

    infall: {
      subBaseFreq: 31.0,
      subPeakFreq: 52.0,
      subCollapseFreq: 24.0,
      maxGain: 0.44
    },

    distance: {
      midRadiusRs: 26.0,
      falloffExp: 1.38,
      deepFloor: 0.06
    },

    evapFlash: {
      durationSec: 2.9,
      subPeakGain: 0.46,
      shimmerPeakGain: 0.24
    }
  };

  let ctx = null;
  let enabled = false;
  let initialized = false;
  let noiseBuffer = null;

  const nodes = {
    compressor: null,
    masterGain: null,
    droneGain: null,
    droneFilter: null,
    osc1: null,
    osc2: null,
    osc3: null,
    droneLfo: null,
    droneLfoGain: null,
    windSource: null,
    windFilter: null,
    windGain: null,
    windLfo: null,
    windLfoGain: null,
    infallOsc: null,
    infallFilter: null,
    infallGain: null
  };

  function getAudioContextCtor() {
    return global.AudioContext || global.webkitAudioContext || null;
  }

  function isSupported() {
    return Boolean(getAudioContextCtor());
  }

  function createCosmicNoiseBuffer(audioCtx, durationSec) {
    const sampleRate = audioCtx.sampleRate;
    const length = Math.max(1, Math.floor(sampleRate * durationSec));
    const buffer = audioCtx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);

    let lastOut = 0.0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2.0 - 1.0;

      lastOut = (lastOut + 0.032 * white) / 1.032;
      data[i] = lastOut * 3.1;
    }

    const fadeLen = Math.min(Math.floor(sampleRate * 0.15), Math.floor(length / 4));
    for (let i = 0; i < fadeLen; i++) {
      const t = i / fadeLen;
      const tailIdx = length - fadeLen + i;
      data[i] = data[i] * t + data[tailIdx] * (1.0 - t);
    }

    return buffer;
  }

  function ensureInitialized() {
    if (initialized) {
      return true;
    }
    const AudioCtx = getAudioContextCtor();
    if (!AudioCtx) {
      return false;
    }

    try {
      ctx = new AudioCtx();
    } catch (err) {
      return false;
    }

    const now = ctx.currentTime;

    nodes.compressor = ctx.createDynamicsCompressor();
    nodes.compressor.threshold.setValueAtTime(-16.0, now);
    nodes.compressor.knee.setValueAtTime(18.0, now);
    nodes.compressor.ratio.setValueAtTime(6.0, now);
    nodes.compressor.attack.setValueAtTime(0.015, now);
    nodes.compressor.release.setValueAtTime(0.25, now);

    nodes.masterGain = ctx.createGain();
    nodes.masterGain.gain.setValueAtTime(0.0001, now);

    nodes.masterGain.connect(nodes.compressor);
    nodes.compressor.connect(ctx.destination);

    nodes.droneFilter = ctx.createBiquadFilter();
    nodes.droneFilter.type = 'lowpass';
    nodes.droneFilter.frequency.setValueAtTime(CONFIG.drone.filterMinHz, now);
    nodes.droneFilter.Q.setValueAtTime(CONFIG.drone.filterQ, now);

    nodes.droneGain = ctx.createGain();
    nodes.droneGain.gain.setValueAtTime(0.05, now);

    nodes.droneFilter.connect(nodes.droneGain);
    nodes.droneGain.connect(nodes.masterGain);

    nodes.osc1 = ctx.createOscillator();
    nodes.osc1.type = 'sine';
    nodes.osc1.frequency.setValueAtTime(CONFIG.drone.baseFreq, now);
    const g1 = ctx.createGain();
    g1.gain.setValueAtTime(CONFIG.drone.osc1Gain, now);
    nodes.osc1.connect(g1);
    g1.connect(nodes.droneFilter);

    nodes.osc2 = ctx.createOscillator();
    nodes.osc2.type = 'triangle';
    nodes.osc2.frequency.setValueAtTime(CONFIG.drone.baseFreq * CONFIG.drone.osc2Ratio, now);
    nodes.osc2.detune.setValueAtTime(CONFIG.drone.osc2Detune, now);
    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(CONFIG.drone.osc2Gain, now);
    nodes.osc2.connect(g2);
    g2.connect(nodes.droneFilter);

    nodes.osc3 = ctx.createOscillator();
    nodes.osc3.type = 'sawtooth';
    nodes.osc3.frequency.setValueAtTime(CONFIG.drone.baseFreq * CONFIG.drone.osc3Ratio, now);
    nodes.osc3.detune.setValueAtTime(CONFIG.drone.osc3Detune, now);
    const g3 = ctx.createGain();
    g3.gain.setValueAtTime(CONFIG.drone.osc3Gain, now);
    nodes.osc3.connect(g3);
    g3.connect(nodes.droneFilter);

    nodes.droneLfo = ctx.createOscillator();
    nodes.droneLfo.type = 'sine';
    nodes.droneLfo.frequency.setValueAtTime(CONFIG.drone.lfoRateHz, now);
    nodes.droneLfoGain = ctx.createGain();
    nodes.droneLfoGain.gain.setValueAtTime(CONFIG.drone.lfoDepthHz, now);
    nodes.droneLfo.connect(nodes.droneLfoGain);
    nodes.droneLfoGain.connect(nodes.droneFilter.frequency);

    noiseBuffer = createCosmicNoiseBuffer(ctx, CONFIG.wind.bufferDurationSec);
    nodes.windSource = ctx.createBufferSource();
    nodes.windSource.buffer = noiseBuffer;
    nodes.windSource.loop = true;

    nodes.windFilter = ctx.createBiquadFilter();
    nodes.windFilter.type = 'lowpass';
    nodes.windFilter.frequency.setValueAtTime(CONFIG.wind.filterMinHz, now);
    nodes.windFilter.Q.setValueAtTime(CONFIG.wind.filterQ, now);

    nodes.windGain = ctx.createGain();
    nodes.windGain.gain.setValueAtTime(CONFIG.wind.gainMin, now);

    nodes.windSource.connect(nodes.windFilter);
    nodes.windFilter.connect(nodes.windGain);
    nodes.windGain.connect(nodes.masterGain);

    nodes.windLfo = ctx.createOscillator();
    nodes.windLfo.type = 'sine';
    nodes.windLfo.frequency.setValueAtTime(CONFIG.wind.lfoRateHz, now);
    nodes.windLfoGain = ctx.createGain();
    nodes.windLfoGain.gain.setValueAtTime(CONFIG.wind.lfoDepthHz, now);
    nodes.windLfo.connect(nodes.windLfoGain);
    nodes.windLfoGain.connect(nodes.windFilter.frequency);

    nodes.infallOsc = ctx.createOscillator();
    nodes.infallOsc.type = 'triangle';
    nodes.infallOsc.frequency.setValueAtTime(CONFIG.infall.subBaseFreq, now);

    nodes.infallFilter = ctx.createBiquadFilter();
    nodes.infallFilter.type = 'lowpass';
    nodes.infallFilter.frequency.setValueAtTime(95.0, now);
    nodes.infallFilter.Q.setValueAtTime(2.8, now);

    nodes.infallGain = ctx.createGain();
    nodes.infallGain.gain.setValueAtTime(0.0, now);

    nodes.infallOsc.connect(nodes.infallFilter);
    nodes.infallFilter.connect(nodes.infallGain);
    nodes.infallGain.connect(nodes.masterGain);

    nodes.osc1.start(now);
    nodes.osc2.start(now);
    nodes.osc3.start(now);
    nodes.droneLfo.start(now);
    nodes.windSource.start(now);
    nodes.windLfo.start(now);
    nodes.infallOsc.start(now);

    initialized = true;
    return true;
  }

  function setEnabled(nextState) {
    const wantOn = Boolean(nextState);
    if (wantOn) {
      if (!ensureInitialized()) {
        enabled = false;
        return false;
      }
      enabled = true;
      if (ctx.state === 'suspended') {
        ctx.resume().catch(function () {});
      }
      const now = ctx.currentTime;
      nodes.masterGain.gain.cancelScheduledValues(now);
      nodes.masterGain.gain.setTargetAtTime(CONFIG.masterVolume, now, CONFIG.fadeInTime * 0.35);
      return true;
    }

    enabled = false;
    if (initialized && ctx && nodes.masterGain) {
      const now = ctx.currentTime;
      nodes.masterGain.gain.cancelScheduledValues(now);
      nodes.masterGain.gain.setTargetAtTime(0.0001, now, CONFIG.fadeOutTime * 0.3);
    }
    return false;
  }

  function toggle() {
    return setEnabled(!enabled);
  }

  function isEnabled() {
    return enabled;
  }

  function update(params) {
    if (!initialized || !ctx || !enabled) {
      return;
    }

    const now = ctx.currentTime;
    const tau = CONFIG.paramTau;

    const distRs = Math.max(0.5, Number(params.distRs) || 15.8);
    const infallPhase = params.infallPhase || 'idle';
    const infallBeta = Math.max(0, Math.min(1, Number(params.infallBeta) || 0));
    const collapse = Math.max(0, Math.min(1, Number(params.collapse) || 0));
    const hawkingLevel = Math.max(0, Math.min(1, Number(params.hawkingLevel) || 0));
    const spinAbs = Math.max(0, Math.min(1, Math.abs(Number(params.spin) || 0)));
    const isEvaporated = Boolean(params.isEvaporated);
    const isPaused = Boolean(params.isPaused);
    const isHidden = Boolean(params.isHidden);

    const rawProx = 1.0 / (1.0 + Math.pow(distRs / CONFIG.distance.midRadiusRs, CONFIG.distance.falloffExp));
    const proximity = isEvaporated
      ? 0.04
      : CONFIG.distance.deepFloor + (1.0 - CONFIG.distance.deepFloor) * rawProx;

    let masterTarget = CONFIG.masterVolume;
    if (isHidden) {
      masterTarget = 0.0001;
    } else if (isPaused) {
      masterTarget = CONFIG.masterVolume * 0.22;
    }
    nodes.masterGain.gain.setTargetAtTime(masterTarget, now, 0.22);

    const infallBoost = infallPhase === 'falling' ? infallBeta * 0.35 : 0.0;
    const collapseDuck = infallPhase === 'crossed' ? (1.0 - collapse * 0.55) : 1.0;

    const droneLevel = (0.045 + 0.56 * proximity + infallBoost) * collapseDuck;
    const droneCutoff =
      CONFIG.drone.filterMinHz +
      (CONFIG.drone.filterMaxHz - CONFIG.drone.filterMinHz) * Math.pow(proximity, 1.15) +
      spinAbs * 22.0 -
      (infallPhase === 'crossed' ? collapse * 115.0 : 0.0);

    const pitchShift = 1.0 - 0.10 * proximity - (infallPhase === 'falling' ? 0.14 * infallBeta : 0.0);
    const fBase = Math.max(24.0, CONFIG.drone.baseFreq * pitchShift);

    nodes.droneGain.gain.setTargetAtTime(Math.max(0.005, droneLevel), now, tau);
    nodes.droneFilter.frequency.setTargetAtTime(Math.max(42.0, droneCutoff), now, tau);
    nodes.osc1.frequency.setTargetAtTime(fBase, now, tau * 1.4);
    nodes.osc2.frequency.setTargetAtTime(fBase * CONFIG.drone.osc2Ratio, now, tau * 1.4);
    nodes.osc3.frequency.setTargetAtTime(fBase * CONFIG.drone.osc3Ratio, now, tau * 1.4);

    const windLevel =
      CONFIG.wind.gainMin +
      (CONFIG.wind.gainMax - CONFIG.wind.gainMin) * (proximity * 0.85 + hawkingLevel * 0.25) * collapseDuck;
    const windCutoff =
      CONFIG.wind.filterMinHz +
      (CONFIG.wind.filterMaxHz - CONFIG.wind.filterMinHz) * (proximity * 0.78 + hawkingLevel * 0.42 + spinAbs * 0.12);

    nodes.windGain.gain.setTargetAtTime(Math.max(0.01, windLevel), now, tau);
    nodes.windFilter.frequency.setTargetAtTime(Math.max(75.0, windCutoff), now, tau);

    let infallLevel = 0.0;
    let infallFreq = CONFIG.infall.subBaseFreq;
    let infallCut = 90.0;

    if (infallPhase === 'falling') {
      infallLevel = CONFIG.infall.maxGain * Math.pow(infallBeta, 1.25);
      infallFreq =
        CONFIG.infall.subBaseFreq +
        (CONFIG.infall.subPeakFreq - CONFIG.infall.subBaseFreq) * infallBeta;
      infallCut = 80.0 + 135.0 * infallBeta;
    } else if (infallPhase === 'crossed') {

      infallLevel = CONFIG.infall.maxGain * (1.0 - 0.65 * collapse);
      infallFreq =
        CONFIG.infall.subPeakFreq +
        (CONFIG.infall.subCollapseFreq - CONFIG.infall.subPeakFreq) * collapse;
      infallCut = 185.0 * (1.0 - 0.65 * collapse);
    }

    nodes.infallGain.gain.setTargetAtTime(Math.max(0.0, infallLevel), now, 0.14);
    nodes.infallOsc.frequency.setTargetAtTime(Math.max(20.0, infallFreq), now, 0.18);
    nodes.infallFilter.frequency.setTargetAtTime(Math.max(45.0, infallCut), now, 0.16);
  }

  function triggerEvapFlash() {
    if (!initialized || !ctx || !enabled || !nodes.compressor) {
      return;
    }

    const now = ctx.currentTime;
    const dur = CONFIG.evapFlash.durationSec;

    const subOsc = ctx.createOscillator();
    const subGain = ctx.createGain();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(118.0, now);
    subOsc.frequency.exponentialRampToValueAtTime(26.0, now + dur * 0.85);

    subGain.gain.setValueAtTime(0.0001, now);
    subGain.gain.linearRampToValueAtTime(CONFIG.evapFlash.subPeakGain, now + 0.04);
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    subOsc.connect(subGain);
    subGain.connect(nodes.compressor);
    subOsc.start(now);
    subOsc.stop(now + dur + 0.05);

    if (noiseBuffer) {
      const burstSrc = ctx.createBufferSource();
      burstSrc.buffer = noiseBuffer;
      burstSrc.loop = true;

      const burstFilter = ctx.createBiquadFilter();
      burstFilter.type = 'bandpass';
      burstFilter.frequency.setValueAtTime(2400.0, now);
      burstFilter.frequency.exponentialRampToValueAtTime(220.0, now + dur);
      burstFilter.Q.setValueAtTime(1.6, now);

      const burstGain = ctx.createGain();
      burstGain.gain.setValueAtTime(0.0001, now);
      burstGain.gain.linearRampToValueAtTime(CONFIG.evapFlash.shimmerPeakGain, now + 0.03);
      burstGain.gain.exponentialRampToValueAtTime(0.0001, now + dur * 0.92);

      burstSrc.connect(burstFilter);
      burstFilter.connect(burstGain);
      burstGain.connect(nodes.compressor);
      burstSrc.start(now);
      burstSrc.stop(now + dur + 0.05);
    }
  }

  global.CosmicAudio = {
    CONFIG: CONFIG,
    isSupported: isSupported,
    isEnabled: isEnabled,
    setEnabled: setEnabled,
    toggle: toggle,
    update: update,
    triggerEvapFlash: triggerEvapFlash
  };
})(window);
