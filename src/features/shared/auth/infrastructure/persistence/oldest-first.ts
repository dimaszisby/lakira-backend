import { Op, col, fn, where } from "sequelize";
import type { OrderItem, WhereOptions } from "sequelize";

/**
 * Oldest first by a date column, then by id, for a list that pages by cursor. The date
 * counts to the millisecond, the precision of the Date a cursor carries. Postgres keeps
 * microseconds, and a row written with `NOW()` has them: compared at full precision, it
 * sorted after its own cursor and was read again, page after page
 * (api-tooling-residuals D-09).
 */
export const oldestFirst = (column: string) => {
  const milliseconds = fn("date_trunc", "milliseconds", col(column));
  const order: OrderItem[] = [
    [milliseconds, "ASC"],
    ["id", "ASC"],
  ];
  return {
    order,
    /** The rows after this position. */
    after: (date: Date, id: string): WhereOptions => ({
      [Op.or]: [
        where(milliseconds, Op.gt, date),
        {
          [Op.and]: [where(milliseconds, Op.eq, date), { id: { [Op.gt]: id } }],
        },
      ],
    }),
  };
};
