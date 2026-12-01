/**
 * Password hashing with Node's built-in scrypt (memory-hard, OWASP-approved).
 * No native add-ons, so it works identically locally, in CI and on Vercel.
 *
 * Format: scrypt$<logN>$<r>$<p>$<salt b64>$<hash b64>
 * Parameters are stored with each hash so they can be raised later; hashes
 * created with weaker parameters are flagged by `needsRehash`.
 */
import { randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from "node:crypto";

const scrypt = (password: string, salt: Buffer, keylen: number, opts: ScryptOptions) =>
  new Promise<Buffer>((resolve, reject) =>
    scryptCb(password, salt, keylen, opts, (err, key) => (err ? reject(err) : resolve(key))),
  );

// OWASP: N=2^15, r=8, p=3 (~32 MiB per hash) — strong without exhausting serverless memory.
const LOG_N = 15;
const R = 8;
const P = 3;
const KEY_LEN = 64;

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 256;

function opts(logN: number, r: number, p: number): ScryptOptions {
  const N = 2 ** logN;
  return { N, r, p, maxmem: 128 * N * r * p + 16 * 1024 * 1024 };
}

export async function hashPassword(password: string): Promise<string> {
  if (password.length > PASSWORD_MAX_LENGTH) throw new Error("Password too long");
  const salt = randomBytes(16);
  const key = await scrypt(password.normalize("NFKC"), salt, KEY_LEN, opts(LOG_N, R, P));
  return ["scrypt", LOG_N, R, P, salt.toString("base64"), key.toString("base64")].join("$");
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, logN, r, p, saltB64, hashB64] = parts;
  if (password.length > PASSWORD_MAX_LENGTH) return false;
  const expected = Buffer.from(hashB64, "base64");
  const key = await scrypt(
    password.normalize("NFKC"),
    Buffer.from(saltB64, "base64"),
    expected.length,
    opts(Number(logN), Number(r), Number(p)),
  );
  return key.length === expected.length && timingSafeEqual(key, expected);
}

export function needsRehash(stored: string): boolean {
  const [, logN, r, p] = stored.split("$");
  return Number(logN) < LOG_N || Number(r) < R || Number(p) < P;
}

/**
 * A pre-computed hash of a random string. Verifying against it when the
 * account does not exist keeps response timing identical, so login responses
 * do not reveal which emails are registered.
 */
let dummyHash: Promise<string> | null = null;
export function getDummyHash(): Promise<string> {
  dummyHash ??= hashPassword(randomBytes(24).toString("base64"));
  return dummyHash;
}

/** Returns an error message, or null when the password is acceptable. */
export function validatePasswordStrength(password: string, email?: string): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) return `Use at least ${PASSWORD_MIN_LENGTH} characters.`;
  if (password.length > PASSWORD_MAX_LENGTH) return `Use at most ${PASSWORD_MAX_LENGTH} characters.`;
  if (/^(.)\1+$/.test(password)) return "Password cannot be a single repeated character.";
  if (email && password.toLowerCase().includes(email.split("@")[0].toLowerCase()) && email.split("@")[0].length > 3)
    return "Password should not contain your email name.";
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((re) => re.test(password)).length;
  if (password.length < 16 && classes < 3)
    return "Use 16+ characters, or mix at least three of: lowercase, uppercase, digits, symbols.";
  return null;
}

/* --------------------------- Access codes -------------------------------- */

/** Owner and share access codes: any passphrase of at least this many characters. */
export const ACCESS_CODE_MIN_LENGTH = 8;

/**
 * Access codes are compared after trimming surrounding whitespace (a stray
 * space from copy/paste should not lock anyone out). Inner spaces count.
 */
export function normalizeAccessCode(code: string): string {
  return code.trim();
}

/** Returns an error message, or null when the access code is acceptable. */
export function validateAccessCode(code: string): string | null {
  const value = normalizeAccessCode(code);
  if (value.length < ACCESS_CODE_MIN_LENGTH) return `Use at least ${ACCESS_CODE_MIN_LENGTH} characters.`;
  if (value.length > PASSWORD_MAX_LENGTH) return `Use at most ${PASSWORD_MAX_LENGTH} characters.`;
  if (/^(.)\1+$/.test(value)) return "A code cannot be a single repeated character.";
  return null;
}

export function hashAccessCode(code: string): Promise<string> {
  return hashPassword(normalizeAccessCode(code));
}

export function verifyAccessCode(code: string, stored: string): Promise<boolean> {
  return verifyPassword(normalizeAccessCode(code), stored);
}

/** A stored hash has the shape scrypt$logN$r$p$salt$hash. */
export function isScryptHash(value: string | null | undefined): value is string {
  return !!value && /^scrypt\$\d{1,2}\$\d{1,2}\$\d{1,2}\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/.test(value);
}

/**
 * `$` is expanded by .env loaders (dotenv-expand reads `$15` as a variable),
 * so the env-var form of a hash uses `.` separators: scrypt.15.8.3.<salt>.<hash>.
 * Base64 never contains `.`, so the conversion is lossless.
 */
export function toEnvHash(hash: string): string {
  return hash.split("$").join(".");
}

export function fromEnvHash(value: string): string {
  const v = value.trim();
  return v.startsWith("scrypt.") ? v.split(".").join("$") : v;
}
