let active = false;

/** True while the right stick's pointer is on screen. Selecting then clicks what lies under it. */
export function gamepadPointerActive(): boolean {
  return active;
}

export function setGamepadPointer(on: boolean): void {
  active = on;
}
