import {
  getUnicodeLength,
  hasNulByte,
} from "@/shared/utils/text-validation.js";
import { ValidationError } from "@/shared/domain/errors/DomainError.js";

/**
 * A category's color or icon, held to what the request schema takes and no more (ADR-0110,
 * #424 K40): 1 to 255 characters, no NUL byte, no format, kept exactly as sent. The entity
 * took hex colors only and cut an icon to two UTF-16 units, half of some emoji. The length is
 * in code points, as the schema and the VARCHAR(255) column count it.
 */
export const checkedDisplayText = (
  field: string,
  raw: string | undefined,
  rule: { min: number; max: number; default: string },
): string => {
  const value = raw ?? rule.default;
  const length = getUnicodeLength(value);
  if (length < rule.min) {
    throw new ValidationError(`${field} is required`);
  }
  if (length > rule.max) {
    throw new ValidationError(`${field} is too long`);
  }
  if (hasNulByte(value)) {
    throw new ValidationError(`${field} contains invalid characters`);
  }
  return value;
};
