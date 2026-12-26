import { Sequelize } from "sequelize";

/**
 * How many metrics a category holds, deleted ones left out: the one definition, so a category
 * gives the same number on its own and inside a metric (#491). `category` is what the query
 * calls the categories' table: the model's name, or the alias a metric joins it by.
 */
export const metricCountOf = (category: "MetricCategory" | "category") =>
  Sequelize.literal(
    `(SELECT COUNT(*) FROM "metrics" m WHERE m."category_id" = "${category}"."id" AND m."deleted_at" IS NULL)`,
  );
