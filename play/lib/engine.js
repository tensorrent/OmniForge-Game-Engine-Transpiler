// Runs a cartridge's rules engine (WebAssembly, engine ABI 1). The module gets no imports at all:
// it can't reach the network, the page, storage or the clock, only its own memory.
const REQUIRED = ["memory", "of_abi", "of_init", "of_step", "of_fb_ptr", "of_fb_w", "of_fb_h", "of_state_ptr", "of_state_len", "of_state_backup", "of_state_load", "of_tick"];
const MAX_PAGES = 1024; // 64 MiB

export class Engine {
  static async create(wasmBytes) {
    const mod = await WebAssembly.compile(wasmBytes);
    if (WebAssembly.Module.imports(mod).length) throw new Error("This cartridge's engine asks for outside access, so the player won't run it.");
    const names = WebAssembly.Module.exports(mod).map((e) => e.name);
    const missing = REQUIRED.filter((n) => !names.includes(n));
    if (missing.length) throw new Error(`The cartridge's engine is missing: ${missing.join(", ")}.`);
    const inst = await WebAssembly.instantiate(mod, {});
    const e = new Engine(inst.exports);
    if (e.x.of_abi() !== 1) throw new Error("The cartridge's engine uses an ABI this player doesn't support.");
    return e;
  }
  constructor(x) { this.x = x; }
  guard() { if (this.x.memory.buffer.byteLength > MAX_PAGES * 65536) throw new Error("The cartridge used more memory than the player allows."); }
  init(seed) { this.x.of_init(seed >>> 0); this.guard(); }
  step(input) { const s = this.x.of_step(input >>> 0); this.guard(); return s; }
  get width() { return this.x.of_fb_w(); }
  get height() { return this.x.of_fb_h(); }
  get tick() { return this.x.of_tick() >>> 0; }
  frame() { const n = this.width * this.height * 4; return new Uint8Array(this.x.memory.buffer, this.x.of_fb_ptr(), n).slice(); }
  state() { return new Uint8Array(this.x.memory.buffer, this.x.of_state_ptr(), this.x.of_state_len()).slice(); }
  load(bytes) {
    const len = this.x.of_state_len();
    if (bytes.length !== len) return false;
    this.x.of_state_backup();
    new Uint8Array(this.x.memory.buffer, this.x.of_state_ptr(), len).set(bytes);
    return this.x.of_state_load(len) === 1;
  }
}
