/**
 * Estilo interior de cada tipo de habitación: suelo, paredes y techo. Da identidad a cada
 * estancia (la cocina con azulejos, el taller con chapa, el camarote con madera cálida…).
 */
import { PALETTE } from '../palette';

export type FloorPattern = 'planks' | 'tiles' | 'metal' | 'parquet';

export interface RoomStyle {
  floor: FloorPattern;
  floorA: string;
  floorB: string;
  /** Tira inferior (zócalo alto / friso). */
  wallLower: string;
  wallUpper: string;
  /** Color del rodapié y la moldura. */
  trim: string;
  ceiling: string;
  /** Pantalla de las lámparas de techo. */
  lampShade: string;
}

const base: RoomStyle = {
  floor: 'planks',
  floorA: '#c48a55',
  floorB: '#ad7646',
  wallLower: '#ab7040',
  wallUpper: PALETTE.wallInner,
  trim: '#6e4a2e',
  ceiling: '#efe5cf',
  lampShade: PALETTE.wallTrim,
};

export const ROOM_STYLES: Record<string, RoomStyle> = {
  camarote: { ...base, floorA: '#c48a55', floorB: '#b37b49', wallUpper: '#f8e9c8', wallLower: '#ab7040' },
  dormitorio: { ...base, floorA: '#b98250', floorB: '#a67145', wallUpper: '#d9ebe8', wallLower: '#986340', lampShade: '#6d597a' },
  cocina: { ...base, floor: 'tiles', floorA: '#efe6cf', floorB: '#3d7a8a', wallUpper: '#f6e7b8', wallLower: '#e9efe9', trim: '#3d7a8a', lampShade: '#bc4749' },
  comedor: { ...base, floor: 'parquet', floorA: '#b07d48', floorB: '#94653a', wallUpper: '#f0d9b5', wallLower: '#8b5e3c', lampShade: '#e0a458' },
  almacen: { ...base, floorA: '#ab7f50', floorB: '#956c43', wallUpper: '#dcbb88', wallLower: '#bb9160', trim: '#5c4632', lampShade: PALETTE.metalDark },
  taller: { ...base, floor: 'metal', floorA: '#7d8790', floorB: '#6c757d', wallUpper: '#c9d1c8', wallLower: '#5c6770', trim: '#3a4249', lampShade: '#e0a458' },
  enfermeria: { ...base, floor: 'tiles', floorA: '#e4eeeb', floorB: '#c4dcd6', wallUpper: '#f2f8f6', wallLower: '#bfe0da', trim: '#7fb5ab', lampShade: '#e8f4f2' },
  motor: { ...base, floor: 'metal', floorA: '#6c757d', floorB: '#5c6770', wallUpper: '#9aa5ad', wallLower: '#4a535b', trim: '#2f363c', lampShade: '#e0a458' },
  sala_comun: { ...base, floor: 'parquet', floorA: '#a8693f', floorB: '#8c5532', wallUpper: '#f2d3a6', wallLower: '#7a3e2e', trim: '#5a2e22', ceiling: '#f3e2c4', lampShade: '#c8553d' },
  puente: { ...base, floor: 'parquet', floorA: '#c08048', floorB: '#a5683a', wallUpper: '#fbf0d9', wallLower: '#b06f3e', trim: '#7a4a2a', lampShade: PALETTE.wallTrim },
};

export function roomStyle(type: string | null | undefined): RoomStyle {
  return (type && ROOM_STYLES[type]) || base;
}
