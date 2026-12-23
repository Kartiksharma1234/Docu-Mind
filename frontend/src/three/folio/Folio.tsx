import { forwardRef, useEffect, useMemo, useRef, type MutableRefObject } from "react";
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { Billboard, Line, Text } from "@react-three/drei";
import { easing } from "maath";
import * as THREE from "three";
import type { Line2 } from "three-stdlib";
import monoFont from "@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff?url";
import { motion } from "@/motion.config";
import { useCursor } from "@/components/ui/cursor-store";
import { chapterBlend, chapterWeight, useStory } from "../chapters/useChapter";
import { fibreNormalMap, printedSheet, REVENUE_SERIES, SHEET_H, SHEET_T, SHEET_W, type Anchor, type PrintedSheet } from "./print";
import { buildPoses, type FolioSheetKind } from "./poses";
import { anchorToLocal, Sheet, type SheetState } from "./Sheet";

const AMBER = "#F2A541";
const VERMILION = "#D9452B";
const BOARD_W = 2.36;
const BOARD_H = 3.24;
const BOARD_Z = 0.1;
const COVER_T = 0.026;

const clamp01 = (v: number) => Math.min(Math.max(v, 0), 1);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Live, read-only view of the folio for the rest of the scene (lamp focus, DOF target, QA). */
export interface FolioHandle {
  sheets: THREE.Group[];
  focusPoint: THREE.Vector3;
}

// ------------------------------------------------------------------ cover

function coverLabelTexture() {
  const c = document.createElement("canvas");
  c.width = 1024;
  c.height = 420;
  const g = c.getContext("2d")!;
  g.fillStyle = "#EDE4D3";
  g.fillRect(0, 0, c.width, c.height);
  g.strokeStyle = "rgba(26,23,20,0.55)";
  g.lineWidth = 4;
  g.strokeRect(22, 22, c.width - 44, c.height - 44);
  g.fillStyle = "rgba(26,23,20,0.9)";
  g.font = '500 34px "IBM Plex Mono", monospace';
  (g as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = "8px";
  g.fillText("FOLIO No. 07", 70, 112);
  (g as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = "0px";
  g.font = '400 92px "Fraunces Variable", Georgia, serif';
  g.fillText("Aranya Foods", 70, 245);
  g.font = '400 36px "IBM Plex Sans", sans-serif';
  g.fillStyle = "rgba(82,74,64,0.9)";
  g.fillText("Annual report · contracts · papers · FY2024–25", 70, 330);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function FolioBoard({ coverAngle, brass }: { coverAngle: MutableRefObject<number>; brass: THREE.Material }) {
  const hinge = useRef<THREE.Group>(null);
  const mats = useMemo(() => {
    const fibre = fibreNormalMap();
    const linen = new THREE.MeshStandardMaterial({ color: "#3A3027", roughness: 0.92, normalMap: fibre, normalScale: new THREE.Vector2(0.5, 0.5) });
    const lining = new THREE.MeshStandardMaterial({ color: "#6E5B46", roughness: 0.88, normalMap: fibre, normalScale: new THREE.Vector2(0.35, 0.35) });
    const label = new THREE.MeshStandardMaterial({ map: coverLabelTexture(), roughness: 0.8 });
    return { linen, lining, label };
  }, []);
  useEffect(() => () => Object.values(mats).forEach((m) => m.dispose()), [mats]);

  useFrame(() => {
    if (hinge.current) hinge.current.rotation.x = -(Math.PI / 2 + 0.16) * coverAngle.current;
  });

  const coverY = 0.055 + 6 * SHEET_T * 1.12 + 0.02;
  // Box groups: +x, -x, +y (outside when closed), -y (lining), +z, -z.
  const coverMats = [mats.linen, mats.linen, mats.linen, mats.lining, mats.linen, mats.linen];
  return (
    <group position={[0, 0, BOARD_Z]}>
      <mesh position={[0, 0.016, 0]} material={coverMats} castShadow receiveShadow>
        <boxGeometry args={[BOARD_W, 0.032, BOARD_H]} />
      </mesh>
      {/* Spine strip along the hinge */}
      <mesh position={[0, coverY / 2, -BOARD_H / 2 - 0.012]} material={mats.linen} castShadow>
        <boxGeometry args={[BOARD_W, coverY, 0.03]} />
      </mesh>
      <group ref={hinge} position={[0, coverY, -BOARD_H / 2]}>
        <group position={[0, 0, BOARD_H / 2]}>
          <mesh material={coverMats} castShadow receiveShadow>
            <boxGeometry args={[BOARD_W, COVER_T, BOARD_H]} />
          </mesh>
          <mesh position={[0, COVER_T / 2 + 0.002, 0.45]} rotation={[-Math.PI / 2, 0, 0]} material={mats.label} receiveShadow>
            <planeGeometry args={[1.3, 0.533]} />
          </mesh>
          {/* Brass corner guards on the open edge */}
          {[-1, 1].map((s) => (
            <mesh key={s} position={[s * (BOARD_W / 2 - 0.09), 0, BOARD_H / 2 - 0.09]} material={brass} castShadow>
              <boxGeometry args={[0.2, COVER_T + 0.008, 0.2]} />
            </mesh>
          ))}
        </group>
      </group>
    </group>
  );
}

// ------------------------------------------------------------------ chapter details on the paper

/** A highlighter swipe (glow) or a paper wash (fade) laid over a printed line. */
function Mark({ anchor, weight, mode, strength = 1 }: { anchor: Anchor; weight: () => number; mode: "glow" | "fade"; strength?: number }) {
  const mesh = useRef<THREE.Mesh>(null);
  const amount = useRef(0);
  const at = anchorToLocal(anchor, mode === "glow" ? 0.0035 : 0.004);
  const geometry = useMemo(() => new THREE.PlaneGeometry(1, 1).translate(0.5, 0, 0), []);
  const material = useMemo(
    () =>
      mode === "glow"
        ? new THREE.MeshBasicMaterial({ color: AMBER, transparent: true, opacity: 0, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2 })
        : new THREE.MeshStandardMaterial({ color: "#F1EADC", roughness: 0.85, transparent: true, opacity: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }),
    [mode],
  );
  useEffect(() => () => (geometry.dispose(), material.dispose()), [geometry, material]);
  useFrame((_, delta) => {
    easing.damp(amount, "current", weight(), motion.folio.overlayDamp, delta);
    const a = amount.current;
    if (!mesh.current) return;
    mesh.current.visible = a > 0.002;
    mesh.current.scale.set(Math.max(at.w * (mode === "glow" ? a : 1), 1e-4), at.h, 1);
    material.opacity = (mode === "glow" ? 0.42 : 0.88) * strength * (mode === "glow" ? Math.min(1, a * 1.4) : a);
  });
  return <mesh ref={mesh} geometry={geometry} material={material} position={[at.left, at.y, at.z]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={1} />;
}

/** A hand-drawn ring around a figure, drawn on as the chapter arrives. */
function PenCircle({ anchor, weight }: { anchor: Anchor; weight: () => number }) {
  const line = useRef<Line2>(null);
  const amount = useRef(0);
  const at = anchorToLocal(anchor, 0.006);
  const points = useMemo(() => {
    const pts: [number, number, number][] = [];
    const turns = 1.12;
    const N = 80;
    for (let i = 0; i <= N; i++) {
      const t = (i / N) * turns * Math.PI * 2 - 0.6;
      const wobble = 1 + Math.sin(t * 3.1) * 0.035 + (i / N) * 0.07;
      pts.push([at.x + Math.cos(t) * (at.w / 2 + 0.07) * wobble, at.y, at.z + Math.sin(t) * (at.h / 2 + 0.05) * wobble]);
    }
    return pts;
  }, [at.x, at.y, at.z, at.w, at.h]);
  const total = points.length;
  useFrame((_, delta) => {
    easing.damp(amount, "current", weight(), 0.3, delta);
    const l = line.current;
    if (!l) return;
    const visible = Math.floor(total * amount.current);
    l.visible = visible > 2;
    if (l.visible) l.geometry.instanceCount = visible - 1;
  });
  return <Line ref={line} points={points} color={VERMILION} lineWidth={2.6} transparent opacity={0.95} />;
}

const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();
const tmpMid = new THREE.Vector3();

/** The vermilion thread tying ₹500 cr on one page to ₹550 cr on another. */
function ContradictionThread({ from, to, anchors, weight }: { from: () => THREE.Object3D | null; to: () => THREE.Object3D | null; anchors: [Anchor, Anchor]; weight: () => number }) {
  const line = useRef<Line2>(null);
  const amount = useRef(0);
  const N = 56;
  const buffer = useMemo(() => new Float32Array((N + 1) * 3), []);
  const a = anchorToLocal(anchors[0], 0.01);
  const b = anchorToLocal(anchors[1], 0.01);
  useFrame((_, delta) => {
    easing.damp(amount, "current", weight(), 0.32, delta);
    const l = line.current;
    const A = from();
    const B = to();
    if (!l || !A || !B) return;
    A.localToWorld(tmpA.set(a.x + a.w / 2, a.y, a.z));
    B.localToWorld(tmpB.set(b.left - 0.02, b.y, b.z));
    tmpMid.addVectors(tmpA, tmpB).multiplyScalar(0.5);
    tmpMid.y -= 0.32;
    tmpMid.z += 0.45;
    // The line lives inside the turntable; bring the world-space points into its parent's space.
    if (l.parent) {
      l.parent.worldToLocal(tmpA);
      l.parent.worldToLocal(tmpB);
      l.parent.worldToLocal(tmpMid);
    }
    const visible = Math.max(2, Math.round(N * amount.current));
    for (let i = 0; i <= N; i++) {
      const t = Math.min(i, visible) / N;
      const u = 1 - t;
      buffer[i * 3] = u * u * tmpA.x + 2 * u * t * tmpMid.x + t * t * tmpB.x;
      buffer[i * 3 + 1] = u * u * tmpA.y + 2 * u * t * tmpMid.y + t * t * tmpB.y;
      buffer[i * 3 + 2] = u * u * tmpA.z + 2 * u * t * tmpMid.z + t * t * tmpB.z;
    }
    l.geometry.setPositions(buffer);
    l.visible = amount.current > 0.02;
  });
  const init = useMemo(() => Array.from({ length: N + 1 }, (_, i) => [i * 0.01, 0, 0] as [number, number, number]), []);
  return <Line ref={line} points={init} color={VERMILION} lineWidth={2.2} transparent opacity={0.95} />;
}

/** Numbers lifting off the P&L as bars standing on the paper; Simulate adds a projected year. */
function Bars({ field, weight, projectWeight }: { field: Anchor; weight: () => number; projectWeight: () => number }) {
  const at = anchorToLocal(field, 0);
  const series = REVENUE_SERIES;
  const slots = series.length + 1;
  const slot = at.w / slots;
  const bw = slot * 0.5;
  const maxH = 1.05;
  const bars = useRef<(THREE.Mesh | null)[]>([]);
  const labels = useRef<(THREE.Group | null)[]>([]);
  const projText = useRef<{ text: string } | null>(null);
  const heights = useRef(new Array<number>(slots).fill(0));
  const geometry = useMemo(() => new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), []);
  const mats = useMemo(
    () => ({
      past: new THREE.MeshPhysicalMaterial({ color: "#E8DDC6", roughness: 0.7, sheen: 0.3, sheenColor: new THREE.Color("#fff1d6"), emissive: new THREE.Color("#6b5236"), emissiveIntensity: 0.55 }),
      now: new THREE.MeshPhysicalMaterial({ color: AMBER, roughness: 0.42, emissive: new THREE.Color(AMBER), emissiveIntensity: 0.12 }),
      proj: new THREE.MeshPhysicalMaterial({ color: AMBER, roughness: 0.3, transparent: true, opacity: 0.45, emissive: new THREE.Color(AMBER), emissiveIntensity: 0.2, depthWrite: false }),
    }),
    [],
  );
  useEffect(() => () => (geometry.dispose(), Object.values(mats).forEach((m) => m.dispose())), [geometry, mats]);

  useFrame((_, delta) => {
    const w = weight();
    const pw = projectWeight();
    const growth = useStory.getState().growth;
    const projected = 500 * (1 + growth);
    const scaleMax = Math.max(500, projected * pw) * 1.12;
    for (let i = 0; i < slots; i++) {
      const value = i < series.length ? series[i]!.value : projected;
      const presence = i < series.length ? w : pw;
      const target = (value / scaleMax) * maxH * clamp01(presence * 1.25 - i * 0.04);
      const h = heights.current;
      h[i] = h[i]! + (target - h[i]!) * (1 - Math.exp(-delta / (motion.folio.barDamp * 0.5)));
      const bar = bars.current[i];
      if (bar) {
        bar.scale.y = Math.max(h[i]!, 1e-4);
        bar.visible = h[i]! > 0.004;
      }
      const label = labels.current[i];
      if (label) {
        label.position.y = at.y + h[i]! + 0.1;
        label.visible = h[i]! > 0.05 && presence > 0.6;
      }
    }
    const label = projected.toFixed(0);
    if (projText.current && projText.current.text !== label) projText.current.text = label;
  });

  return (
    <group>
      {Array.from({ length: slots }, (_, i) => {
        const x = at.left + slot * (i + 0.5);
        const isProj = i === series.length;
        const material = isProj ? mats.proj : i === series.length - 1 ? mats.now : mats.past;
        const year = isProj ? "FY26E" : series[i]!.year;
        return (
          <group key={i}>
            <mesh
              ref={(m) => (bars.current[i] = m)}
              geometry={geometry}
              material={material}
              position={[x, at.y + SHEET_T / 2, at.z]}
              scale={[bw, 1e-4, bw * 0.9]}
              castShadow
              receiveShadow
            />
            <group ref={(g) => (labels.current[i] = g)} position={[x, at.y, at.z]}>
              <Billboard>
                <Text
                  ref={isProj ? (t: unknown) => (projText.current = t as { text: string }) : undefined}
                  font={monoFont}
                  fontSize={0.075}
                  color={isProj || i === series.length - 1 ? "#F6BD6B" : "#EFE8DA"}
                  anchorX="center"
                  anchorY="bottom"
                >
                  {isProj ? "560" : series[i]!.value.toFixed(0)}
                </Text>
              </Billboard>
            </group>
            <Text
              font={monoFont}
              fontSize={0.06}
              color="#3A342D"
              position={[x, at.y + SHEET_T / 2 + 0.004, at.z + at.h / 2 - 0.08]}
              rotation={[-Math.PI / 2, 0, 0]}
              anchorX="center"
              anchorY="middle"
            >
              {year}
            </Text>
          </group>
        );
      })}
    </group>
  );
}

// ------------------------------------------------------------------ the folio

export interface FolioProps {
  kinds: FolioSheetKind[];
  anisotropy: number;
  reducedMotion: boolean;
  castShadows: boolean;
  brass: THREE.Material;
}

const STAGGER = motion.folio.stagger;

export const Folio = forwardRef<FolioHandle, FolioProps>(function Folio({ kinds, anisotropy, reducedMotion, castShadows, brass }, ref) {
  const poses = useMemo(() => buildPoses(kinds), [kinds]);
  const printed = useMemo(() => {
    const out = {} as Record<FolioSheetKind, PrintedSheet>;
    for (const k of kinds) {
      out[k] = printedSheet(k, anisotropy);
      out[k].texture.anisotropy = anisotropy;
    }
    return out;
  }, [kinds, anisotropy]);
  const sheetRefs = useRef<(THREE.Group | null)[]>([]);
  const states = useMemo<SheetState[]>(() => kinds.map(() => ({ curl: 0, hovered: false })), [kinds]);
  const hoverAmt = useRef(kinds.map(() => 0));
  const coverAngle = useRef(0);
  const turntable = useRef<THREE.Group>(null);
  const drag = useRef({ active: false, x: 0, y: 0, yaw: 0, pitch: 0, vYaw: 0, vPitch: 0 });
  const focusPoint = useMemo(() => new THREE.Vector3(), []);
  const setCursor = useCursor((s) => s.set);
  const { gl } = useThree();

  useEffect(() => {
    if (typeof ref === "function") return;
    if (ref) ref.current = { sheets: sheetRefs.current.filter(Boolean) as THREE.Group[], focusPoint };
  });

  // Drag to rotate: horizontal drags turn the folio; vertical scroll gestures are left to the page.
  useEffect(() => {
    const d = drag.current;
    const move = (e: PointerEvent) => {
      if (!d.active) return;
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      d.x = e.clientX;
      d.y = e.clientY;
      d.vYaw = dx * motion.folio.drag.sensitivity;
      d.vPitch = dy * motion.folio.drag.sensitivity * 0.5;
      d.yaw += d.vYaw;
      d.pitch += d.vPitch;
    };
    const up = () => {
      d.active = false;
      gl.domElement.style.cursor = "";
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
  }, [gl]);

  const onDown = (e: ThreeEvent<PointerEvent>) => {
    if (reducedMotion) return;
    e.stopPropagation();
    const d = drag.current;
    d.active = true;
    d.x = e.nativeEvent.clientX;
    d.y = e.nativeEvent.clientY;
    d.vYaw = d.vPitch = 0;
  };

  const target = useMemo(() => ({ p: new THREE.Vector3(), r: new THREE.Euler(0, 0, 0, "YXZ") }), []);

  useFrame((state, delta) => {
    const { progress } = useStory.getState();
    const p = reducedMotion ? Math.round(progress) : progress;
    const { from, to, t } = chapterBlend(p);
    const A = poses[from]!;
    const B = poses[to]!;
    const moving = from !== to && t > 0 && t < 1;
    const time = state.clock.elapsedTime;
    const n = kinds.length;

    // Cover leads when opening, trails when closing so it never cuts through the paper.
    const opening = B.cover > A.cover;
    const tc = opening ? clamp01(t / 0.55) : clamp01((t - 0.4) / 0.6);
    coverAngle.current = lerp(A.cover, B.cover, tc);

    for (let i = 0; i < n; i++) {
      const g = sheetRefs.current[i];
      if (!g) continue;
      const order = opening ? i : n - 1 - i;
      const ti = clamp01((t - order * STAGGER) / (1 - (n - 1) * STAGGER));
      const a = A.sheets[i]!;
      const b = B.sheets[i]!;
      const arc = moving ? Math.sin(Math.PI * ti) * motion.folio.arcLift * (0.65 + (0.35 * i) / n) : 0;
      const breathe = reducedMotion ? 0 : Math.sin(time * motion.folio.breathe.speed + i * 1.7) * motion.folio.breathe.amplitude;
      const hoverTarget = states[i]!.hovered && !reducedMotion ? 1 : 0;
      hoverAmt.current[i] = hoverAmt.current[i]! + (hoverTarget - hoverAmt.current[i]!) * (1 - Math.exp(-delta / motion.folio.hoverDamp));
      const hover = hoverAmt.current[i]! * motion.folio.hoverLift;

      target.p.set(lerp(a.p[0], b.p[0], ti), lerp(a.p[1], b.p[1], ti) + arc + breathe + hover, lerp(a.p[2], b.p[2], ti));
      target.r.set(
        lerp(a.r[0], b.r[0], ti) - hover * 0.5,
        lerp(a.r[1], b.r[1], ti),
        lerp(a.r[2], b.r[2], ti) + (reducedMotion ? 0 : Math.sin(time * 0.37 + i) * 0.004),
        "YXZ",
      );
      states[i]!.curl = lerp(a.curl, b.curl, ti) + (moving ? Math.sin(Math.PI * ti) * 0.35 : 0);

      if (reducedMotion) {
        g.position.copy(target.p);
        g.rotation.copy(target.r);
      } else {
        easing.damp3(g.position, target.p, motion.folio.sheetDamp, delta);
        easing.dampE(g.rotation, target.r, motion.folio.sheetDamp, delta);
      }
    }

    // Turntable: drag with inertia, clamped, easing home when let go.
    const d = drag.current;
    const tt = turntable.current;
    if (tt) {
      if (!d.active) {
        d.yaw += d.vYaw;
        d.pitch += d.vPitch;
        d.vYaw *= motion.folio.drag.inertia;
        d.vPitch *= motion.folio.drag.inertia;
        if (Math.abs(d.vYaw) < 1e-4) d.yaw *= motion.folio.drag.returnDamp + (1 - motion.folio.drag.returnDamp) * 0.9;
        if (Math.abs(d.vPitch) < 1e-4) d.pitch *= motion.folio.drag.returnDamp;
      }
      const { maxYaw, maxPitch } = motion.folio.drag;
      d.yaw = Math.min(Math.max(d.yaw, -maxYaw), maxYaw);
      d.pitch = Math.min(Math.max(d.pitch, -maxPitch), maxPitch);
      tt.rotation.y = d.yaw;
      tt.rotation.x = d.pitch;
    }

    focusPoint.set(lerp(A.focus[0], B.focus[0], t), lerp(A.focus[1], B.focus[1], t), lerp(A.focus[2], B.focus[2], t));
  });

  const sheetObj = (kind: FolioSheetKind) => () => sheetRefs.current[kinds.indexOf(kind)] ?? null;
  const w = (chapter: number) => () => chapterWeight(reducedMotion ? Math.round(useStory.getState().progress) : useStory.getState().progress, chapter);
  const analyseWeight = () => Math.max(w(4)(), w(5)());

  return (
    <group
      ref={turntable}
      position={[0, 0, BOARD_Z]}
      onPointerDown={onDown}
      onPointerOver={() => !reducedMotion && setCursor("drag")}
      onPointerOut={() => setCursor(null)}
    >
      <group position={[0, 0, -BOARD_Z]}>
        <FolioBoard coverAngle={coverAngle} brass={brass} />
        {kinds.map((kind, i) => {
          const sheet = printed[kind];
          const anchors = sheet.anchors;
          return (
            <Sheet key={kind} ref={(g) => (sheetRefs.current[i] = g)} map={sheet.texture} state={states[i]!} castShadow={castShadows}>
              {kind === "pnl" && (
                <>
                  <Mark anchor={anchors.revenueRow!} weight={w(1)} mode="glow" />
                  <Mark anchor={anchors.revenue!} weight={w(3)} mode="glow" strength={0.8} />
                  <Bars field={anchors.barField!} weight={analyseWeight} projectWeight={w(5)} />
                </>
              )}
              {kind === "letter" && (
                <>
                  <Mark anchor={anchors.claim!} weight={w(3)} mode="glow" strength={0.55} />
                  <PenCircle anchor={anchors.claim!} weight={() => clamp01(w(3)() * 1.6 - 0.6)} />
                </>
              )}
              {kind === "contractA" && (
                <>
                  <Mark anchor={anchors.c71b!} weight={w(2)} mode="glow" strength={0.55} />
                  <Mark anchor={anchors.c81c!} weight={w(2)} mode="glow" strength={0.55} />
                  <Mark anchor={anchors.c73a!} weight={w(2)} mode="fade" />
                  <Mark anchor={anchors.c73b!} weight={w(2)} mode="fade" />
                </>
              )}
              {kind === "contractB" && (
                <>
                  <Mark anchor={anchors.c71b!} weight={w(2)} mode="glow" />
                  <Mark anchor={anchors.c81c!} weight={w(2)} mode="glow" />
                </>
              )}
            </Sheet>
          );
        })}
        {kinds.includes("pnl") && kinds.includes("letter") && (
          <ContradictionThread
            from={sheetObj("pnl")}
            to={sheetObj("letter")}
            anchors={[printed.pnl.anchors.revenue!, printed.letter.anchors.claim!]}
            weight={() => clamp01(w(3)() * 1.4 - 0.25)}
          />
        )}
      </group>
    </group>
  );
});

export { SHEET_W, SHEET_H };
