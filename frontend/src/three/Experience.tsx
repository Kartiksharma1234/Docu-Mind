import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Environment, Lightformer, PerformanceMonitor } from "@react-three/drei";
import { Bloom, ChromaticAberration, DepthOfField, EffectComposer, Noise, SMAA, ToneMapping, Vignette } from "@react-three/postprocessing";
import { BlendFunction, ToneMappingMode, type DepthOfFieldEffect } from "postprocessing";
import { suspend } from "suspend-react";
import * as THREE from "three";
import { motion } from "@/motion.config";
import { chapterBlend, useStory } from "./chapters/useChapter";
import { Folio, type FolioHandle } from "./folio/Folio";
import { ensurePrintFonts } from "./folio/print";
import { buildPoses, DESKTOP_SHEETS, focusSheet, MOBILE_SHEETS } from "./folio/poses";
import { Framing } from "./Framing";
import { DeskLamp, useBrass } from "./lamp/DeskLamp";
import { settingsFor, useQuality, type QualitySettings, type Tier } from "./quality";

export const INK_950 = "#12100E";

/** A dim study, built from light panels instead of a downloaded HDRI (no asset, no licence). */
export function StudyEnvironment({ intensity = 0.55 }: { intensity?: number }) {
  const scene = useThree((s) => s.scene);
  useEffect(() => {
    scene.environmentIntensity = intensity;
  }, [scene, intensity]);
  return (
    <Environment resolution={128} frames={1}>
      <color attach="background" args={["#0d0b09"]} />
      <Lightformer form="rect" intensity={1.4} color="#ffdcb0" position={[0, 6, -2]} rotation={[Math.PI / 2, 0, 0]} scale={[8, 3, 1]} />
      <Lightformer form="rect" intensity={0.9} color="#a9c1df" position={[7, 2.5, -4]} rotation={[0, -Math.PI / 3, 0]} scale={[3, 5, 1]} />
      <Lightformer form="rect" intensity={0.5} color="#ffb874" position={[-6, 1.5, 3]} rotation={[0, Math.PI / 2.5, 0]} scale={[4, 2, 1]} />
      <Lightformer form="ring" intensity={2.2} color="#ffd29a" position={[-1, 4, 2]} scale={1.2} />
    </Environment>
  );
}

/** The desk: a dark surface that only shows where the lamp falls on it, fading into the room. */
export function Desk({ receive = true }: { receive?: boolean }) {
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]} receiveShadow={receive} userData={{ noBounds: true }}>
      <planeGeometry args={[60, 60]} />
      <meshStandardMaterial color="#2A221B" roughness={0.9} metalness={0} envMapIntensity={0.25} />
    </mesh>
  );
}

const DOF_TARGET = new THREE.Vector3();
const cursorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.55);
const hit = new THREE.Vector3();

function Scene({ quality, reducedMotion, onReady, warm }: { quality: QualitySettings; reducedMotion: boolean; onReady?: () => void; warm: boolean }) {
  suspend(ensurePrintFonts, ["print-fonts"]);
  const kinds = quality.mobile ? MOBILE_SHEETS : DESKTOP_SHEETS;
  const poses = useMemo(() => buildPoses(kinds), [kinds]);
  const hero = useRef<THREE.Group>(null);
  const folio = useRef<FolioHandle>(null);
  const dof = useRef<DepthOfFieldEffect>(null);
  const brass = useBrass();
  const gl = useThree((s) => s.gl);
  const anisotropy = Math.min(gl.capabilities.getMaxAnisotropy(), 8);
  const intro = useRef<{ start: number | null }>({ start: null });
  const cursorTouched = useRef(false);
  const readyFrames = useRef(0);

  useEffect(() => {
    const touched = () => (cursorTouched.current = true);
    window.addEventListener("pointermove", touched, { once: true });
    return () => window.removeEventListener("pointermove", touched);
  }, []);

  const aim = (out: THREE.Vector3, time: number) => {
    const s = useStory.getState();
    const p = reducedMotion ? Math.round(s.progress) : s.progress;
    const { from, to, t } = chapterBlend(p);
    const level = THREE.MathUtils.lerp(poses[from]!.lamp, poses[to]!.lamp, t);
    const focus = folio.current?.focusPoint;
    out.set(focus?.x ?? 0, focus?.y ?? 0.4, focus?.z ?? 0.2);

    if (reducedMotion) return s.lampOn ? level : 0;
    if (!s.lampOn) return 0;

    const { delay, warm, sweep } = motion.lamp.intro;
    intro.current.start ??= time;
    const e = time - intro.current.start - delay;
    let brightness = level;
    if (e < 0) brightness = 0;
    else if (e < warm) brightness = 0.1 * (e / warm);
    else if (e < warm + 0.14) brightness = level * (0.55 + 0.45 * Math.abs(Math.sin((e - warm) * 60)));

    // After the click the light sweeps left → right across the desk, then hands over to the cursor.
    const se = e - warm;
    const sweepAt = (u: number) => out.set(THREE.MathUtils.lerp(-2.6, 2.4, u), 0.2, 1.2 + Math.sin(u * Math.PI) * 0.4);
    if (se < 0) sweepAt(0);
    else if (se < sweep) sweepAt(THREE.MathUtils.smootherstep(se / sweep, 0, 1));
    else {
      const { pointer, camera, raycaster } = getState();
      const blend = Math.min(1, (se - sweep) / 0.8);
      if (cursorTouched.current) {
        raycaster.setFromCamera(pointer, camera);
        if (raycaster.ray.intersectPlane(cursorPlane, hit)) {
          hit.x = THREE.MathUtils.clamp(hit.x, -2.8, 2.8);
          hit.z = THREE.MathUtils.clamp(hit.z, -1.6, 2.4);
          const wgt = motion.lamp.cursorWeight * blend;
          out.lerp(hit, wgt);
        }
      }
      if (blend < 1) {
        const sx = out.clone();
        sweepAt(1);
        out.lerp(sx, blend);
      }
    }
    return brightness;
  };
  const getState = useThree((s) => s.get);

  useFrame(() => {
    const s = useStory.getState();
    const { from, to, t } = chapterBlend(reducedMotion ? Math.round(s.progress) : s.progress);
    const idx = focusSheet(kinds, t < 0.5 ? from : to);
    const sheet = idx >= 0 ? folio.current?.sheets[idx] : undefined;
    if (sheet) sheet.getWorldPosition(DOF_TARGET);
    else DOF_TARGET.set(0, 0.4, 0.3);
    if (dof.current) dof.current.target = DOF_TARGET;

    if (warm && readyFrames.current < 3 && ++readyFrames.current === 3) onReady?.();
  });

  return (
    <>
      <color attach="background" args={[INK_950]} />
      <fog attach="fog" args={[INK_950, 9, 24]} />
      <StudyEnvironment />
      <hemisphereLight args={["#4a3d30", "#0b0a09", 0.28]} />
      <directionalLight position={[4, 5, -5]} intensity={1.1} color="#9fb6d6" />
      <Desk receive={quality.shadows} />

      <group ref={hero}>
        <DeskLamp
          position={[-2.45, 0, -0.95]}
          elbowAt={[-0.05, 2.7, 0.1]}
          headAt={[0.75, 3.9, 1.65]}
          aim={aim}
          castShadows={quality.shadows}
          shadowMapSize={quality.shadowMapSize}
          dust={quality.dust}
        />
        <Folio ref={folio} kinds={kinds} anisotropy={anisotropy} reducedMotion={reducedMotion} castShadows={quality.shadows} brass={brass} />
      </group>

      <Framing subject={hero} instant={reducedMotion} pitch={0.56} fill={0.94} />

      {quality.post && (
        <EffectComposer multisampling={0} enableNormalPass={false}>
          {quality.dof ? <DepthOfField ref={dof} focalLength={0.015} bokehScale={0.9} worldFocusRange={6} /> : <></>}
          <Bloom mipmapBlur luminanceThreshold={0.92} luminanceSmoothing={0.1} intensity={0.8} radius={0.7} />
          <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
          <ChromaticAberration offset={new THREE.Vector2(0.0007, 0.0005)} radialModulation modulationOffset={0.5} />
          <Vignette offset={0.26} darkness={0.66} />
          <Noise premultiply blendFunction={BlendFunction.SCREEN} opacity={0.35} />
          <SMAA />
        </EffectComposer>
      )}
    </>
  );
}

/**
 * Warm-up before the first visible frame: compile every shader without blocking the main thread
 * (KHR_parallel_shader_compile via compileAsync), then upload textures one per frame. Only then does
 * the render loop start, so the page never stalls on one giant first frame.
 */
function WarmUp({ onWarm }: { onWarm: () => void }) {
  const { gl, scene, camera } = useThree();
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        await gl.compileAsync(scene, camera);
      } catch {
        /* fall back to compiling on first render */
      }
      const textures = new Set<THREE.Texture>();
      scene.traverse((o) => {
        const mat = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
        for (const m of Array.isArray(mat) ? mat : mat ? [mat] : []) {
          for (const v of Object.values(m)) if (v && (v as THREE.Texture).isTexture) textures.add(v as THREE.Texture);
        }
      });
      for (const t of textures) {
        if (cancelled) return;
        gl.initTexture(t);
        await new Promise((r) => requestAnimationFrame(r));
      }
      if (!cancelled) onWarm();
    })();
    return () => {
      cancelled = true;
    };
  }, [gl, scene, camera, onWarm]);
  return null;
}

/** Pause rendering while the tab is hidden. */
function PauseWhenHidden() {
  const setFrameloop = useThree((s) => s.setFrameloop);
  useEffect(() => {
    const sync = () => setFrameloop(document.hidden ? "never" : "always");
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, [setFrameloop]);
  return null;
}

export interface ExperienceProps {
  reducedMotion: boolean;
  onReady?: () => void;
}

/** The landing page's canvas: the folio and the lamp, framed into the layout's stage. */
/** Development-only switches for visual debugging, e.g. `/?nopost`. Ignored in production builds. */
const debugFlags = import.meta.env.DEV ? new URLSearchParams(window.location.search) : new URLSearchParams();

export default function Experience({ reducedMotion, onReady }: ExperienceProps) {
  const [warm, setWarm] = useState(false);
  const markWarm = useCallback(() => setWarm(true), []);
  const storeTier = useQuality((s) => s.tier);
  const step = useQuality((s) => s.step);
  // Dev-only: `?tier=high` pins quality (used to capture the no-WebGL fallback stills).
  const pinned = debugFlags.get("tier") as Tier | null;
  const tier = pinned ?? storeTier;
  const quality = useMemo(() => {
    const q = settingsFor(tier);
    if (debugFlags.has("nopost")) q.post = false;
    if (debugFlags.has("nodof")) q.dof = false;
    return q;
  }, [tier]);

  return (
    <Canvas
      className="!fixed inset-0"
      eventSource={document.getElementById("root") ?? undefined}
      eventPrefix="client"
      dpr={quality.dpr}
      shadows={quality.shadows ? { type: THREE.PCFSoftShadowMap } : false}
      flat={quality.post}
      frameloop={warm ? (reducedMotion ? "demand" : "always") : "never"}
      gl={{ antialias: !quality.post, powerPreference: "high-performance", alpha: false, stencil: false }}
      camera={{ fov: 32, near: 0.1, far: 80, position: [0, 6, 14] }}
      onCreated={({ gl }) => {
        gl.toneMapping = quality.post ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping;
        gl.outputColorSpace = THREE.SRGBColorSpace;
      }}
      aria-hidden
    >
      {warm && !reducedMotion && <PauseWhenHidden />}
      {warm && reducedMotion && <InvalidateOnStory />}
      {!pinned && <PerformanceMonitor onDecline={() => step(-1)} onIncline={() => step(1)} flipflops={4} />}
      <Suspense fallback={null}>
        <Scene quality={quality} reducedMotion={reducedMotion} onReady={onReady} warm={warm} />
        {!warm && <WarmUp onWarm={markWarm} />}
      </Suspense>
    </Canvas>
  );
}

/** With `frameloop="demand"` (reduced motion), redraw only when the chapter or simulation changes. */
function InvalidateOnStory() {
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    invalidate();
    const off = useStory.subscribe(() => invalidate());
    const resize = () => invalidate();
    window.addEventListener("resize", resize);
    return () => {
      off();
      window.removeEventListener("resize", resize);
    };
  }, [invalidate]);
  return null;
}
