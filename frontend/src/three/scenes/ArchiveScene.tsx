import { Suspense, useEffect, useMemo, useRef } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { DepthOfField, EffectComposer, Noise, ToneMapping, Vignette } from "@react-three/postprocessing";
import { BlendFunction, ToneMappingMode } from "postprocessing";
import { suspend } from "suspend-react";
import * as THREE from "three";
import { INK_950, StudyEnvironment } from "../Experience";
import { ensurePrintFonts, printedSheet, SHEET_H, SHEET_W } from "../folio/print";
import { Sheet, type SheetState } from "../folio/Sheet";
import { settingsFor, useQuality } from "../quality";

function mulberry(seed: number) {
  let a = seed;
  return () => ((a = (a * 16807) % 2147483647) / 2147483647);
}

/** Shelves of paper stacks and archive boxes receding into the dark. Instanced, so it's cheap. */
function Shelves() {
  const { stacks, boxes, planks } = useMemo(() => {
    const rand = mulberry(11);
    const stacks: THREE.Matrix4[] = [];
    const boxes: THREE.Matrix4[] = [];
    const planks: THREE.Matrix4[] = [];
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const rows = [
      { y: -1.6, z: -5 },
      { y: 0.7, z: -6.5 },
      { y: 3.0, z: -8 },
      { y: -0.5, z: -11 },
      { y: 2.2, z: -13 },
    ];
    for (const row of rows) {
      planks.push(new THREE.Matrix4().compose(new THREE.Vector3(0, row.y - 0.06, row.z), q, new THREE.Vector3(24, 0.1, 1.4)));
      let x = -11;
      while (x < 11) {
        const kind = rand();
        if (kind < 0.62) {
          const h = 0.25 + rand() * 0.85;
          const w = 0.9 + rand() * 0.35;
          q.setFromEuler(new THREE.Euler(0, (rand() - 0.5) * 0.12, 0));
          stacks.push(m.compose(new THREE.Vector3(x + w / 2, row.y + h / 2, row.z + (rand() - 0.5) * 0.25), q, new THREE.Vector3(w, h, 1.15)).clone());
          x += w + 0.08 + rand() * 0.25;
        } else {
          const w = 0.55 + rand() * 0.2;
          q.setFromEuler(new THREE.Euler(0, (rand() - 0.5) * 0.06, 0));
          boxes.push(m.compose(new THREE.Vector3(x + w / 2, row.y + 0.6, row.z), q, new THREE.Vector3(w, 1.2, 1.2)).clone());
          x += w + 0.05;
        }
      }
    }
    return { stacks, boxes, planks };
  }, []);

  const paper = useMemo(() => new THREE.MeshStandardMaterial({ color: "#9C917C", roughness: 0.95 }), []);
  const board = useMemo(() => new THREE.MeshStandardMaterial({ color: "#3A2D21", roughness: 0.85 }), []);
  const wood = useMemo(() => new THREE.MeshStandardMaterial({ color: "#2A2018", roughness: 0.8 }), []);
  const geo = useMemo(() => new THREE.BoxGeometry(1, 1, 1), []);
  const refs = useRef<(THREE.InstancedMesh | null)[]>([]);

  useEffect(() => {
    [stacks, boxes, planks].forEach((list, k) => {
      const mesh = refs.current[k];
      if (!mesh) return;
      list.forEach((mat, i) => mesh.setMatrixAt(i, mat));
      mesh.instanceMatrix.needsUpdate = true;
    });
  }, [stacks, boxes, planks]);
  useEffect(() => () => [paper, board, wood, geo].forEach((d) => d.dispose()), [paper, board, wood, geo]);

  return (
    <>
      <instancedMesh ref={(m) => (refs.current[0] = m)} args={[geo, paper, stacks.length]} />
      <instancedMesh ref={(m) => (refs.current[1] = m)} args={[geo, board, boxes.length]} />
      <instancedMesh ref={(m) => (refs.current[2] = m)} args={[geo, wood, planks.length]} />
    </>
  );
}

const ndc = new THREE.Vector3();
const lampTarget = new THREE.Vector3();

/** A sheet waiting above the empty archive's drop area (tracked from the DOM each frame). */
function WaitingSheet({ reducedMotion }: { reducedMotion: boolean }) {
  suspend(ensurePrintFonts, ["print-fonts"]);
  const gl = useThree((s) => s.gl);
  const map = useMemo(() => printedSheet("pnl", Math.min(gl.capabilities.getMaxAnisotropy(), 8)).texture, [gl]);
  const g = useRef<THREE.Group>(null);
  const state = useMemo<SheetState>(() => ({ curl: 0.18, hovered: false }), []);
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const size = useThree((s) => s.size);

  useFrame(({ clock }) => {
    const group = g.current;
    const el = document.querySelector<HTMLElement>("[data-waiting-sheet]");
    if (!group) return;
    group.visible = Boolean(el);
    if (!el) return;
    const r = el.getBoundingClientRect();
    const distance = 4.2;
    ndc.set(((r.left + r.width / 2) / size.width) * 2 - 1, -((r.top + r.height / 2) / size.height) * 2 + 1, 0.5).unproject(camera);
    ndc.sub(camera.position).normalize().multiplyScalar(distance).add(camera.position);
    group.position.copy(ndc);
    // Scale so the sheet's height matches the slot's height on screen.
    const visibleH = 2 * distance * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const s = ((r.height / size.height) * visibleH) / SHEET_H;
    group.scale.setScalar(Math.min(s, ((r.width / size.width) * visibleH * camera.aspect) / SHEET_W));
    const t = reducedMotion ? 0 : clock.elapsedTime;
    group.rotation.set(Math.PI / 2 - 0.12 + Math.sin(t * 0.6) * 0.04, Math.sin(t * 0.35) * 0.18, 0.04 + Math.sin(t * 0.5) * 0.03);
    group.position.y += Math.sin(t * 0.9) * 0.03;
  });

  return (
    <group ref={g}>
      <Sheet map={map} state={state} castShadow={false} />
      {/* Its own small reading light, so the waiting sheet is the one lit thing in the room. */}
      <spotLight position={[-0.6, 2.6, 2.2]} angle={0.7} penumbra={0.9} intensity={9} distance={7} decay={1.4} color="#FFC27A" />
    </group>
  );
}

/** The cursor as a soft lamp: a warm point light that follows the pointer across the shelves. */
function CursorLamp({ reducedMotion }: { reducedMotion: boolean }) {
  const light = useRef<THREE.PointLight>(null);
  const { camera, invalidate } = useThree();
  const pointer = useRef({ x: 0.2, y: 0.1, moved: false });
  useEffect(() => {
    const move = (e: PointerEvent) => {
      pointer.current = { x: (e.clientX / window.innerWidth) * 2 - 1, y: -(e.clientY / window.innerHeight) * 2 + 1, moved: true };
      invalidate();
    };
    window.addEventListener("pointermove", move, { passive: true });
    return () => window.removeEventListener("pointermove", move);
  }, [invalidate]);
  useFrame((_, delta) => {
    const l = light.current;
    if (!l) return;
    lampTarget.set(pointer.current.x, pointer.current.y, 0.5).unproject(camera).sub(camera.position).normalize().multiplyScalar(7).add(camera.position);
    const k = reducedMotion ? 1 : 1 - Math.exp(-delta / 0.18);
    l.position.lerp(lampTarget, k);
    if (l.position.distanceToSquared(lampTarget) > 1e-4) invalidate();
  });
  return <pointLight ref={light} color="#FFC27A" intensity={7} distance={8} decay={1.7} position={[2, 1, -2]} />;
}

/** Keeps a continuous frame loop only while something on screen is animating. */
function LoopWhile({ active }: { active: boolean }) {
  const setFrameloop = useThree((s) => s.setFrameloop);
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    setFrameloop(active && !document.hidden ? "always" : "demand");
    invalidate();
    const vis = () => setFrameloop(active && !document.hidden ? "always" : "demand");
    const redraw = () => invalidate();
    document.addEventListener("visibilitychange", vis);
    window.addEventListener("resize", redraw);
    window.addEventListener("scroll", redraw, { passive: true });
    return () => {
      document.removeEventListener("visibilitychange", vis);
      window.removeEventListener("resize", redraw);
      window.removeEventListener("scroll", redraw);
    };
  }, [active, setFrameloop, invalidate]);
  return null;
}

export interface ArchiveSceneProps {
  /** True while the archive is empty and the waiting sheet should float. */
  waiting: boolean;
  reducedMotion: boolean;
}

/** The Archive's quiet background: renders on demand, never competes with the table on top. */
export default function ArchiveScene({ waiting, reducedMotion }: ArchiveSceneProps) {
  const tier = useQuality((s) => s.tier);
  const quality = settingsFor(tier);
  return (
    <Canvas
      className="!fixed inset-0"
      style={{ pointerEvents: "none" }}
      dpr={Math.min(quality.dpr, 1.5)}
      flat
      frameloop="demand"
      gl={{ antialias: false, alpha: false, powerPreference: "low-power" }}
      camera={{ fov: 36, near: 0.1, far: 40, position: [0, 1.0, 8] }}
      onCreated={({ camera }) => camera.lookAt(0, 0.8, -6)}
      aria-hidden
    >
      <LoopWhile active={waiting && !reducedMotion} />
      <color attach="background" args={[INK_950]} />
      <fog attach="fog" args={[INK_950, 9, 20]} />
      <StudyEnvironment intensity={0.12} />
      <ambientLight intensity={0.06} />
      <CursorLamp reducedMotion={reducedMotion} />
      <Shelves />
      <Suspense fallback={null}>{waiting && <WaitingSheet reducedMotion={reducedMotion} />}</Suspense>
      <EffectComposer multisampling={0} enableNormalPass={false}>
        {quality.tier !== "low" ? <DepthOfField worldFocusDistance={4.2} worldFocusRange={2.2} bokehScale={4.5} /> : <></>}
        <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
        <Vignette offset={0.25} darkness={0.75} />
        <Noise premultiply blendFunction={BlendFunction.SCREEN} opacity={0.3} />
      </EffectComposer>
    </Canvas>
  );
}
