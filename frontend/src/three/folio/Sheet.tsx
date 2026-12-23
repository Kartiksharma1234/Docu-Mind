import { forwardRef, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { useFrame, type ThreeEvent } from "@react-three/fiber";
import * as THREE from "three";
import { useCursor } from "@/components/ui/cursor-store";
import { fibreNormalMap, SHEET_H, SHEET_T, SHEET_W, type Anchor } from "./print";

/** Mutable per-sheet state written by the Folio each frame and read here (no React re-render). */
export interface SheetState {
  curl: number;
  hovered: boolean;
}

const SEG_X = 20;
const SEG_Z = 28;

/** Gentle page curl: a soft bow across the width plus the near corner lifting like a turned page. */
function bend(base: Float32Array, out: Float32Array, curl: number) {
  for (let i = 0; i < base.length; i += 3) {
    const x = base[i]!;
    const y = base[i + 1]!;
    const z = base[i + 2]!;
    const u = x / SHEET_W + 0.5; // 0 left → 1 right
    const v = z / SHEET_H + 0.5; // 0 top (far) → 1 bottom (near)
    const bow = (u - 0.5) * (u - 0.5) * 0.09;
    const corner = Math.max(0, u + v - 1.15);
    const lift = curl * (bow + corner * corner * 0.55);
    out[i] = x;
    out[i + 1] = y + lift;
    out[i + 2] = z - curl * corner * corner * 0.08;
  }
}

const paperEdge = new THREE.MeshStandardMaterial({ color: "#E3D8C3", roughness: 0.95 });

export interface SheetProps {
  map: THREE.Texture;
  state: SheetState;
  children?: ReactNode;
  castShadow?: boolean;
  onHover?: (hovered: boolean) => void;
}

/**
 * One sheet of paper: a thin box (real thickness) whose top face carries the printed texture.
 * Children are placed in sheet-local space, on the printed face (see `anchorToLocal`).
 */
export const Sheet = forwardRef<THREE.Group, SheetProps>(function Sheet({ map, state, children, castShadow = true, onHover }, ref) {
  const meshRef = useRef<THREE.Mesh>(null);
  const setCursor = useCursor((s) => s.set);

  const geometry = useMemo(() => new THREE.BoxGeometry(SHEET_W, SHEET_T, SHEET_H, SEG_X, 1, SEG_Z), []);
  const base = useMemo(() => Float32Array.from(geometry.attributes.position!.array as Float32Array), [geometry]);
  const lastCurl = useRef(Number.NaN);

  const materials = useMemo(() => {
    const fibre = fibreNormalMap();
    const printed = new THREE.MeshPhysicalMaterial({
      map,
      normalMap: fibre,
      normalScale: new THREE.Vector2(0.16, 0.16),
      roughness: 0.82,
      sheen: 0.45,
      sheenRoughness: 0.85,
      sheenColor: new THREE.Color("#fff1d6"),
    });
    const back = new THREE.MeshStandardMaterial({
      color: "#E9E0CF",
      roughness: 0.9,
      normalMap: fibre,
      normalScale: new THREE.Vector2(0.12, 0.12),
    });
    // BoxGeometry groups: +x, -x, +y (print), -y (back), +z, -z.
    return [paperEdge, paperEdge, printed, back, paperEdge, paperEdge];
  }, [map]);

  useLayoutEffect(() => () => geometry.dispose(), [geometry]);

  useFrame(() => {
    const curl = state.curl;
    if (Math.abs(curl - lastCurl.current) < 1e-4) return;
    lastCurl.current = curl;
    const pos = geometry.attributes.position!;
    bend(base, pos.array as Float32Array, curl);
    pos.needsUpdate = true;
    geometry.computeVertexNormals();
  });

  const over = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    state.hovered = true;
    onHover?.(true);
    setCursor("drag");
  };
  const out = () => {
    state.hovered = false;
    onHover?.(false);
    setCursor(null);
  };

  return (
    <group ref={ref}>
      <mesh
        ref={meshRef}
        geometry={geometry}
        material={materials}
        castShadow={castShadow}
        receiveShadow
        onPointerOver={over}
        onPointerOut={out}
      />
      {children}
    </group>
  );
});

/** Centre (sheet-local) and size of an anchor on the printed face. */
export function anchorToLocal(a: Anchor, lift = 0.0035) {
  return {
    x: (a.x + a.w / 2 - 0.5) * SHEET_W,
    left: (a.x - 0.5) * SHEET_W,
    z: (a.y + a.h / 2 - 0.5) * SHEET_H,
    y: SHEET_T / 2 + lift,
    w: a.w * SHEET_W,
    h: a.h * SHEET_H,
  };
}
