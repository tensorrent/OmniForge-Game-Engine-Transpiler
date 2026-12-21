/* Prime Steps: a small demo cartridge for the OmniForge Player.
 * Rules engine only: integers, no floating point, no imports, no clock, no randomness
 * beyond the seeded generator, so the same seed and inputs always give the same frames.
 * Build: clang --target=wasm32 -nostdlib -O2 -Wl,--no-entry -o prime-steps.wasm prime-steps.c
 * ABI (OFC1 engine v1): of_init(seed), of_step(input) -> status, of_fb_ptr/w/h (RGBA),
 * of_state_ptr/len, of_state_load(len) -> 1 if accepted, of_tick, of_abi. */
typedef unsigned int u32; typedef unsigned char u8; typedef int i32;
#define EXPORT(n) __attribute__((export_name(n)))
#define W 160
#define H 120
#define GW 16
#define GH 10
#define CELL 10
#define TOP 20

void *memset(void *d, int c, unsigned long n) { u8 *p = d; while (n--) *p++ = (u8)c; return d; }
void *memcpy(void *d, const void *s, unsigned long n) { u8 *a = d; const u8 *b = s; while (n--) *a++ = *b++; return d; }

typedef struct {
  u32 magic, version, seed, rng, tick, level, score, lives, px, py, prev, hold, left, flash, over, check;
  u8 grid[GW * GH];
} State;

static State S;
static u8 FB[W * H * 4];

static u32 rnd(void) { u32 x = S.rng; x ^= x << 13; x ^= x >> 17; x ^= x << 5; S.rng = x ? x : 0x9e3779b9u; return S.rng; }
static int is_prime(u32 n) { if (n < 2) return 0; for (u32 d = 2; d * d <= n; d++) if (n % d == 0) return 0; return 1; }
static u32 checksum(void) { const u8 *p = (const u8 *)&S; u32 h = 2166136261u; for (unsigned i = 0; i < sizeof S; i++) { if (i >= 60 && i < 64) continue; h ^= p[i]; h *= 16777619u; } return h; }

static void new_level(void) {
  u32 maxv = 20 + S.level * 15; if (maxv > 99) maxv = 99;
  S.left = 0;
  for (int i = 0; i < GW * GH; i++) { u32 v = 2 + rnd() % (maxv - 1); S.grid[i] = (u8)v; if (is_prime(v)) S.left++; }
  S.px = 0; S.py = 0; if (is_prime(S.grid[0])) S.left--; S.grid[0] = 0;
  if (S.left == 0) { S.grid[GW * GH - 1] = 2; S.left = 1; }
  { u32 goal = 5 + 3 * S.level; if (S.left > goal) S.left = goal; } /* primes to collect this level */
  if (S.level > 1 && S.lives < 3) S.lives++;
}

EXPORT("of_abi") u32 of_abi(void) { return 1; }
EXPORT("of_init") void of_init(u32 seed) {
  memset(&S, 0, sizeof S); S.magic = 0x4F465331u; S.version = 1; S.seed = seed; S.rng = seed ? seed : 1; S.level = 1; S.lives = 3;
  new_level(); S.check = checksum();
}

/* 3x5 digit font, plus letters used in the HUD */
static const unsigned short GLYPH[] = { 0x7B6F,0x2C97,0x73E7,0x73CF,0x5BC9,0x79CF,0x79EF,0x7249,0x7BEF,0x7BCF };
static void px(int x, int y, u32 c) { if (x < 0 || y < 0 || x >= W || y >= H) return; u8 *p = FB + (y * W + x) * 4; p[0] = c >> 16; p[1] = c >> 8; p[2] = c; p[3] = 255; }
static void rect(int x, int y, int w, int h, u32 c) { for (int j = 0; j < h; j++) for (int i = 0; i < w; i++) px(x + i, y + j, c); }
static void digit(int x, int y, int d, u32 c) { unsigned short g = GLYPH[d]; for (int r = 0; r < 5; r++) for (int k = 0; k < 3; k++) if (g & (1 << (14 - (r * 3 + k)))) px(x + k, y + r, c); }
static int number(int x, int y, u32 n, u32 c) { char b[10]; int k = 0; do { b[k++] = n % 10; n /= 10; } while (n && k < 10); while (k--) { digit(x, y, b[k], c); x += 4; } return x; }

static void draw(void) {
  rect(0, 0, W, H, 0x060912);
  rect(0, 0, W, 16, 0x0f172a);
  int x = number(4, 6, S.level, 0x38bdf8);            /* level */
  x = number(x + 8, 6, S.score, 0xfacc15);            /* score */
  for (u32 i = 0; i < S.lives; i++) rect(W - 8 - i * 7, 6, 5, 5, 0xf43f5e); /* lives */
  number(W / 2 - 4, 6, S.left, 0x94a3b8);             /* primes left */
  for (int gy = 0; gy < GH; gy++) for (int gx = 0; gx < GW; gx++) {
    u8 v = S.grid[gy * GW + gx]; int cx = gx * CELL, cy = TOP + gy * CELL;
    u32 bg = v ? 0x111827 : 0x0b1220;
    rect(cx + 1, cy + 1, CELL - 2, CELL - 2, bg);
    if (v) { u32 c = 0x64748b; if (v >= 10) { digit(cx + 1, cy + 3, v / 10, c); digit(cx + 5, cy + 3, v % 10, c); } else digit(cx + 3, cy + 3, v, c); }
  }
  u32 pc = S.flash ? (S.flash & 4 ? 0xf43f5e : 0xffffff) : 0x22d3ee;
  int cx = S.px * CELL, cy = TOP + S.py * CELL;
  rect(cx, cy, CELL, 1, pc); rect(cx, cy + CELL - 1, CELL, 1, pc); rect(cx, cy, 1, CELL, pc); rect(cx + CELL - 1, cy, 1, CELL, pc);
  if (S.over) { rect(30, 50, 100, 20, 0x0f172a); number(70, 57, S.score, 0xfacc15); }
}

EXPORT("of_step") u32 of_step(u32 in) {
  S.tick++;
  if (S.flash) S.flash--;
  if (!S.over) {
    u32 pressed = in & ~S.prev; int move = 0;
    if (in & 15) { S.hold++; if (pressed & 15) move = 1; else if (S.hold > 14 && (S.hold % 6) == 0) move = 1; } else S.hold = 0;
    if (move) {
      int nx = S.px, ny = S.py;
      if (in & 1) ny--; else if (in & 2) ny++; else if (in & 4) nx--; else if (in & 8) nx++;
      if (nx >= 0 && ny >= 0 && nx < GW && ny < GH) {
        S.px = nx; S.py = ny; u8 *c = &S.grid[ny * GW + nx];
        if (*c) {
          if (is_prime(*c)) { S.score += *c; S.left--; }
          else { S.flash = 24; if (S.lives) S.lives--; if (!S.lives) S.over = 1; }
          *c = 0;
        }
        if (!S.over && S.left == 0) { S.level++; S.score += 10 * S.level; new_level(); }
      }
    }
  } else if ((in & 16) && !(S.prev & 16)) { u32 seed = S.seed; of_init(seed + 1); }
  S.prev = in;
  draw();
  S.check = checksum();
  return S.over ? 2 : 1;
}

EXPORT("of_fb_ptr") u32 of_fb_ptr(void) { return (u32)FB; }
EXPORT("of_fb_w") u32 of_fb_w(void) { return W; }
EXPORT("of_fb_h") u32 of_fb_h(void) { return H; }
EXPORT("of_state_ptr") u32 of_state_ptr(void) { return (u32)&S; }
EXPORT("of_state_len") u32 of_state_len(void) { return sizeof S; }
EXPORT("of_tick") u32 of_tick(void) { return S.tick; }
/* The player copies a saved state to of_state_ptr, then calls this. Rejects anything that
 * does not carry the magic, version and a matching checksum, and restores the old state. */
static State BACKUP;
EXPORT("of_state_backup") void of_state_backup(void) { BACKUP = S; }
EXPORT("of_state_load") u32 of_state_load(u32 len) {
  if (len != sizeof S || S.magic != 0x4F465331u || S.version != 1 || S.check != checksum() || S.px >= GW || S.py >= GH || S.lives > 3) { S = BACKUP; return 0; }
  draw(); return 1;
}
