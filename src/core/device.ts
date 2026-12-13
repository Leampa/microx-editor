/**
 * Device identity: telling an X50 from a microX.
 * Source: Korg "X50/microX MIDI Implementation" 1-4-1 — the Device Inquiry Reply carries
 * a member code in byte 9: X50 = 0x01, microX = 0x09. Family byte 0x7A is shared.
 */

export type DeviceModel = 'X50' | 'microX';

/** Universal Non-Realtime Device Inquiry request, broadcast to all devices. */
export const DEVICE_INQUIRY_REQUEST = Uint8Array.from([0xf0, 0x7e, 0x7f, 0x06, 0x01, 0xf7]);

export interface DeviceIdentity {
  model: DeviceModel;
  memberCode: number;
  channel: number;
  version: string;
  raw: Uint8Array;
}

/** Parse a Device Inquiry Reply; null when it is not one / not an X50-family synth. */
export function parseDeviceInquiry(msg: Uint8Array): DeviceIdentity | null {
  // F0,7E,0g,06,02,42,7A,00,mm,00,vv,nn,rr,bb,F7
  if (msg.length < 15) return null;
  if (msg[0] !== 0xf0 || msg[msg.length - 1] !== 0xf7) return null;
  if (msg[1] !== 0x7e || msg[3] !== 0x06 || msg[4] !== 0x02) return null;
  if (msg[5] !== 0x42 || msg[6] !== 0x7a) return null; // Korg, X50 family
  const member = msg[8]!;
  // only the two documented family members are valid; other replies are not this synth line
  if (member !== 0x09 && member !== 0x01) return null;
  const model: DeviceModel = member === 0x09 ? 'microX' : 'X50';
  return {
    model,
    memberCode: member,
    channel: msg[2]! & 0x0f,
    version: `${msg[10]}.${msg[11]}.${msg[12]}b${msg[13]}`,
    raw: msg.slice(),
  };
}

/** Per-device memory geometry (differences documented in the official spec). */
export interface DeviceGeometry {
  programBanks: number;   // X50: 4 (A-D), microX: 5 (A-E)
  programSlots: number;   // X50: 512, microX: 640
  hasExtControl: boolean; // microX only; also part of its All-data dump
}

export const GEOMETRY: Record<DeviceModel, DeviceGeometry> = {
  X50:    { programBanks: 4, programSlots: 512, hasExtControl: false },
  microX: { programBanks: 5, programSlots: 640, hasExtControl: true },
};
