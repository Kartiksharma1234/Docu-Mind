import * as THREE from "three";

/**
 * Volumetric-looking light cone: an open cone whose brightness falls off along its length and
 * towards its silhouette (view-angle fresnel), drawn additively so it reads as lit air, not a surface.
 */
export function createConeMaterial(color: THREE.ColorRepresentation) {
  return new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(color) }, uIntensity: { value: 0 } },
    vertexShader: /* glsl */ `
      varying float vAlong;
      varying vec3 vNormalV;
      varying vec3 vViewPos;
      void main() {
        vAlong = uv.y;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vViewPos = mv.xyz;
        vNormalV = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uIntensity;
      varying float vAlong;
      varying vec3 vNormalV;
      varying vec3 vViewPos;
      void main() {
        float facing = abs(dot(normalize(vNormalV), normalize(-vViewPos)));
        float body = pow(facing, 2.2);
        float fall = pow(vAlong, 1.7);
        float a = body * fall * uIntensity * 0.06;
        gl_FragColor = vec4(uColor * a, a);
      }`,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
}

/** Dust motes drifting slowly inside the beam; brightest near its axis, twinkling as they turn. */
export function createDust(count: number, length: number, spread: number) {
  const positions = new Float32Array(count * 3);
  const seeds = new Float32Array(count);
  let s = 1;
  const rand = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < count; i++) {
    const z = 0.35 + rand() * (length - 0.35);
    const r = z * spread * Math.sqrt(rand());
    const a = rand() * Math.PI * 2;
    positions.set([Math.cos(a) * r, Math.sin(a) * r, z], i * 3);
    seeds[i] = rand();
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("seed", new THREE.BufferAttribute(seeds, 1));
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 0 },
      uScale: { value: 1 },
      uColor: { value: new THREE.Color("#FFD9A0") },
      uSpread: { value: spread },
    },
    vertexShader: /* glsl */ `
      attribute float seed;
      uniform float uTime;
      uniform float uScale;
      uniform float uSpread;
      varying float vGlow;
      void main() {
        vec3 p = position;
        float t = uTime * 0.6;
        p.x += sin(t * 0.31 + seed * 40.0) * 0.09;
        p.y += cos(t * 0.23 + seed * 23.0) * 0.07;
        p.z += sin(t * 0.17 + seed * 11.0) * 0.12;
        float radial = length(p.xy) / max(p.z * uSpread, 0.001);
        vGlow = (1.0 - smoothstep(0.55, 1.0, radial)) * (0.45 + 0.55 * sin(t * 1.3 + seed * 60.0) * sin(t * 1.3 + seed * 60.0));
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = (2.4 + seed * 3.2) * uScale / -mv.z;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uIntensity;
      varying float vGlow;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        float a = smoothstep(0.5, 0.0, d) * vGlow * uIntensity * 0.85;
        gl_FragColor = vec4(uColor * a, a);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  return { geometry, material };
}
