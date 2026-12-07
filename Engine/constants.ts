export const STUD_TO_UNITS = 0.2;

export function studsToUnits(value: number): number;
export function studsToUnits(value: [number, number, number]): [number, number, number];
export function studsToUnits(value: { x: number; y: number; z: number }): { x: number; y: number; z: number };
export function studsToUnits(value: any): any {
  if (typeof value === 'number') return value * STUD_TO_UNITS;
  if (Array.isArray(value)) return value.map((v) => v * STUD_TO_UNITS) as [number, number, number];
  if (typeof value === 'object' && value !== null) {
    return {
      x: value.x * STUD_TO_UNITS,
      y: value.y * STUD_TO_UNITS,
      z: value.z * STUD_TO_UNITS,
    };
  }
  return value;
}

export function unitsToStuds(value: number): number;
export function unitsToStuds(value: [number, number, number]): [number, number, number];
export function unitsToStuds(value: { x: number; y: number; z: number }): { x: number; y: number; z: number };
export function unitsToStuds(value: any): any {
  if (typeof value === 'number') return value / STUD_TO_UNITS;
  if (Array.isArray(value)) return value.map((v) => v / STUD_TO_UNITS) as [number, number, number];
  if (typeof value === 'object' && value !== null) {
    return {
      x: value.x / STUD_TO_UNITS,
      y: value.y / STUD_TO_UNITS,
      z: value.z / STUD_TO_UNITS,
    };
  }
  return value;
}

export function snapToStud(value: number, scale: number): number {
  const isOdd = Math.round(scale) % 2 !== 0;
  return isOdd ? Math.floor(value) + 0.5 : Math.round(value);
}

export function snapVec3ToStud(position: [number, number, number], scale: [number, number, number]): [number, number, number] {
  return [
    snapToStud(position[0], scale[0]),
    snapToStud(position[1], scale[1]),
    snapToStud(position[2], scale[2])
  ];
}
