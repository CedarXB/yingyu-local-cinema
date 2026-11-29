import path from 'node:path';

/**
 * Compare two project root paths, treating Windows drive letters and folder casing as equivalent.
 * @param {unknown} left
 * @param {unknown} right
 * @param {string} [platform]
 * @returns {boolean}
 */
export function sameProjectRoot(left, right, platform = process.platform) {
  if (typeof left !== 'string' || typeof right !== 'string' || !left.trim() || !right.trim()) {
    return false;
  }
  const pathImpl = platform === 'win32' ? path.win32 : path.posix;
  const resolvedLeft = pathImpl.resolve(left);
  const resolvedRight = pathImpl.resolve(right);
  return platform === 'win32'
    ? resolvedLeft.toLowerCase() === resolvedRight.toLowerCase()
    : resolvedLeft === resolvedRight;
}
