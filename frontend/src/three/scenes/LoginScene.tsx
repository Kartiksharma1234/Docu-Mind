import { Suspense, useEffect, useMemo, useRef, type RefObject } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Bloom, EffectComposer, Noise, ToneMapping, Vignette } from "@react-three/postprocessing";
import { BlendFunction, ToneMappingMode } from "postprocessing";
import { suspend } from "suspend-react";
import * as THREE from "three";
import { Desk, INK_950, StudyEnvironment } from "../Experience";
import { Framing } from "../Framing";
import { ensurePrintFonts, liveCard } from "../folio/print";
import { anchorToLocal, Sheet, type SheetState } from "../folio/Sheet";
import { DeskLamp } from "../lamp/DeskLamp";
import { settingsFor, useQuality } from "../quality";
import { useLoginSheet } from "./login-store";

const caretWorld = new THREE.Vector3();

function CardScene({ reducedMotion }: { reducedMotion: boolean }) {
  suspend(ensurePrintFonts, ["print-fonts"]);
  const gl = useThree((s) => s.gl);
  const card = useMemo(() => liveCard(Math.min(gl.capabilities.getMaxAnisotropy(), 8)), [gl]);
  const sheet = useRef<THREE.Group>(null);
  const subject = useRef<THREE.Group>(null);
  const state = useMemo<SheetState>(() => ({ curl: 0.06, hovered: false }), []);
  const caretAnchor = useRef(card.anchors.caret!);
  const settle = useRef(0);
  const invalidate = useThree((s) => s.invalidate);

  // Redraw the card as the reader types; remember where the caret landed on the page.
  useEffect(() => {
    const draw = ({ email, caret }: { email: string; caret: number }) => {
      caretAnchor.current = card.redraw(email, caret);
      invalidate();
    };
    draw(useLoginSheet.getState());
    return useLoginSheet.subscribe(draw);
  }, [card, invalidate]);
  useEffect(() => () => card.texture.dispose(), [card]);

  const aim = (out: THREE.Vector3, time: number) => {
    const s = sheet.current;
    const { focused } = useLoginSheet.getState();
    settle.current = Math.min(1, settle.current + 0.02);
    if (!s) return 0;
    if (focused) {
      const at = anchorToLocal(caretAnchor.current, 0);
      s.localToWorld(caretWorld.set(at.x, at.y, at.z));
      out.copy(caretWorld);
    } else {
      // Idle: the light rests on the card's title and drifts very slightly, like a reader's attention.
      s.localToWorld(caretWorld.set(reducedMotion ? 0 : Math.sin(time * 0.3) * 0.15, 0, -0.6));
      out.copy(caretWorld);
    }
    return settle.current;
  };

  useFrame((st) => {
    const s = sheet.current;
    if (!s || reducedMotion) return;
    s.position.y = 0.9 + Math.sin(st.clock.elapsedTime * 0.5) * 0.01;
  });

  return (
    <>
      <color attach="background" args={[INK_950]} />
      <fog attach="fog" args={[INK_950, 12, 26]} />
      <StudyEnvironment intensity={0.45} />
      <hemisphereLight args={["#4a3d30", "#0b0a09", 0.22]} />
      <directionalLight position={[4, 5, -5]} intensity={0.9} color="#9fb6d6" />
      <Desk />
      <group ref={subject}>
        <DeskLamp position={[-2.1, 0, -1.6]} elbowAt={[0.1, 2.6, 0.1]} headAt={[0.95, 3.7, 1.3]} aim={aim} dust={220} shadowMapSize={1024} />
        <Sheet ref={sheet} map={card.texture} state={state}>
          <group />
        </Sheet>
      </group>
      <SheetPose target={sheet} />
      <Framing subject={subject} pitch={0.62} fill={0.86} instant={reducedMotion} />
      <EffectComposer multisampling={0} enableNormalPass={false}>
        <Bloom mipmapBlur luminanceThreshold={0.92} intensity={0.7} radius={0.7} />
        <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
        <Vignette offset={0.3} darkness={0.7} />
        <Noise premultiply blendFunction={BlendFunction.SCREEN} opacity={0.35} />
      </EffectComposer>
    </>
  );
}

/** The card stands tilted toward the reader so the printed line is legible. */
function SheetPose({ target }: { target: RefObject<THREE.Group> }) {
  useEffect(() => {
    const g = target.current;
    if (!g) return;
    g.rotation.order = "YXZ";
    g.rotation.set(1.02, -0.08, 0.01);
    g.position.set(0.15, 0.9, 0.5);
  }, [target]);
  return null;
}

/** Left half of the sign-in page: a single sheet under the lamp, reacting to what's typed. */
export default function LoginScene({ reducedMotion }: { reducedMotion: boolean }) {
  const tier = useQuality((s) => s.tier);
  const quality = settingsFor(tier);
  return (
    <Canvas
      className="!absolute inset-0"
      dpr={Math.min(quality.dpr, 1.75)}
      shadows={{ type: THREE.PCFSoftShadowMap }}
      flat
      frameloop={reducedMotion ? "demand" : "always"}
      gl={{ antialias: true, alpha: false, powerPreference: "high-performance" }}
      camera={{ fov: 30, near: 0.1, far: 80, position: [0, 6, 14] }}
      aria-hidden
    >
      <Suspense fallback={null}>
        <CardScene reducedMotion={reducedMotion} />
      </Suspense>
    </Canvas>
  );
}
