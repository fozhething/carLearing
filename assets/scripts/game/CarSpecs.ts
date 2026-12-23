// 车型规格表（纯 TypeScript，禁止 import 'cc'）
import { CarSpec, CarType } from './GameTypes';

export const CAR_SPECS: Record<CarType, CarSpec> = {
  Sedan: {
    code: 0,
    seats: 4,
    halfLen: 1.4,
    halfWidth: 0.6,
    prefab: 'Sedan',
    colliderSize: { x: 1.2, y: 1, z: 2.8 },
    colliderCenterZ: 0.06,
  },
  Bus: {
    code: 1,
    seats: 10,
    halfLen: 2.0,
    halfWidth: 0.6,
    prefab: 'Bus',
    colliderSize: { x: 1.2, y: 1, z: 4.0 },
    colliderCenterZ: -0.05,
  },
  Minivan: {
    code: 2,
    seats: 6,
    halfLen: 1.6,
    halfWidth: 0.6,
    prefab: 'Minivan',
    colliderSize: { x: 1.2, y: 1, z: 3.2 },
    colliderCenterZ: 0.05,
  },
};

export function getCarSpec(type: CarType): CarSpec {
  return CAR_SPECS[type];
}

export function getCarSeats(type: CarType): number {
  return CAR_SPECS[type].seats;
}
