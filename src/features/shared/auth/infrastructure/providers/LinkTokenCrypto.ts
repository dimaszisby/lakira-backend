import crypto from "node:crypto";
import { TokenHasher } from "../../application/ports/TokenHasher.js";

/**
 * The token in an emailed link (verification, reset, email change, invite): 32
 * random bytes, stored only as their SHA-256 (#375 Z43). The use cases minted and
 * hashed these inline, beside the port refresh tokens already used. The bytes and
 * the hash are the ones they used, so a link sent before the change still works.
 */
export class LinkTokenCrypto implements TokenHasher {
  generate(): string {
    return crypto.randomBytes(32).toString("base64url");
  }

  hash(raw: string): string {
    return crypto.createHash("sha256").update(raw).digest("hex");
  }
}
