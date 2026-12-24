import { InstanceError, type Model, type Transaction } from "sequelize";
import { NotFoundError } from "@/shared/domain/errors/DomainError.js";

/**
 * Reads a row again after its write. Another request may have deleted it in between, which
 * Sequelize reports as an InstanceError: that is a row not found, a 404, not a 500 (#424 K44).
 */
export const reloadRow = async (
  row: Model,
  notFoundMessage: string,
  transaction?: Transaction,
): Promise<void> => {
  try {
    await row.reload({ transaction });
  } catch (error) {
    if (error instanceof InstanceError)
      throw new NotFoundError(notFoundMessage);
    throw error;
  }
};
