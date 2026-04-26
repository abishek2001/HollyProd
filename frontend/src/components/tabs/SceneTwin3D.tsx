import { Canvas } from '@react-three/fiber';
import { OrbitControls, Grid, Html } from '@react-three/drei';
import { useAppStore, type SceneObject } from '../../store/appStore';

const colorFor = (kind: SceneObject['kind']) => ({
  camera: '#5aa9ff',
  actor: '#ff4d7e',
  prop: '#ffb547',
  light: '#ffe47a',
}[kind]);

function Marker({ obj }: { obj: SceneObject }) {
  const color = colorFor(obj.kind);
  return (
    <group position={[obj.x, obj.y, obj.z]}>
      {obj.kind === 'camera' ? (
        <mesh>
          <boxGeometry args={[0.4, 0.3, 0.6]} />
          <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.3} />
        </mesh>
      ) : obj.kind === 'actor' ? (
        <mesh position={[0, 0.9, 0]}>
          <capsuleGeometry args={[0.25, 1.2, 8, 16]} />
          <meshStandardMaterial color={color} />
        </mesh>
      ) : obj.kind === 'light' ? (
        <mesh>
          <sphereGeometry args={[0.18, 16, 16]} />
          <meshStandardMaterial color={color} emissive={color} emissiveIntensity={1} />
        </mesh>
      ) : (
        <mesh>
          <boxGeometry args={[0.3, 0.3, 0.3]} />
          <meshStandardMaterial color={color} />
        </mesh>
      )}
      <Html position={[0, obj.kind === 'actor' ? 2.1 : 0.5, 0]} center distanceFactor={8}>
        <div className="px-1.5 py-0.5 rounded bg-black/80 text-[10px] text-white whitespace-nowrap border" style={{ borderColor: color }}>
          {obj.label}
        </div>
      </Html>
    </group>
  );
}

export default function SceneTwin3D() {
  const sceneObjects = useAppStore((s) => s.sceneObjects);

  return (
    <div className="flex flex-col gap-2 h-full">
      <div className="text-xs text-stage-400 uppercase tracking-wider">3D Scene Twin</div>
      <div className="flex gap-2 text-[11px]">
        <span className="chip border-accent-sky/40 text-accent-sky">● Cameras</span>
        <span className="chip border-accent-rose/40 text-accent-rose">● Actors</span>
        <span className="chip border-accent-amber/40 text-accent-amber">● Props</span>
        <span className="chip border-yellow-300/40 text-yellow-300">● Lights</span>
      </div>
      <div className="flex-1 min-h-[380px] rounded-lg overflow-hidden border border-stage-700 bg-stage-900">
        <Canvas camera={{ position: [4, 4, 6], fov: 50 }}>
          <ambientLight intensity={0.4} />
          <directionalLight position={[5, 8, 5]} intensity={0.6} />
          <Grid args={[20, 20]} cellColor="#2a2a3d" sectionColor="#3d3d55" fadeDistance={25} infiniteGrid />
          {sceneObjects.map((o) => <Marker key={o.id} obj={o} />)}
          <OrbitControls makeDefault />
        </Canvas>
      </div>
      <div className="text-[11px] text-stage-400">
        AI-inferred approximate layout from camera feed + depth estimation.
        Suggestions from the Creative Director show up as highlighted targets.
      </div>
    </div>
  );
}
