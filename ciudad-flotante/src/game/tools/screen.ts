/** Dónde cae en pantalla un punto del barco visto desde la cámara de juego (que cuelga del barco). */
import * as THREE from 'three';
import type { V3 } from './aim';

const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();

/** Altura en pantalla (0 arriba, 1 abajo; fuera de ese margen no se ve), o null si queda detrás. */
export function screenY(cam: Pick<THREE.PerspectiveCamera, 'position' | 'quaternion' | 'fov'>, p: V3): number | null {
  _v.set(p.x, p.y, p.z).sub(cam.position).applyQuaternion(_q.copy(cam.quaternion).invert());
  if (!(_v.z < -0.05)) return null;
  return 0.5 + _v.y / (_v.z * Math.tan((cam.fov * Math.PI) / 360)) / 2;
}
