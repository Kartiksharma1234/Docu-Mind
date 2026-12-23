import { useMemo, useRef, type RefObject } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { useStage } from "./stage";

const corner = new THREE.Vector3();
const box = new THREE.Box3();
const meshBox = new THREE.Box3();

/** World bounds of the visible solid parts of `root` (skips beams, dust and anything marked noBounds). */
function solidBounds(root: THREE.Object3D, out: THREE.Box3) {
  out.makeEmpty();
  const walk = (o: THREE.Object3D) => {
    if (!o.visible || o.userData.noBounds) return;
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh && mesh.geometry && !(o as unknown as { isLine2?: boolean }).isLine2) {
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      meshBox.copy(mesh.geometry.boundingBox!).applyMatrix4(mesh.matrixWorld);
      out.union(meshBox);
    }
    for (const c of o.children) walk(c);
  };
  walk(root);
  return out;
}

export interface FramingProps {
  subject: RefObject<THREE.Object3D>;
  /** Camera elevation above the look target, radians. */
  pitch?: number;
  /** Fraction of the stage the object may fill. */
  fill?: number;
  minDistance?: number;
  maxDistance?: number;
  /** Snap instead of easing (reduced motion, first frame). */
  instant?: boolean;
}

/**
 * Keeps the subject inside the stage rectangle published by the layout:
 *  - shifts the projection centre onto the stage (camera.setViewOffset), and
 *  - dollies the camera until the subject's projected bounds fit, easing so it never jumps.
 * Exposes the subject's on-screen box as `window.__heroBounds` in development (used by QA).
 */
export function Framing({ subject, pitch = 0.4, fill = 0.9, minDistance = 5, maxDistance = 40, instant = false }: FramingProps) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const scene = useThree((s) => s.scene);
  const size = useThree((s) => s.size);
  const distance = useRef(14);
  const look = useMemo(() => new THREE.Vector3(0, 1.1, 0.2), []);
  const centre = useMemo(() => new THREE.Vector3(), []);
  const first = useRef(true);

  useFrame((_, delta) => {
    const root = subject.current;
    if (!root) return;
    const W = size.width;
    const H = size.height;
    const rect = useStage.getState().rect ?? { x: 0, y: 0, width: W, height: H };
    const cx = rect.x + rect.width / 2;
    const cy = rect.y + rect.height / 2;
    camera.setViewOffset(W, H, W / 2 - cx, H / 2 - cy, W, H);

    solidBounds(root, box);
    if (box.isEmpty()) return;
    box.getCenter(centre);

    // Measure the current projection relative to the stage centre.
    camera.updateMatrixWorld();
    let mx = 0;
    let my = 0;
    for (let i = 0; i < 8; i++) {
      corner.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z);
      corner.project(camera);
      // Pixel position in the viewport, measured from the stage centre in stage half-sizes.
      const sx = ((corner.x * 0.5 + 0.5) * W - cx) / (rect.width / 2);
      const sy = ((-corner.y * 0.5 + 0.5) * H - cy) / (rect.height / 2);
      mx = Math.max(mx, Math.abs(sx));
      my = Math.max(my, Math.abs(sy));
    }
    const over = Math.max(mx, my) / fill;
    const want = Math.min(Math.max(distance.current * (Number.isFinite(over) && over > 0 ? over : 1), minDistance), maxDistance);
    const k = first.current || instant ? 1 : 1 - Math.exp(-delta / 0.45);
    distance.current += (want - distance.current) * k;
    look.lerp(centre, first.current || instant ? 1 : 1 - Math.exp(-delta / 0.6));
    first.current = false;

    camera.position.set(look.x, look.y + Math.sin(pitch) * distance.current, look.z + Math.cos(pitch) * distance.current);
    camera.lookAt(look);
    // Fog follows the framing distance: it softens the far room, never the subject.
    const fog = scene.fog as THREE.Fog | null;
    if (fog?.isFog) {
      fog.near = distance.current + 2.5;
      fog.far = distance.current + 16;
    }

    if (import.meta.env.DEV) {
      let l = Infinity, r = -Infinity, t = Infinity, b = -Infinity;
      for (let i = 0; i < 8; i++) {
        corner.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z);
        corner.project(camera);
        const px = (corner.x * 0.5 + 0.5) * W;
        const py = (-corner.y * 0.5 + 0.5) * H;
        l = Math.min(l, px); r = Math.max(r, px); t = Math.min(t, py); b = Math.max(b, py);
      }
      (window as unknown as { __heroBounds?: unknown }).__heroBounds = { left: l, right: r, top: t, bottom: b };
    }
  });
  return null;
}
