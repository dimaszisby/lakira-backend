/**
 * Every import rule eslint.config.mjs builds from a pattern, by a name and by the words of its
 * message that no other rule's holds. ESLint reports each pattern separately, so a line that
 * two rules refuse carries both messages, and a test can ask for one of them (#424 K41).
 */
export const BOUNDARY_RULES = {
  legacyServices: "Legacy services have been replaced",
  legacyRoutes: "Feature slices now own their HTTP routers",
  legacyControllers: "Legacy controllers have been replaced",
  canonicalPath: "Write the canonical path",
  removedAlias: "aliases were removed",
  featureInternals: "Feature internals are private",
  siblingRoot: "not its index.ts or feature.ts",
  featureDoor: "a feature is entered by one door per purpose",
  innerHttpError: "the domain and application layers must not know",
  persistenceHttpError: "a repository must not choose",
  persistenceHttpAdapter: "Persistence must not import the HTTP adapter",
  applicationOrm: "The application layer must not reach the ORM directly",
  innerInfrastructure: "layers must not import infrastructure",
  domainApplication: "The domain layer must not import the application layer",
  domainList: "The domain layer imports only what its list",
  applicationList: "The application layer imports only what its list",
  leafList: "imports only what its own list",
} as const;

export type BoundaryRule = keyof typeof BOUNDARY_RULES;
