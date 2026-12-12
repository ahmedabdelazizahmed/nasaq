import { scryptSync, randomBytes, timingSafeEqual } from 'node:crypto';
export function hashPassword(p) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(p, salt, 32).toString('hex')}`;
}
export function checkPassword(p, stored) {
  const [salt, hex] = stored.split(':');
  return timingSafeEqual(scryptSync(p, salt, 32), Buffer.from(hex, 'hex'));
}
