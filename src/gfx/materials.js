import * as THREE from 'three';

// Uniforms shared by every custom material in the ocean.
export const G = {
  time: { value: 0 },
  vision: { value: 0 },      // 0..1 vision-mode strength
  caustics: { value: 1 },    // 0..1 how strong the sun caustics are
  surface: { value: 0 },     // 0..1 how close the player is to the surface
  camera: { value: new THREE.Vector3() }, // the eye of the view, for near fades
};

export const clamp = THREE.MathUtils.clamp;

/* --------------------------------------------------------------------------
   Caustics: animated light net on the sand, rocks and coral.
-------------------------------------------------------------------------- */
const CAUSTIC_GLSL = /* glsl */ `
float causticField(vec2 p, float t) {
  vec2 q = p * 0.95;
  float a = sin(q.x * 1.9 + t * 0.9) + sin(q.y * 1.55 - t * 0.75) + sin((q.x + q.y) * 1.25 + t * 0.55);
  float b = sin(q.x * 2.6 - t * 0.65) * sin(q.y * 2.1 + t * 0.85);
  float c = sin(q.x * 4.1 + q.y * 3.3 + t * 1.2) * 0.45;
  float v = 0.42 + 0.20 * a + 0.42 * b + c * 0.25;
  return pow(clamp(v, 0.0, 1.0), 3.2);
}`;

/* bump this when a shader in this file changes. Three.js caches compiled
   programs by key, and a stale program shows the old code after an edit. */
const SHADER_VERSION = 17;

/* chain shader injections so several features can share one material */
function composeProgram(material, applyFn, key) {
  if (!material.userData) material.userData = {};
  const keys = material.userData._shaderKeys || (material.userData._shaderKeys = []);
  if (!keys.includes(key)) keys.push(key);
  const prev = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    if (prev) prev(shader, renderer);
    applyFn(shader, renderer);
  };
  material.customProgramCacheKey = () => `${material.type}|v${SHADER_VERSION}|${keys.join('+')}`;
}

export function addCaustics(material, strength = 1.0, color = 0xbfefff) {
  const uniforms = {
    uTime: G.time,
    uCaustics: G.caustics,
    uCausticStrength: { value: strength },
    uCausticColor: { value: new THREE.Color(color) },
  };
  material.userData.caustics = uniforms;
  composeProgram(material, (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vCausticWorld;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec4 cwPos = vec4( position, 1.0 );
        #ifdef USE_INSTANCING
          cwPos = instanceMatrix * cwPos;
        #endif
        vCausticWorld = ( modelMatrix * cwPos ).xyz;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform float uCaustics;
        uniform float uCausticStrength;
        uniform vec3 uCausticColor;
        varying vec3 vCausticWorld;
        ${CAUSTIC_GLSL}`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        {
          float depthFade = exp( -max( 0.0, -vCausticWorld.y ) * 0.045 );
          float cf = causticField( vCausticWorld.xz, uTime );
          totalEmissiveRadiance += uCausticColor * cf * uCausticStrength * uCaustics * depthFade;
        }`
      );
  }, 'caustics');
  return material;
}

/* --------------------------------------------------------------------------
   The swim wave. Both the fish body and its outline use these, so the line
   around the fish bends with the body instead of staying straight.
-------------------------------------------------------------------------- */
const SWIM_DECL = `uniform float uTime;
        uniform float uWiggle;
        uniform float uSwimSpeed;
        uniform float uPhase;
        uniform float uBend;`;

const SWIM_VERTEX = `float fPhase = uPhase + uTime * uSwimSpeed;
        #ifdef USE_INSTANCING
          fPhase += instanceMatrix[3][0] * 1.7 + instanceMatrix[3][2] * 2.3;
        #endif
        // ft: 0 at the nose, 1 at the tail tip
        float ft = clamp( ( 1.0 - position.x ) * 0.5, 0.0, 1.0 );
        // the head hardly moves, and the sweep grows out to the tail
        float fWeight = pow( ft, 1.9 );
        // one wave runs from the head to the tail, like a real fish
        float fWave = sin( fPhase - ft * 3.3 );
        transformed.z += fWave * uWiggle * fWeight;
        // in a turn the body bows: the nose leads, the tail swings outside
        transformed.z += uBend * fWeight;`;

/* give any material the fish swim wave, from the uniforms it carries */
export function addSwim(material) {
  composeProgram(material, (shader) => {
    Object.assign(shader.uniforms, material.userData.u);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${SWIM_DECL}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${SWIM_VERTEX}`);
  }, 'swim');
  return material;
}

/* --------------------------------------------------------------------------
   Cartoon light. The brightness snaps into three flat bands, so a lit rock
   or fish looks painted rather than smooth.
-------------------------------------------------------------------------- */
export function addToon(material, { strength = 1 } = {}) {
  if (!material || !material.isMeshStandardMaterial || material.userData.toon) return material;
  material.userData.toon = true;
  composeProgram(material, (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <lights_fragment_end>',
      `#include <lights_fragment_end>
      {
        vec3 toonDiffuse = reflectedLight.directDiffuse;
        float toonLum = max( max( toonDiffuse.r, toonDiffuse.g ), max( toonDiffuse.b, 0.0001 ) );
        float toonQ = toonLum / ( 1.0 + toonLum );
        // three flat tones: lit, mid and shade
        float toonBand = toonQ > 0.46 ? 1.0 : ( toonQ > 0.24 ? 0.6 : 0.32 );
        // keep the colour, drop the smooth falloff. The target stays under 1,
        // so a bright surface keeps its hue instead of turning white.
        vec3 toonFlat = toonDiffuse * ( toonBand * 0.62 / toonLum );
        reflectedLight.directDiffuse = mix( toonDiffuse, toonFlat, ${strength.toFixed(2)} );
        reflectedLight.directSpecular *= 0.28;
      }`
    );
  }, 'toon');
  return material;
}

/* cartoon light for every lit material in a scene */
export function toonifyScene(scene, opts) {
  scene.traverse((o) => {
    const m = o.material;
    if (!m) return;
    if (Array.isArray(m)) m.forEach((mm) => addToon(mm, opts));
    else addToon(m, opts);
  });
}

/* --------------------------------------------------------------------------
   Fish material: vertical colour gradient + pattern + swim wobble.
   Works on plain meshes and InstancedMeshes.
-------------------------------------------------------------------------- */
export function makeFishMaterial(opts = {}) {
  const {
    back = 0x2f7fb5,
    belly = 0xdff2ff,
    accent = 0x0b2b44,
    fin = null,
    pattern = 0,
    glow = 0,
    glowColor = 0x66eaff,
    wiggle = 0.13,
    swimSpeed = 5.5,
    phase = Math.random() * 10,
    isFin = false,
    roughness = 0.62,
    metalness = 0.02,
    transparent = false,
    opacity = 1,
    emissive = 0x000000,
    emissiveIntensity = 1,
    bodyH = 1,
    mouthW = 0.09,
    bend = 0,
  } = opts;

  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness,
    metalness,
    // a low reflection keeps the painted pattern strong: a bright reflection
    // washes the scales out of the lit side of the body
    envMapIntensity: 0.2,
    transparent,
    opacity,
    emissive: new THREE.Color(emissive),
    emissiveIntensity,
    side: isFin ? THREE.DoubleSide : THREE.FrontSide,
    depthWrite: true,
  });

  const u = {
    uTime: G.time,
    uVision: G.vision,
    uBack: { value: new THREE.Color(back) },
    uBelly: { value: new THREE.Color(belly) },
    uAccent: { value: new THREE.Color(accent) },
    uFinColor: { value: new THREE.Color(fin ?? back) },
    uPattern: { value: pattern },
    uSeed: { value: Math.random() * 30 },
    uGlow: { value: glow },
    uGlowColor: { value: new THREE.Color(glowColor) },
    uWiggle: { value: wiggle },
    uSwimSpeed: { value: swimSpeed },
    uPhase: { value: phase },
    uIsFin: { value: isFin ? 1 : 0 },
    uBodyH: { value: bodyH },
    uMouthW: { value: mouthW },
    uBend: { value: bend },
  };
  material.userData.u = u;

  // the painted body is its own shader, so it never shares a compiled
  // program with a plain toon material (which would drop the colour)
  composeProgram(material, (shader) => {
    Object.assign(shader.uniforms, u);

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        ${SWIM_DECL}
        varying vec3 vFishLocal;`
      )
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n        vFishLocal = position;\n${SWIM_VERTEX}`);

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uBack;
        uniform vec3 uBelly;
        uniform vec3 uAccent;
        uniform vec3 uFinColor;
        uniform float uPattern;
        uniform float uSeed;
        uniform float uGlow;
        uniform vec3 uGlowColor;
        uniform float uVision;
        uniform float uIsFin;
        uniform float uBodyH;
        uniform float uMouthW;
        uniform float uBend;
        varying vec3 vFishLocal;`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          float fy = vFishLocal.y / max( 0.35, uBodyH );
          // a crisp two-tone split, like a painted toy: bright belly, strong back
          vec3 bodyCol = mix( uBelly, uBack, smoothstep( -0.26, 0.02, fy ) );
          // the top of the back goes a shade darker, so the shape reads in flat light
          bodyCol *= 1.0 - smoothstep( 0.45, 1.0, fy ) * 0.16;
          if ( uIsFin < 0.5 ) {
            // overlapping scale rims, fine enough to read as skin, not as dots
            vec2 sq = vec2( vFishLocal.x * 30.0, vFishLocal.y * 32.0 );
            sq.x += mod( floor( sq.y ), 2.0 ) * 0.5;
            vec2 fc = fract( sq ) - vec2( 0.5, 0.5 );
            float arc = length( fc );
            float sc = smoothstep( 0.5, 0.38, arc );
            bodyCol *= 0.84 + 0.26 * sc;
          }
          if ( uPattern > 0.5 ) {
            if ( uPattern < 1.5 ) {
              float s = sin( vFishLocal.x * 11.0 + uSeed );
              bodyCol = mix( bodyCol, uAccent, smoothstep( 0.62, 0.95, s ) * 0.85 );
            } else if ( uPattern < 2.5 ) {
              vec2 g = vFishLocal.xy * 9.0 + uSeed;
              vec2 cell = floor( g );
              vec2 f = fract( g ) - 0.5;
              float rnd = fract( sin( dot( cell, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );
              float rr = length( f ) + ( 1.0 - rnd ) * 0.1;
              float m = smoothstep( 0.3, 0.24, rr ) * step( 0.5, rnd );
              bodyCol = mix( bodyCol, uAccent, m * 0.9 );
            } else if ( uPattern < 3.5 ) {
              float band = 1.0 - smoothstep( 0.0, 0.18, abs( fy + 0.04 ) );
              bodyCol = mix( bodyCol, uAccent, band * 0.8 );
            } else {
              // a bright lateral line, like a neon tetra
              vec3 neon = mix( uBelly, vec3( 0.35, 0.95, 1.0 ), 0.7 );
              float line = 1.0 - smoothstep( 0.0, 0.05, abs( fy - 0.02 ) );
              float halo = 1.0 - smoothstep( 0.0, 0.16, abs( fy - 0.02 ) );
              bodyCol = mix( bodyCol, neon, line * 0.95 );
              bodyCol += neon * halo * 0.12;
            }
          }
          if ( uIsFin > 0.5 ) {
            // fin rays
            float rays = sin( ( vFishLocal.y * 34.0 + vFishLocal.x * 9.0 ) ) * 0.5 + 0.5;
            bodyCol = mix( bodyCol, uFinColor, 0.72 );
            bodyCol *= 0.84 + 0.3 * rays;
          } else {
            // gill cover: an arc that follows the shape of the head
            float gx = 0.3 - 1.0 * fy * fy;
            float gill = smoothstep( 0.045, 0.0, abs( vFishLocal.x - gx ) );
            bodyCol *= 1.0 - gill * 0.2;
            // lateral line along the side
            float ll = 1.0 - smoothstep( 0.0, 0.05, abs( fy - 0.02 ) );
            bodyCol *= 1.0 - ll * 0.06;
            // a cartoon mouth. It is drawn in body-height units, so it lands on
            // the same spot on a slim, a deep and a round head. The line sits
            // low at the nose and curls up behind it, so it reads as a smile
            // from the side, and it wraps the snout so it reads from the front.
            float mz = clamp( vFishLocal.z / max( 0.02, uMouthW ), -1.0, 1.0 );
            float smile = 1.0 - smoothstep( 0.86, 0.945, vFishLocal.x );
            float mouthY = -0.115 + 0.026 * smile + 0.012 * mz * mz;
            float mouthThick = 0.026 + 0.008 * smile;
            float mouthLine = 1.0 - smoothstep( mouthThick * 0.6, mouthThick, abs( fy - mouthY ) );
            float mouthOn = smoothstep( 0.81, 0.875, vFishLocal.x );
            bodyCol = mix( bodyCol, vec3( 0.02, 0.03, 0.04 ), mouthLine * mouthOn );
            // a pale lower lip, set below the line so it never covers it
            float lip = 1.0 - smoothstep( 0.0, mouthThick * 0.85, abs( fy - mouthY + 0.05 ) );
            bodyCol = mix( bodyCol, uBelly, lip * mouthOn * 0.4 );
            // a soft shadow under the lower jaw
            float jaw = smoothstep( 0.02, 0.12, vFishLocal.x ) * smoothstep( -0.06, -0.18, fy );
            bodyCol *= 1.0 - jaw * 0.18;
          }
          float bl = dot( bodyCol, vec3( 0.2126, 0.7152, 0.0722 ) );
          bodyCol = clamp( mix( vec3( bl ), bodyCol, 1.32 ), 0.0, 1.0 );
          diffuseColor.rgb = bodyCol;
        }`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        {
          float g = uGlow * ( 0.45 + 0.55 * smoothstep( -0.5, 0.7, vFishLocal.y ) );
          // a soft shine only: a strong glow turns the fish pale in deep water
          totalEmissiveRadiance += uGlowColor * g * ( 0.2 + uVision * 0.9 );
          // a thin bright rim on the edge of the fish, so it stands out from the water
          float rim = 1.0 - clamp( dot( normalize( normal ), normalize( vViewPosition ) ), 0.0, 1.0 );
          rim = pow( rim, 3.0 );
          totalEmissiveRadiance += mix( uBelly, vec3( 0.72, 0.94, 1.0 ), 0.55 ) * rim * 0.2;
        }`
      );
  }, 'fish');
  addToon(material, { strength: 0.85 });
  return material;
}

/* --------------------------------------------------------------------------
   Sway shader for kelp / sea grass ribbons.
-------------------------------------------------------------------------- */
export function addSway(material, { amount = 0.35, speed = 0.8, phase = 0 } = {}) {
  const uniforms = {
    uTime: G.time,
    uSway: { value: amount },
    uSwaySpeed: { value: speed },
    uSwayPhase: { value: phase },
  };
  material.userData.sway = uniforms;
  composeProgram(material, (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform float uSway;
        uniform float uSwaySpeed;
        uniform float uSwayPhase;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float hgt = max( 0.0, position.y );
        float swayA = sin( uTime * uSwaySpeed + uSwayPhase + position.y * 0.9 );
        float swayB = cos( uTime * uSwaySpeed * 0.63 + uSwayPhase * 1.7 + position.y * 0.55 );
        transformed.x += ( swayA * 0.09 + swayB * 0.05 ) * uSway * hgt * hgt;
        transformed.z += ( swayB * 0.09 - swayA * 0.04 ) * uSway * hgt * hgt;`
      );
  }, 'sway');
  return material;
}

/* --------------------------------------------------------------------------
   Near fade for plants.

   A tall kelp blade can fill the whole view when the camera is close. This
   shader checks the distance from the camera to each vertex, so a plant fades
   out before it reaches the eye. It also stops writing depth as it fades, so
   the fish is never hidden behind a plant that you cannot see.
-------------------------------------------------------------------------- */
export function addNearFade(material, { near = 0.9, far = 2.4 } = {}) {
  const uniforms = { uFadeNear: { value: near }, uFadeFar: { value: far } };
  material.userData.nearFade = uniforms;
  material.transparent = true;
  material.depthWrite = false;
  composeProgram(material, (shader) => {
    Object.assign(shader.uniforms, uniforms, { uFadeCam: G.camera });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n        varying vec3 vFadeWorld;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec4 fadePos = vec4( position, 1.0 );
        #ifdef USE_INSTANCING
          fadePos = instanceMatrix * fadePos;
        #endif
        vFadeWorld = ( modelMatrix * fadePos ).xyz;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uFadeCam;
        uniform float uFadeNear;
        uniform float uFadeFar;
        varying vec3 vFadeWorld;`
      )
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
        float plantFade = smoothstep( uFadeNear, uFadeFar, distance( vFadeWorld, uFadeCam ) );
        if ( plantFade < 0.02 ) discard;`
      )
      .replace('#include <alphamap_fragment>', '#include <alphamap_fragment>\n        diffuseColor.a *= plantFade;');
  }, 'nearfade');
  return material;
}

/* --------------------------------------------------------------------------
   Small procedural texture helpers
-------------------------------------------------------------------------- */
export function makeRadialTexture(size = 64, inner = 'rgba(255,255,255,1)', outer = 'rgba(255,255,255,0)') {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const grd = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grd.addColorStop(0, inner);
  grd.addColorStop(0.45, 'rgba(255,255,255,0.55)');
  grd.addColorStop(1, outer);
  ctx.fillStyle = grd;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/* a shaft of sunlight: soft across, fading at both ends, with faint streaks */
export function makeShaftTexture() {
  const w = 64;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) / h;
    const along = Math.pow(Math.sin(Math.PI * v), 0.65);
    for (let x = 0; x < w; x++) {
      const u = ((x + 0.5) / w) * 2 - 1;
      const across = Math.exp(-u * u * 4.5) * (1 - u * u);
      const streak = 0.72 + 0.28 * Math.sin(u * 9.0 + 1.3) * Math.sin(u * 23.0 + 0.4);
      const a = Math.max(0, along * across * streak);
      const i = (y * w + x) * 4;
      img.data[i] = 255;
      img.data[i + 1] = 250;
      img.data[i + 2] = 236;
      img.data[i + 3] = Math.round(a * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/* a small air bubble: a bright rim, a clear middle and one catch light */
export function makeBubbleTexture(size = 64) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const c = size / 2;
  const r = size * 0.42;
  const g = ctx.createRadialGradient(c, c, r * 0.5, c, c, r);
  g.addColorStop(0, 'rgba(190,240,255,0)');
  g.addColorStop(0.72, 'rgba(190,240,255,0.22)');
  g.addColorStop(0.9, 'rgba(232,250,255,0.92)');
  g.addColorStop(1, 'rgba(232,250,255,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(c, c, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.95)';
  ctx.beginPath();
  ctx.arc(c - r * 0.36, c - r * 0.38, r * 0.17, 0, Math.PI * 2);
  ctx.fill();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function makeEnvironment(renderer) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const grd = ctx.createLinearGradient(0, 0, 0, 256);
  grd.addColorStop(0.0, '#bfefff');
  grd.addColorStop(0.34, '#4aa8d6');
  grd.addColorStop(0.55, '#0b4a72');
  grd.addColorStop(1.0, '#01070e');
  ctx.fillStyle = grd;
  ctx.fillRect(0, 0, 512, 256);
  // soft sun blob near the horizon so reflections have a bright zone
  const sun = ctx.createRadialGradient(300, 78, 0, 300, 78, 90);
  sun.addColorStop(0, 'rgba(255,255,255,0.95)');
  sun.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = sun;
  ctx.fillRect(0, 0, 512, 256);

  const tex = new THREE.CanvasTexture(canvas);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const env = pmrem.fromEquirectangular(tex).texture;
  tex.dispose();
  pmrem.dispose();
  return env;
}
