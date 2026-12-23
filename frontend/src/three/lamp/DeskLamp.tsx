import { useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { easing } from "maath";
import * as THREE from "three";
import { motion } from "@/motion.config";
import { createConeMaterial, createDust } from "../effects/lightCone";

export const LAMP_WARM = "#FFC27A";
export const BEAM_ANGLE = 0.6;
const BEAM_LENGTH = 4.4;

/** Brushed brass: high metalness, mid roughness, anisotropic streaks along the turning direction. */
export function useBrass() {
  return useMemo(
    () =>
      new THREE.MeshPhysicalMaterial({
        color: "#B8893E",
        metalness: 0.92,
        roughness: 0.34,
        anisotropy: 0.7,
        clearcoat: 0.18,
        clearcoatRoughness: 0.45,
      }),
    [],
  );
}

/** A cylinder spanning two points (arm segments, rods). */
function Rod({ from, to, radius, material }: { from: THREE.Vector3; to: THREE.Vector3; radius: number; material: THREE.Material }) {
  const { position, quaternion, length } = useMemo(() => {
    const dir = new THREE.Vector3().subVectors(to, from);
    return {
      position: new THREE.Vector3().addVectors(from, to).multiplyScalar(0.5),
      quaternion: new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize()),
      length: dir.length(),
    };
  }, [from, to]);
  return (
    <mesh position={position} quaternion={quaternion} material={material} castShadow>
      <cylinderGeometry args={[radius, radius, length, 20]} />
    </mesh>
  );
}

function Joint({ at, material, r = 0.065 }: { at: THREE.Vector3; material: THREE.Material; r?: number }) {
  return (
    <group position={at}>
      <mesh material={material} castShadow>
        <sphereGeometry args={[r, 24, 16]} />
      </mesh>
      <mesh material={material} rotation={[0, 0, Math.PI / 2]} castShadow>
        <cylinderGeometry args={[r * 0.55, r * 0.55, r * 3.2, 16]} />
      </mesh>
    </group>
  );
}

/** The shade's outline, turned on a lathe: a narrow neck flaring into a bell with a rolled lip. */
function shadeProfile(): THREE.Vector2[] {
  const pts: THREE.Vector2[] = [];
  pts.push(new THREE.Vector2(0.0, 0.0));
  pts.push(new THREE.Vector2(0.075, 0.0));
  pts.push(new THREE.Vector2(0.085, 0.05));
  pts.push(new THREE.Vector2(0.1, 0.11));
  for (let i = 0; i <= 14; i++) {
    const t = i / 14;
    pts.push(new THREE.Vector2(0.1 + Math.pow(t, 1.35) * 0.33, 0.11 + t * 0.48));
  }
  pts.push(new THREE.Vector2(0.445, 0.6));
  pts.push(new THREE.Vector2(0.45, 0.615));
  return pts;
}

export interface DeskLampProps {
  /** Lamp base in world space. */
  position: [number, number, number];
  /** Where the head pivots, relative to the base. */
  headAt: [number, number, number];
  elbowAt: [number, number, number];
  /** Called every frame for the point the head should aim at (world) and the lamp's 0…1 brightness. */
  aim: (out: THREE.Vector3, time: number) => number;
  shadowMapSize?: number;
  castShadows?: boolean;
  dust?: number;
  intensity?: number;
}

export function DeskLamp({
  position,
  headAt,
  elbowAt,
  aim,
  shadowMapSize = 2048,
  castShadows = true,
  dust = 420,
  intensity = 16,
}: DeskLampProps) {
  const brass = useBrass();
  const head = useRef<THREE.Group>(null);
  const spot = useRef<THREE.SpotLight>(null);
  const target = useRef<THREE.Object3D>(null);
  const brightness = useRef(0);
  const aimPoint = useMemo(() => new THREE.Vector3(), []);
  const headWorld = useMemo(() => new THREE.Vector3(), []);
  const look = useMemo(() => new THREE.Object3D(), []);
  const size = useThree((s) => s.size);

  const shade = useMemo(() => new THREE.LatheGeometry(shadeProfile(), 72), []);
  const inner = useMemo(
    () => new THREE.MeshStandardMaterial({ color: "#F4E6CC", roughness: 0.55, emissive: new THREE.Color(LAMP_WARM), emissiveIntensity: 0, side: THREE.BackSide }),
    [],
  );
  const bulb = useMemo(() => new THREE.MeshBasicMaterial({ color: new THREE.Color(LAMP_WARM), toneMapped: false }), []);
  const cone = useMemo(() => {
    const g = new THREE.ConeGeometry(Math.tan(BEAM_ANGLE * 0.82) * BEAM_LENGTH, BEAM_LENGTH, 64, 1, true);
    g.translate(0, -BEAM_LENGTH / 2, 0);
    g.rotateX(-Math.PI / 2);
    return g;
  }, []);
  const coneMat = useMemo(() => createConeMaterial(LAMP_WARM), []);
  const motes = useMemo(() => createDust(dust, BEAM_LENGTH * 0.92, Math.tan(BEAM_ANGLE * 0.8)), [dust]);
  const cable = useMemo(
    () =>
      new THREE.TubeGeometry(
        new THREE.CatmullRomCurve3([
          new THREE.Vector3(-0.3, 0.05, -0.05),
          new THREE.Vector3(-0.9, 0.015, -0.35),
          new THREE.Vector3(-1.7, 0.012, -1.4),
          new THREE.Vector3(-2.4, 0.012, -3.2),
        ]),
        64,
        0.018,
        8,
      ),
    [],
  );
  const cableMat = useMemo(() => new THREE.MeshStandardMaterial({ color: "#1d1915", roughness: 0.6 }), []);

  const base = useMemo(() => new THREE.Vector3(0, 0.17, 0), []);
  const elbow = useMemo(() => new THREE.Vector3(...elbowAt), [elbowAt]);
  const pivot = useMemo(() => new THREE.Vector3(...headAt), [headAt]);

  useEffect(() => {
    if (spot.current && target.current) spot.current.target = target.current;
  }, []);

  useEffect(
    () => () => {
      for (const d of [shade, inner, bulb, cone, coneMat, motes.geometry, motes.material, cable, cableMat]) d.dispose();
    },
    [shade, inner, bulb, cone, coneMat, motes, cable, cableMat],
  );

  useFrame((state, delta) => {
    const g = head.current;
    if (!g) return;
    const want = aim(aimPoint, state.clock.elapsedTime);
    easing.damp(brightness, "current", want, motion.lamp.intensityDamp * (want > brightness.current ? 0.35 : 1), delta);
    const b = brightness.current;

    g.getWorldPosition(headWorld);
    look.position.copy(headWorld);
    look.lookAt(aimPoint);
    // Parent space of the head is the lamp group (not rotated), so the world look-rotation applies directly.
    easing.dampQ(g.quaternion, look.quaternion, motion.lamp.headDamp, delta);

    if (spot.current) spot.current.intensity = intensity * b;
    inner.emissiveIntensity = 0.9 * b;
    bulb.color.set(LAMP_WARM).multiplyScalar(0.25 + 7.5 * b);
    coneMat.uniforms.uIntensity!.value = b;
    motes.material.uniforms.uIntensity!.value = b;
    motes.material.uniforms.uTime!.value = state.clock.elapsedTime;
    motes.material.uniforms.uScale!.value = size.height * 0.03;
  });

  return (
    <group position={position}>
      {/* Weighted base and collar */}
      <mesh position={[0, 0.035, 0]} material={brass} castShadow receiveShadow>
        <cylinderGeometry args={[0.4, 0.46, 0.07, 72]} />
      </mesh>
      <mesh position={[0, 0.085, 0]} material={brass} castShadow>
        <cylinderGeometry args={[0.32, 0.38, 0.035, 72]} />
      </mesh>
      <mesh position={[0, 0.17, 0]} material={brass} castShadow>
        <cylinderGeometry args={[0.07, 0.09, 0.2, 32]} />
      </mesh>
      <mesh geometry={cable} material={cableMat} receiveShadow castShadow userData={{ noBounds: true }} />

      {/* Twin-rod arms with joints */}
      <Rod from={base} to={elbow} radius={0.03} material={brass} />
      <Joint at={elbow.clone().add(new THREE.Vector3(0, 0, 0.045))} material={brass} />
      <Rod from={elbow} to={pivot} radius={0.026} material={brass} />
      <Joint at={pivot.clone().add(new THREE.Vector3(0, 0, 0.045))} material={brass} r={0.058} />

      {/* Head: aims along its local +Z */}
      <group ref={head} position={pivot.clone().add(new THREE.Vector3(0, 0, 0.045))}>
        <group position={[0, 0, 0.06]}>
          <mesh geometry={shade} material={brass} rotation={[Math.PI / 2, 0, 0]} castShadow />
          <mesh geometry={shade} material={inner} rotation={[Math.PI / 2, 0, 0]} scale={0.985} />
          <mesh position={[0, 0, 0.2]} material={bulb}>
            <sphereGeometry args={[0.085, 32, 16]} />
          </mesh>
          <spotLight
            ref={spot}
            position={[0, 0, 0.16]}
            color={LAMP_WARM}
            angle={BEAM_ANGLE}
            penumbra={0.75}
            decay={1.25}
            distance={14}
            intensity={0}
            castShadow={castShadows}
            shadow-mapSize-width={shadowMapSize}
            shadow-mapSize-height={shadowMapSize}
            shadow-bias={-0.00025}
            shadow-normalBias={0.025}
            shadow-camera-near={0.2}
            shadow-camera-far={12}
          />
          <object3D ref={target} position={[0, 0, 6]} />
          <mesh geometry={cone} material={coneMat} position={[0, 0, 0.2]} userData={{ noBounds: true }} renderOrder={2} />
          <points geometry={motes.geometry} material={motes.material} position={[0, 0, 0.2]} userData={{ noBounds: true }} renderOrder={3} />
        </group>
      </group>
    </group>
  );
}
