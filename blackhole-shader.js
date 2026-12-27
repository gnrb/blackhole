(function (global) {
  'use strict';

  const vertexShader =  `
    precision highp float;

    varying vec2 vUv;

    void main() {
      vUv = uv;

      gl_Position = vec4(position.xy, 0.0, 1.0);
    }
  `;

  const fragmentShader =  `
    precision highp float;

    varying vec2 vUv;

    uniform vec2 uResolution;
    uniform float uTime;
    uniform vec3 uCameraPos;
    uniform vec3 uCameraTarget;
    uniform float uFov;
    uniform float uMass;
    uniform float uSpin;
    uniform float uDoppler;
    uniform float uRotSpeed;
    uniform float uQuality;

    uniform float uInfallBeta;
    uniform vec3  uInfallDir;
    uniform float uCollapse;
    uniform float uHawking;
    uniform float uEvapFlash;
    uniform float uEvaporated;

    const float PI = 3.14159265359;
    const int MAX_STEPS = 112;

    mat2 rot2D(float a) {
      float c = cos(a);
      float s = sin(a);
      return mat2(c, -s, s, c);
    }

    vec3 tiltZ(vec3 p, float angle) {
      vec2 xy = rot2D(angle) * p.xy;
      return vec3(xy.x, xy.y, p.z);
    }

    float hash31(vec3 p) {
      p = fract(p * 0.1031);
      p += dot(p, p.yzx + 33.33);
      return fract((p.x + p.y) * p.z);
    }

    vec3 hash33(vec3 p) {
      p = fract(p * vec3(0.1031, 0.1030, 0.0973));
      p += dot(p, p.yxz + 33.33);
      return fract((p.xxy + p.yxx) * p.zyx);
    }

    float noise3D(vec3 p) {
      vec3 i = floor(p);
      vec3 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);

      float n000 = hash31(i + vec3(0.0, 0.0, 0.0));
      float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
      float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
      float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
      float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
      float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
      float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
      float n111 = hash31(i + vec3(1.0, 1.0, 1.0));

      float nx00 = mix(n000, n100, f.x);
      float nx10 = mix(n010, n110, f.x);
      float nx01 = mix(n001, n101, f.x);
      float nx11 = mix(n011, n111, f.x);

      float nxy0 = mix(nx00, nx10, f.y);
      float nxy1 = mix(nx01, nx11, f.y);

      return mix(nxy0, nxy1, f.z);
    }

    float fbm3D(vec3 p, float quality) {
      float sum = 0.0;
      float amp = 0.52;
      float freq = 1.0;

      sum += amp * noise3D(p * freq);
      freq *= 2.03; amp *= 0.5;
      sum += amp * noise3D(p * freq + vec3(13.7, 7.1, 4.3));
      freq *= 2.05; amp *= 0.5;
      sum += amp * noise3D(p * freq + vec3(29.3, 19.4, 11.8));

      if (quality > 0.5) {
        freq *= 2.02; amp *= 0.5;
        sum += amp * noise3D(p * freq + vec3(47.1, 31.2, 23.6));
      }

      if (quality > 1.5) {
        freq *= 2.04; amp *= 0.5;
        sum += amp * noise3D(p * freq + vec3(71.9, 53.7, 41.2));
      }
      return sum;
    }

    vec3 thermalColor(float temp) {
      float t = clamp(temp, 0.0, 2.4);

      vec3 cDeepRed   = vec3(0.24, 0.022, 0.005);
      vec3 cCrimson   = vec3(0.62, 0.11, 0.022);
      vec3 cOrange    = vec3(0.92, 0.36, 0.085);
      vec3 cAmber     = vec3(0.98, 0.62, 0.24);
      vec3 cWhiteGold = vec3(1.00, 0.88, 0.72);
      vec3 cHotWhite  = vec3(0.97, 0.96, 0.98);

      vec3 col = mix(vec3(0.0), cDeepRed, smoothstep(0.0, 0.22, t));
      col = mix(col, cCrimson,   smoothstep(0.18, 0.50, t));
      col = mix(col, cOrange,    smoothstep(0.44, 0.86, t));
      col = mix(col, cAmber,     smoothstep(0.78, 1.24, t));
      col = mix(col, cWhiteGold, smoothstep(1.18, 1.70, t));
      col = mix(col, cHotWhite,  smoothstep(1.64, 2.30, t));

      return col;
    }

    vec3 applyRelativisticShift(vec3 col, float g, float amount) {
      if (amount <= 0.001) {
        return col;
      }
      float blueFactor = smoothstep(1.0, 2.6, g);
      float redFactor = smoothstep(1.0, 0.42, g);

      vec3 blueTint = mix(vec3(1.0), vec3(0.56, 0.84, 1.38), blueFactor);
      vec3 redTint  = mix(vec3(1.0), vec3(1.26, 0.74, 0.48), redFactor);
      vec3 shifted = col * blueTint * redTint;

      float boost = mix(1.0, clamp(pow(max(g, 0.25), 0.72), 0.55, 2.15), amount);
      return mix(col, shifted * boost, amount);
    }

    vec3 geodesicAccel(vec3 p, vec3 v, float rs, float spin, float rBound) {
      float r2 = dot(p, p);
      float invR = inversesqrt(max(r2, 1e-6));
      float r = 1.0 / invR;

      float boundFade = 1.0 - smoothstep(rBound * 0.62, rBound * 0.99, r);
      if (boundFade <= 0.0001) {
        return vec3(0.0);
      }

      float invR2 = invR * invR;
      float invR5 = invR2 * invR2 * invR;

      vec3 L = cross(p, v);
      float h2 = dot(L, L);

      vec3 a = (-1.5 * rs * h2 * invR5) * p;

      if (abs(spin) > 0.002) {
        float invR3 = invR2 * invR;
        vec3 pHat = p * invR;
        vec3 J = vec3(0.0, spin * rs * rs, 0.0);
        vec3 B_gm = (3.0 * dot(J, pHat) * pHat - J) * invR3;

        a -= 0.42 * cross(v, B_gm);
      }

      return a * boundFade;
    }

    vec4 sampleAccretionDisk(
      vec3 pos,
      vec3 rayDirUnit,
      float rs,
      float rIn,
      float rOut,
      float dopplerStrength,
      float rotSpeed,
      float time,
      float quality
    ) {
      float rad = length(pos.xz);
      if (rad < rIn * 0.96 || rad > rOut) {
        return vec4(0.0);
      }

      float uRad = clamp((rad - rIn) / max(rOut - rIn, 0.001), 0.0, 1.0);
      float innerFade = smoothstep(rIn * 0.97, rIn * 1.12, rad);
      float outerBase = max(1.0 - smoothstep(0.18, 1.0, uRad), 0.0);
      float outerFade = outerBase * sqrt(outerBase);
      float radialMask = innerFade * outerFade;

      float halfH = rs * (0.048 + 0.016 * (rad / rs));
      float yNorm = pos.y / halfH;
      float verticalProfile = exp(-3.8 * yNorm * yNorm);
      if (verticalProfile < 0.003) {
        return vec4(0.0);
      }

      float logR = log(max(rad / rs, 0.1));
      vec2 dirXZ = pos.xz / max(rad, 1e-4);

      float angInner = time * rotSpeed * 0.88 - 3.15 * logR;
      float angOuter = time * rotSpeed * 0.42 - 1.85 * logR;

      vec2 d1 = rot2D(angInner) * dirXZ;
      vec2 d2 = rot2D(angOuter) * dirXZ;

      float n1 = fbm3D(vec3(d1 * 1.90, logR * 3.8 - time * rotSpeed * 0.12), 0.0);
      float n2 = fbm3D(vec3(d2 * 3.10, logR * 6.2 + 4.3), 0.0);
      float gasMix = mix(n1, n2, 0.36 + 0.28 * smoothstep(0.10, 0.85, uRad));

      float subtleRings = 0.88 + 0.12 * sin(logR * 12.0 + n1 * 4.5);
      float filament = smoothstep(0.12, 0.92, gasMix * subtleRings);

      float density = radialMask * verticalProfile * (0.52 + 0.62 * filament);

      float baseTemp = mix(1.08, 0.18, pow(max(uRad, 1e-4), 0.62));
      float rimDelta = (rad - rIn * 1.06) / (0.34 * rs);
      float innerRimBoost = 0.48 * exp(-(rimDelta * rimDelta));
      float temp = (baseTemp + innerRimBoost) * (0.86 + 0.26 * filament);

      vec3 tangent = normalize(vec3(pos.z, 0.0, -pos.x));

      float beta = clamp(sqrt(0.5 * rs / max(rad - 0.60 * rs, 0.45 * rs)), 0.0, 0.64);
      float gamma = inversesqrt(max(1.0 - beta * beta, 0.05));

      float cosTheta = dot(tangent, -rayDirUnit);
      float D = clamp(1.0 / (gamma * (1.0 - beta * cosTheta)), 0.28, 2.85);

      float dopPow = clamp(dopplerStrength, 0.0, 2.0);

      float beaming = pow(D, 1.95 * dopPow);
      float observedTemp = temp * pow(D, 0.56 * dopPow);

      vec3 emissionColor = thermalColor(observedTemp);
      float intensity = density * beaming * (1.28 + 0.45 * innerRimBoost);

      return vec4(emissionColor * intensity, density);
    }

    vec3 sampleHawkingShell(vec3 p, float r, float rs, float time, float tempNorm) {
      float dr = (r - rs) / max(rs, 0.05);
      if (dr < 0.015 || dr > 1.65) {
        return vec3(0.0);
      }

      float shellEnv = smoothstep(0.015, 0.14, dr) * exp(-dr * (2.5 - 0.75 * tempNorm));
      vec3 dir = p / max(r, 1e-4);

      float flowSpeed = 0.80 + 1.65 * tempNorm;
      float rFlow = dr * 5.2 - time * flowSpeed;
      float rLayer = floor(rFlow);
      float rFrac = fract(rFlow);

      vec3 grid = dir * (10.5 + 3.0 * tempNorm);
      vec3 cell = floor(grid);
      vec3 f = fract(grid);

      vec3 rnd = hash33(cell + vec3(rLayer * 7.13, rLayer * 3.71, rLayer * 11.29));
      vec3 spark = vec3(0.0);
      float spawnThreshold = 0.78 - 0.20 * tempNorm;
      if (rnd.x > spawnThreshold) {
        float phase = rnd.z * 37.7 + rLayer * 2.1;
        float flick = 0.5 + 0.5 * sin(time * (6.0 + 9.0 * rnd.y) + phase);
        flick = flick * flick * flick;

        vec3 pairPos = 0.25 + 0.50 * rnd;
        vec3 dp = f - pairPos;
        float dist2D = length(dp);

        float rEnv = smoothstep(0.0, 0.25, rFrac) * smoothstep(1.0, 0.65, rFrac);
        float pDot = exp(-(dist2D * dist2D) / 0.020) * smoothstep(0.24, 0.04, dist2D) * rEnv;

        vec3 cyanEscape = mix(vec3(0.16, 0.88, 1.0), vec3(0.92, 0.97, 1.0), smoothstep(0.15, 0.90, tempNorm));
        vec3 violetPair = mix(vec3(0.64, 0.24, 1.0), vec3(0.66, 0.85, 1.0), smoothstep(0.25, 0.95, tempNorm));
        vec3 pairColor = mix(violetPair, cyanEscape, smoothstep(0.08, 0.62, dr + rnd.y * 0.22));

        spark = pairColor * pDot * flick * (2.6 + 6.5 * tempNorm);
      }

      vec3 auraBaseCol = mix(vec3(0.12, 0.68, 0.95), vec3(0.86, 0.95, 1.0), smoothstep(0.10, 0.88, tempNorm));
      vec3 auraViolet  = mix(vec3(0.45, 0.18, 0.82), vec3(0.75, 0.90, 1.0), smoothstep(0.20, 0.92, tempNorm));
      float wave = 0.5 + 0.5 * sin(time * 2.8 + dot(dir, vec3(7.3, 11.4, -6.1)) + dr * 4.0);
      vec3 auraCol = mix(auraViolet, auraBaseCol, 0.45 + 0.55 * wave);
      float auraStrength = 0.16 + 1.15 * tempNorm * tempNorm;

      return (auraCol * auraStrength + spark) * shellEnv;
    }

    vec3 sampleRelativisticJets(
      vec3 pos,
      float rs,
      float spin,
      float jetFactor,
      float jetMaxH,
      float time,
      float rotSpeed
    ) {
      float ay = abs(pos.y);
      if (ay < rs * 1.08 || ay > jetMaxH) {
        return vec3(0.0);
      }

      float yRs = ay / max(rs, 0.05);
      float yNorm = clamp((ay - rs * 1.08) / max(jetMaxH - rs * 1.08, 0.01), 0.0, 1.0);
      float jetRadius = rs * (0.24 + 0.068 * yRs);
      float rXZ = length(pos.xz);

      if (rXZ > jetRadius * 2.5) {
        return vec3(0.0);
      }

      float radNorm = rXZ / max(jetRadius, 1e-4);
      float core = exp(-3.6 * radNorm * radNorm);
      float sheath = exp(-0.95 * radNorm * radNorm) * 0.34;

      float baseFade = smoothstep(rs * 1.12, rs * 2.75, ay);
      float tipBase = max(1.0 - yNorm, 0.0);
      float tipFade = tipBase * tipBase;

      float spinSign = (spin >= 0.0) ? 1.0 : -1.0;
      float flowSpeed = 1.65 + 1.35 * rotSpeed;
      float twistAng = spinSign * (yRs * 0.55 - time * (0.85 + 0.65 * rotSpeed));
      vec2 rotXZ = rot2D(twistAng) * (pos.xz / max(jetRadius, 1e-4));

      float streamCoord = yRs * 0.65 - time * flowSpeed;
      float nFlow = noise3D(vec3(rotXZ * 1.35, streamCoord));
      float nPulse = 0.72 + 0.28 * sin(yRs * 2.4 - time * (2.6 + 1.8 * rotSpeed) + nFlow * 3.2);
      float filament = mix(0.45, 1.30, smoothstep(0.20, 0.85, nFlow)) * nPulse;

      vec3 coreCol   = vec3(0.56, 0.78, 1.00);
      vec3 sheathCol = vec3(0.42, 0.18, 0.92);
      vec3 col = coreCol * core + sheathCol * sheath;

      float strength = (0.14 + 0.34 * jetFactor) * jetFactor;
      return col * baseFade * tipFade * filament * strength;
    }

    vec3 starSpectralColor(float h) {
      vec3 cO = vec3(0.74, 0.84, 1.00);
      vec3 cA = vec3(0.92, 0.95, 1.00);
      vec3 cG = vec3(1.00, 0.97, 0.91);
      vec3 cK = vec3(1.00, 0.86, 0.72);
      vec3 cM = vec3(0.98, 0.74, 0.60);

      vec3 col = mix(cO, cA, smoothstep(0.00, 0.26, h));
      col = mix(col, cG, smoothstep(0.26, 0.58, h));
      col = mix(col, cK, smoothstep(0.58, 0.82, h));
      col = mix(col, cM, smoothstep(0.82, 1.00, h));
      return col;
    }

    vec3 starLayer(
      vec3 dir,
      float scale,
      float starRadius,
      float densityThreshold,
      float spikeStrength
    ) {
      vec3 p = dir * scale;
      vec3 cell = floor(p);
      vec3 f = fract(p);

      vec3 rnd = hash33(cell);
      if (rnd.x < densityThreshold) {
        return vec3(0.0);
      }

      vec3 starPos = 0.25 + 0.50 * rnd;
      vec3 delta = f - starPos;
      float dist = length(delta);

      float cellWindow = smoothstep(0.245, 0.05, dist);
      if (cellWindow <= 0.0001) {
        return vec3(0.0);
      }

      float normDist = dist / max(starRadius, 1e-4);
      float core = exp(-normDist * normDist * 2.65) * smoothstep(starRadius * 1.15, 0.0, dist);
      float halo = exp(-normDist * normDist * 0.48) * cellWindow;

      float hMag = hash31(cell + vec3(17.3, 5.1, 9.7));
      float hMag2 = hMag * hMag;
      float mag = hMag2 * hMag2 * hMag;
      float brightness = (core * 1.75 + halo * 0.12) * (0.18 + 3.10 * mag);

      if (spikeStrength > 0.001 && mag > 0.42) {
        vec3 refUp = (abs(dir.y) < 0.92) ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
        vec3 t1 = normalize(cross(refUp, dir));
        vec3 t2 = cross(dir, t1);

        float px = dot(delta, t1);
        float py = dot(delta, t2);
        float pz = dot(delta, dir);

        float shellMask = exp(-(pz * pz) / (starRadius * starRadius * 1.45));
        vec2 sp = rot2D(0.32) * vec2(px, py);
        float spikeA = exp(-abs(sp.x) / (starRadius * 0.16)) * exp(-abs(sp.y) / (starRadius * 1.85));
        float spikeB = exp(-abs(sp.y) / (starRadius * 0.16)) * exp(-abs(sp.x) / (starRadius * 1.85));
        float crossSpikes = (spikeA + spikeB) * cellWindow * shellMask;

        brightness += crossSpikes * spikeStrength * smoothstep(0.42, 0.88, mag) * (0.45 + 0.95 * mag);
      }

      vec3 tint = starSpectralColor(rnd.y);
      return tint * brightness;
    }

    vec3 sampleDistantGalaxy(
      vec3 d,
      vec3 centerDir,
      vec3 upHint,
      float angularSize,
      float ellipticity,
      float spiralTwist,
      vec3 coreCol,
      vec3 armCol,
      float quality
    ) {
      float cosAng = dot(d, centerDir);

      float minCos = 1.0 - angularSize * angularSize * 4.2;
      if (cosAng < minCos) {
        return vec3(0.0);
      }

      vec3 uAxis = normalize(cross(upHint, centerDir));
      vec3 vAxis = cross(centerDir, uAxis);
      vec3 diff = d - centerDir * cosAng;
      vec2 local = vec2(dot(diff, uAxis), dot(diff, vAxis)) / angularSize;

      vec2 diskCoord = vec2(local.x, local.y / max(ellipticity, 0.22));
      float r = length(diskCoord);
      if (r > 1.85) {
        return vec3(0.0);
      }

      float bulge = exp(-r * 8.5) * 1.65 + exp(-r * 3.8) * 0.28;
      float diskEnv = exp(-r * 2.15);

      float structure = 1.0;
      if (spiralTwist > 0.1 && r > 0.06) {
        float theta = atan(diskCoord.y, diskCoord.x);
        float armPhase = 2.0 * theta - spiralTwist * log(r + 0.14);
        float arms = smoothstep(0.32, 0.94, 0.5 + 0.5 * cos(armPhase));
        float clump = (quality > 0.5)
          ? (0.76 + 0.52 * noise3D(vec3(diskCoord * 7.5, 2.7)))
          : 1.0;
        structure = mix(0.14, 1.35 * clump, arms * smoothstep(0.08, 0.42, r));
      }

      vec3 col = coreCol * bulge + armCol * diskEnv * structure * 0.78;
      return col * smoothstep(1.85, 0.72, r);
    }

    vec3 sampleStarfield(vec3 dir, float quality) {
      vec3 d = normalize(dir);

      vec3 sky = vec3(0.00018, 0.00022, 0.00038);

      vec3 galDir = tiltZ(d, 0.56);
      galDir.xz = rot2D(0.38) * galDir.xz;
      float absY = abs(galDir.y);

      float bandCore = exp(-absY * 6.5);
      float bandWide = exp(-absY * 2.25);

      float nBase = fbm3D(galDir * 3.1 + vec3(1.8, -1.1, 2.4), min(quality, 1.0));
      float nDetail = fbm3D(
        galDir * 6.4 + vec3(nBase * 1.35, -nBase * 0.85, 4.2),
        min(quality, 1.0)
      );
      float nHue = fbm3D(galDir * 2.2 + vec3(-3.4, 2.1, 1.5), 0.0);

      vec3 nebBlue   = vec3(0.0065, 0.0110, 0.0220);
      vec3 nebViolet = vec3(0.0145, 0.0085, 0.0205);
      vec3 nebOchre  = vec3(0.0230, 0.0155, 0.0095);

      vec3 nebula = mix(nebBlue, nebViolet, smoothstep(0.26, 0.70, nHue));
      nebula = mix(nebula, nebOchre, smoothstep(0.46, 0.82, nDetail) * bandCore);
      float nebDensity = smoothstep(0.32, 0.88, nBase * 0.62 + nDetail * 0.56);

      float dustWarp = (nBase - 0.5) * 0.22;
      float dustBelt = exp(-abs(galDir.y + dustWarp) * 14.5);
      float dustNoise = fbm3D(galDir * 8.4 + vec3(9.1, -4.3, 3.2), min(quality, 1.0));
      float dustLaneMask = smoothstep(0.35, 0.72, dustNoise) * dustBelt;
      float dustTransmit = 1.0 - 0.86 * dustLaneMask;

      sky += nebula * (bandWide * 0.24 + bandCore * 0.52) * nebDensity * dustTransmit;

      vec3 galaxies = vec3(0.0);

      galaxies += sampleDistantGalaxy(
        d,
        normalize(vec3(-0.38, 0.24, -0.893)),
        vec3(0.15, 0.98, 0.12),
        0.020,
        0.48,
        4.5,
        vec3(1.12, 0.95, 0.76),
        vec3(0.46, 0.66, 1.02),
        quality
      );

      galaxies += sampleDistantGalaxy(
        d,
        normalize(vec3(0.75, -0.18, -0.636)),
        vec3(-0.30, 0.94, 0.15),
        0.018,
        0.42,
        4.1,
        vec3(1.08, 0.92, 0.86),
        vec3(0.74, 0.52, 0.94),
        quality
      );

      galaxies += sampleDistantGalaxy(
        d,
        normalize(vec3(-0.67, -0.22, 0.710)),
        vec3(0.22, 0.95, 0.20),
        0.016,
        0.58,
        0.0,
        vec3(1.08, 0.86, 0.58),
        vec3(0.64, 0.46, 0.32),
        quality
      );
      sky += galaxies * 0.48 * (0.45 + 0.55 * dustTransmit);

      vec3 dRot1 = tiltZ(d, 0.73);
      vec3 dRot2 = tiltZ(d.yzx, -0.46);

      sky += starLayer(d,     72.0,  0.044, 0.935, 0.36) * 1.35;

      sky += starLayer(dRot1, 138.0, 0.038, 0.885, 0.0) * 0.95 * (0.35 + 0.65 * dustTransmit);

      if (quality > 0.5) {
        sky += starLayer(dRot2, 224.0, 0.036, 0.835, 0.0) * 0.58 * (0.25 + 0.75 * dustTransmit);
        float galThresh = mix(0.958, 0.80, bandCore);
        sky += starLayer(galDir, 310.0, 0.034, galThresh, 0.0) * 0.42 * dustTransmit;
      }

      return sky;
    }

    vec3 acesToneMap(vec3 x) {
      const float a = 2.51;
      const float b = 0.03;
      const float c = 2.43;
      const float d = 0.59;
      const float e = 0.14;
      return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
    }

    void main() {

      vec2 fragCoord = vUv * uResolution;
      vec2 ndc = (fragCoord - 0.5 * uResolution) / uResolution.y;

      vec3 forward = normalize(uCameraTarget - uCameraPos);
      vec3 worldUp = vec3(0.0, 1.0, 0.0);
      vec3 right = normalize(cross(forward, worldUp));
      vec3 up = cross(right, forward);

      float aspectFix = min(1.0, uResolution.x / max(uResolution.y, 1.0));
      float focal = (1.0 / tan(radians(uFov) * 0.5)) * mix(0.60, 1.0, aspectFix);
      vec3 viewDirWorld = normalize(forward * focal + right * ndc.x + up * ndc.y);
      vec3 rayDirWorld = viewDirWorld;

      float infallShift = 1.0;
      float infallAmount = smoothstep(0.0, 0.30, uInfallBeta);
      vec3 fallAxis = (length(uInfallDir) > 0.1) ? normalize(uInfallDir) : normalize(-uCameraPos);

      if (uInfallBeta > 0.001) {
        float beta = clamp(uInfallBeta, 0.0, 0.96);
        float gamma = inversesqrt(max(1.0 - beta * beta, 0.02));
        float cObs = dot(viewDirWorld, fallAxis);
        float denom = max(1.0 - beta * cObs, 0.02);

        float cStatic = (cObs - beta) / denom;
        vec3 perp = viewDirWorld - fallAxis * cObs;
        float perpLen = length(perp);
        float sinStatic = sqrt(max(1.0 - cStatic * cStatic, 0.0));
        vec3 perpDir = (perpLen > 1e-5) ? (perp / perpLen) : vec3(0.0);
        rayDirWorld = normalize(fallAxis * cStatic + perpDir * sinStatic);

        infallShift = clamp(1.0 / (gamma * denom), 0.35, 3.2);
      }

      vec3 finalColor = vec3(0.0);

      if (uEvaporated > 0.995) {
        finalColor = sampleStarfield(rayDirWorld, uQuality);
      } else {

        float rs = max(uMass, 0.055);
        float spin = clamp(uSpin, -0.95, 0.95);
        float tiltAngle = spin * 0.52;

        float tempH = 1.0 / rs;
        float tempNorm = clamp((tempH - 1.0) / 10.0, 0.0, 1.0);

        float diskEvapFade = smoothstep(0.055, 0.24, uMass) * (1.0 - uEvaporated);

        float rIn = rs * (2.52 - 0.45 * abs(spin));
        float rOut = rs * 11.4;
        float maxDiskH = rs * (0.068 + 0.020 * (rOut / rs)) * 2.1;
        float maxGlowH = maxDiskH * 3.0;

        float jetFactor = smoothstep(0.55, 0.95, abs(spin)) * diskEvapFade;
        float jetMaxH = rs * mix(8.5, 20.5, jetFactor);

        vec3 camPosSafe = uCameraPos;
        float camDist = length(camPosSafe);
        if (camDist < rs * 1.035) {
          camPosSafe = normalize(camPosSafe + vec3(0.0, 0.0, 1e-5)) * (rs * 1.035);
          camDist = rs * 1.035;
        }

        vec3 p = tiltZ(camPosSafe, tiltAngle);
        vec3 v = tiltZ(rayDirWorld, tiltAngle);

        float rBound = max(64.0 * rs, rOut * 5.2);
        float bSph = dot(p, v);
        float cSph = dot(p, p) - rBound * rBound;
        bool startedOutside = (cSph > 0.0);
        bool skipRaymarch = false;

        if (startedOutside) {
          float disc = bSph * bSph - cSph;
          if (bSph > 0.0 || disc < 0.0) {

            skipRaymarch = true;
          } else {

            float tEntry = max(0.0, -bSph - sqrt(max(disc, 0.0)));
            p += v * tEntry;
          }
        }

        if (skipRaymarch) {
          finalColor = sampleStarfield(rayDirWorld, uQuality);
        } else {

          int stepBudget = (uQuality > 1.5) ? 112 : ((uQuality > 0.5) ? 88 : 68);
          float stepScale = (uQuality > 1.5) ? 1.0 : ((uQuality > 0.5) ? 1.22 : 1.48);
          float fastEscapeR = max(22.0 * rs, rOut * 1.95);
          float escapeR = startedOutside
            ? (rBound * 1.03)
            : max(fastEscapeR + 6.0 * rs, camDist + 10.0 * max(rs, 0.4));

          vec3 accumLight = vec3(0.0);
          vec3 dopplerGlowAccum = vec3(0.0);
          vec3 hawkingAccum = vec3(0.0);
          vec3 jetAccum = vec3(0.0);
          float transmittance = 1.0;
          bool hitHorizon = false;

          float minR = 1e6;
          float totalBend = 0.0;
          vec3 closestPos = p;
          vec3 closestDir = v;

          float pixelDither = clamp(
            fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))),
            0.0,
            1.0
          );

          vec3 a = geodesicAccel(p, v, rs, spin, rBound);

          for (int i = 0; i < MAX_STEPS; i++) {
            if (i >= stepBudget) {
              break;
            }

            float r = length(p);
            if (r < minR) {
              minR = r;
              closestPos = p;
              closestDir = v;
            }

            if (r <= rs * 1.005) {
              hitHorizon = true;
              break;
            }

            float pvDot = dot(p, v);
            if (pvDot > 0.0 && r > escapeR) {
              break;
            }

            float vLen = length(v);
            vec3 vUnit = v / max(vLen, 1e-5);

            float minSafeStep = 0.032 * rs;
            float maxStep = (r > 18.0 * rs) ? max(1.10 * rs, 0.24 * r) : max(1.10 * rs, 0.14 * r);
            float baseStep = (r > 18.0 * rs) ? (0.11 * r) : (0.058 * r);
            if (pvDot > 0.0 && r > fastEscapeR) {
              baseStep = 0.28 * r;
              maxStep = 0.58 * r;
            }
            float stepDist = clamp(baseStep, minSafeStep, maxStep);
            if (r < 3.6 * rs) {
              stepDist = min(stepDist, 0.042 * r);
            }
            if (abs(p.y) < maxDiskH && r < rOut * 1.12) {
              stepDist = min(stepDist, 0.050 * r + 0.028 * rs);
            }

            if (jetFactor > 0.001 && abs(p.y) < jetMaxH && dot(p.xz, p.xz) < (rs * 2.8) * (rs * 2.8)) {
              stepDist = min(stepDist, 0.14 * r + 0.06 * rs);
            }
            stepDist = max(stepDist * stepScale, minSafeStep);

            if (i == 0 && r > rs * 1.35) {
              stepDist = max(minSafeStep, stepDist * (0.5 + 0.5 * pixelDither));
            }

            float dt = stepDist / max(vLen, 1.0);

            vec3 pNext = p + v * dt + 0.5 * a * (dt * dt);
            vec3 vEst = v + a * dt;
            vec3 aNext = geodesicAccel(pNext, vEst, rs, spin, rBound);
            vec3 vNext = v + 0.5 * (a + aNext) * dt;

            vec3 vNextUnit = normalize(vNext);
            totalBend += length(cross(vUnit, vNextUnit));

            vec3 pMid = 0.5 * (p + pNext);
            float ds = length(pNext - p);

            if (uHawking > 0.001 && r < rs * 2.65 && transmittance > 0.04) {
              float rMidH = length(pMid);
              vec3 hSample = sampleHawkingShell(pMid, rMidH, rs, uTime, tempNorm);
              hawkingAccum += transmittance * hSample * (ds / max(rs, 0.05)) * 0.42;
            }

            if (jetFactor > 0.001 && transmittance > 0.02 && abs(pMid.y) > rs * 1.08 && abs(pMid.y) < jetMaxH) {
              vec3 jetSample = sampleRelativisticJets(pMid, rs, spin, jetFactor, jetMaxH, uTime, uRotSpeed);
              jetAccum += transmittance * jetSample * (ds / max(rs, 0.05));
            }

            if (diskEvapFade > 0.002 && transmittance > 0.015) {

              bool doDiskSample = false;
              vec3 diskPos = pMid;
              float emitWeight = 0.0;
              float absWeight = 0.0;

              bool crossedMidplane = (p.y > 0.0 && pNext.y <= 0.0) || (p.y < 0.0 && pNext.y >= 0.0);
              if (crossedMidplane) {
                float denomY = pNext.y - p.y;
                float tCross = (abs(denomY) > 1e-6) ? clamp(-p.y / denomY, 0.0, 1.0) : 0.5;
                vec3 pHit = mix(p, pNext, tCross);
                pHit.y = 0.0;

                float rHit = length(pHit.xz);
                if (rHit >= rIn * 0.96 && rHit <= rOut) {
                  float localHalfH = rs * (0.048 + 0.016 * (rHit / rs));
                  float vertStepRatio = abs(denomY) / max(localHalfH * 1.45, 1e-4);
                  float planeBlend = smoothstep(0.28, 1.25, vertStepRatio);
                  float grazing = clamp(0.24 / max(abs(vUnit.y), 0.16), 0.24, 1.25);
                  float volW = (ds / rs) * 0.70;

                  diskPos = pHit;
                  emitWeight = mix(volW, grazing * 0.68, planeBlend) * diskEvapFade;
                  absWeight = mix(volW * 1.03, grazing * 0.56, planeBlend) * diskEvapFade;
                  doDiskSample = true;
                }
              } else if (abs(pMid.y) < maxDiskH) {
                float rMid = length(pMid.xz);
                if (rMid >= rIn * 0.96 && rMid <= rOut) {
                  float volW = (ds / rs) * 0.70;
                  diskPos = pMid;
                  emitWeight = volW * diskEvapFade;
                  absWeight = volW * 1.03 * diskEvapFade;
                  doDiskSample = true;
                }
              }

              if (doDiskSample) {
                vec4 diskSample = sampleAccretionDisk(
                  diskPos, vUnit, rs, rIn, rOut, uDoppler, uRotSpeed, uTime, uQuality
                );
                accumLight += transmittance * diskSample.rgb * emitWeight;
                transmittance *= exp(-diskSample.a * absWeight);
              }

              if (abs(pMid.y) < maxGlowH) {
                float rMidG = length(pMid.xz);
                if (rMidG >= rIn * 0.92 && rMidG <= rOut * 0.86) {
                  float uGlowR = clamp((rMidG - rIn) / max(rOut - rIn, 0.001), 0.0, 1.0);
                  float gRad = smoothstep(rIn * 0.92, rIn * 1.24, rMidG) * exp(-uGlowR * 3.4);
                  float halfHG = rs * (0.28 + 0.08 * (rMidG / rs));
                  float gVert = exp(-2.4 * (pMid.y / halfHG) * (pMid.y / halfHG));

                  vec3 tanG = normalize(vec3(pMid.z, 0.0, -pMid.x) + vec3(1e-5, 0.0, 0.0));
                  float betaG = clamp(sqrt(0.5 * rs / max(rMidG - 0.60 * rs, 0.45 * rs)), 0.0, 0.64);
                  float gammaG = inversesqrt(max(1.0 - betaG * betaG, 0.05));
                  float cosG = dot(tanG, -vUnit);
                  float dG = clamp(1.0 / (gammaG * (1.0 - betaG * cosG)), 0.30, 2.85);

                  float dopPowG = clamp(uDoppler, 0.0, 2.0);
                  float brightMask = mix(0.20, smoothstep(0.95, 2.35, pow(dG, 1.85 * dopPowG)), clamp(dopPowG, 0.0, 1.0));
                  vec3 glowTint = thermalColor(1.32 * pow(dG, 0.52 * dopPowG));
                  dopplerGlowAccum += glowTint * (gRad * gVert * brightMask) * (ds / rs) * 0.062 * diskEvapFade;
                }
              }
            }

            if (transmittance < 0.012) {
              break;
            }

            p = pNext;
            v = vNext;
            a = aNext;
          }

          finalColor = accumLight + jetAccum;

          finalColor += dopplerGlowAccum * mix(0.24, 0.92, transmittance);

          if (uHawking > 0.001) {
            float hawkingScale = uHawking * (1.0 - uEvaporated);
            finalColor += hawkingAccum * hawkingScale;
          }

          if (!hitHorizon) {

            float photonRadius = rs * (1.50 - 0.12 * abs(spin));
            float photonProximity = exp(-abs(minR - photonRadius) / (0.018 * rs));
            float bendMask = smoothstep(2.0, 3.6, totalBend);
            float photonRing = photonProximity * bendMask;

            float photonGlowMid  = exp(-abs(minR - photonRadius) / (0.11 * rs)) * smoothstep(1.3, 3.1, totalBend);
            float photonGlowWide = exp(-max(minR - photonRadius, 0.0) / (0.42 * rs)) * smoothstep(1.0, 2.6, totalBend);

            if ((photonRing + photonGlowMid + photonGlowWide) > 0.001) {
              vec3 cDirUnit = normalize(closestDir);
              vec3 cTan = normalize(vec3(closestPos.z, 0.0, -closestPos.x) + vec3(1e-5, 0.0, 0.0));
              float ringCos = dot(cTan, -cDirUnit);
              float ringDop = pow(clamp(1.0 + 0.35 * ringCos, 0.45, 1.75), clamp(uDoppler, 0.0, 2.0));
              vec3 ringColor = thermalColor(1.58 * pow(ringDop, 0.45));

              float ringFade = diskEvapFade;
              finalColor += transmittance * ringColor * photonRing * ringDop * 2.65 * ringFade;
              finalColor += transmittance * ringColor * (photonGlowMid * 0.11 + photonGlowWide * 0.025) * ringDop * ringFade;
            }

            if (uHawking > 0.001) {
              float limbProx = exp(-max(minR - rs, 0.0) / (rs * (0.32 + 0.55 * tempNorm)));
              vec3 limbCol = mix(vec3(0.15, 0.78, 1.0), vec3(0.90, 0.96, 1.0), smoothstep(0.15, 0.85, tempNorm));
              float limbIntensity = (0.28 + 2.15 * tempNorm * tempNorm) * uHawking * (1.0 - uEvaporated);
              finalColor += transmittance * limbCol * limbProx * limbIntensity;
            }

            vec3 escapedDirWorld = tiltZ(normalize(v), -tiltAngle);
            vec3 stars = sampleStarfield(escapedDirWorld, uQuality);
            finalColor += transmittance * stars;
          }
        }

        float distInRs = camDist / rs;
        if (distInRs > 250.0 && diskEvapFade > 0.01) {
          float glintFade = smoothstep(250.0, 620.0, distInRs) * diskEvapFade;
          vec3 toBH = normalize(-uCameraPos);
          vec3 diffBH = viewDirWorld - toBH;
          float ang = length(diffBH);

          if (ang < 0.036) {
            float distNorm = clamp((distInRs - 250.0) / 1150.0, 0.0, 1.0);
            float coreSigma = mix(0.0018, 0.00095, distNorm);
            float haloSigma = mix(0.0062, 0.0036, distNorm);

            float coreGlint = exp(-(ang * ang) / (coreSigma * coreSigma));
            float haloGlint = exp(-(ang * ang) / (haloSigma * haloSigma)) * 0.14;

            vec3 gRefUp = (abs(toBH.y) < 0.92) ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
            vec3 gRight = normalize(cross(gRefUp, toBH));
            vec3 gUp = cross(toBH, gRight);
            vec2 gLocal = rot2D(0.32) * vec2(dot(diffBH, gRight), dot(diffBH, gUp));

            float spLen = mix(0.0115, 0.0072, distNorm);
            float spWid = coreSigma * 0.22;
            float spike1 = exp(-abs(gLocal.x) / spWid) * exp(-abs(gLocal.y) / spLen);
            float spike2 = exp(-abs(gLocal.y) / spWid) * exp(-abs(gLocal.x) / spLen);
            float glintCross = (spike1 + spike2) * 0.16;

            float pulse = 0.96 + 0.04 * sin(uTime * 1.25);
            vec3 glintCol = vec3(1.00, 0.94, 0.84) * (coreGlint * 1.35 + glintCross)
                          + vec3(0.95, 0.78, 0.56) * haloGlint;

            finalColor += glintCol * glintFade * pulse;
          }
        }
      }

      finalColor = applyRelativisticShift(finalColor, infallShift, infallAmount);

      if (uCollapse > 0.001) {
        float cProg = clamp(uCollapse, 0.0, 1.0);
        float angToCenter = acos(clamp(dot(viewDirWorld, fallAxis), -1.0, 1.0));

        float ringRadius = mix(0.92, 0.032, smoothstep(0.0, 0.88, cProg));
        float ringWidth  = mix(0.16, 0.012, smoothstep(0.0, 0.90, cProg));
        float ringDiff   = abs(angToCenter - ringRadius);

        float coreRing = exp(-(ringDiff * ringDiff) / max(ringWidth * ringWidth, 1e-5));
        float wideRing = exp(-ringDiff / max(ringWidth * 3.2, 0.015)) * 0.38;

        vec3 ringSampleDir = normalize(mix(viewDirWorld, -fallAxis, 0.45));
        float ringTex = 0.65 + 0.55 * fbm3D(ringSampleDir * 5.0 + vec3(uTime * 0.6, 0.0, 0.0), 0.0);

        vec3 ringCol = mix(vec3(0.45, 0.78, 1.0), vec3(0.95, 0.98, 1.0), smoothstep(0.2, 0.85, cProg));
        float ringFadeOut = 1.0 - smoothstep(0.86, 1.0, cProg);
        float ringBoost = mix(1.2, 3.6, smoothstep(0.15, 0.78, cProg)) * ringFadeOut;

        float singularityEmber = exp(-(angToCenter * angToCenter) / 0.00045) * smoothstep(0.70, 0.95, cProg) * 0.55;
        vec3 collapseScene = ringCol * (coreRing * 1.85 + wideRing) * ringTex * ringBoost + vec3(0.55, 0.82, 1.0) * singularityEmber;

        float sceneFade = 1.0 - smoothstep(0.0, 0.45, cProg);
        finalColor = finalColor * sceneFade + collapseScene * smoothstep(0.0, 0.25, cProg);
      }

      if (uEvapFlash > 0.001) {
        float angFlash = acos(clamp(dot(viewDirWorld, normalize(-uCameraPos)), -1.0, 1.0));
        float fVal = clamp(uEvapFlash, 0.0, 1.0);

        float coreFlash = exp(-(angFlash * angFlash) / (0.012 + 0.16 * fVal)) * fVal * 4.8;
        float haloFlash = exp(-angFlash * (3.8 - 1.5 * fVal)) * fVal * 1.45;
        float waveR = (1.0 - fVal) * 0.82;
        float shockwave = exp(-abs(angFlash - waveR) * 20.0) * fVal * (1.0 - fVal) * 4.2;

        vec3 flashCol = vec3(0.95, 0.98, 1.0) * coreFlash
                      + vec3(0.42, 0.84, 1.0) * (haloFlash + shockwave);
        finalColor += flashCol;
      }

      finalColor *= 1.08;
      finalColor = acesToneMap(finalColor);
      const float GAMMA_EPS = 1e-7;
      const float GAMMA_OFFSET = 0.000658;
      finalColor = max(pow(max(finalColor, vec3(0.0)) + vec3(GAMMA_EPS), vec3(1.0 / 2.2)) - vec3(GAMMA_OFFSET), vec3(0.0));

      gl_FragColor = vec4(finalColor, 1.0);
    }
  `;

  global.BlackHoleShader = {
    vertexShader: vertexShader,
    fragmentShader: fragmentShader
  };
})(window);
