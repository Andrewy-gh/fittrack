import { defineRule, eslintCompatPlugin } from "@oxlint/plugins";
import type { ESTree, Scope, SourceCode } from "@oxlint/plugins";

function keyName(
  key: ESTree.PropertyKey,
  computed: boolean,
): string | undefined {
  if (!computed && key.type === "Identifier") return key.name;
  if (key.type === "Literal" && typeof key.value === "string") return key.value;
  return undefined;
}

// Exact boundary names, not a blanket ban on all query options or catalog data.
const mutableFactories = new Set([
  "getWorkoutsQueryOptions",
  "getWorkoutsByIdQueryOptions",
  "getWorkoutsNewWorkoutContextQueryOptions",
  "getWorkoutsFocusValuesQueryOptions",
  "getWorkoutsContributionDataQueryOptions",
  "getExercisesQueryOptions",
  "getExercisesByIdQueryOptions",
  "getExercisesByIdRecentSetsQueryOptions",
  "getExercisesByIdMetricsHistoryQueryOptions",
  "getWorkoutListQueryOptions",
  "getWorkoutByIdQueryOptions",
  "getNewWorkoutContextQueryOptions",
  "getWorkoutsFocusQueryOptions",
  "getWorkoutContributionQueryOptions",
  "getExerciseListQueryOptions",
  "getExerciseDetailQueryOptions",
  "getRecentExerciseSetsQueryOptions",
  "workoutsQueryOptions",
  "workoutQueryOptions",
  "newWorkoutContextQueryOptions",
  "workoutsFocusValuesQueryOptions",
  "contributionDataQueryOptions",
  "exercisesQueryOptions",
  "exerciseByIdQueryOptions",
  "recentExerciseSetsQueryOptions",
  "exerciseMetricsHistoryQueryOptions",
  "trainingAssessmentQueryOptions",
  "muscleContributionsQueryOptions",
  "getDemoExercisesQueryOptions",
  "getDemoExercisesByIdQueryOptions",
  "getDemoExercisesByIdRecentSetsQueryOptions",
  "getDemoWorkoutsQueryOptions",
  "getDemoWorkoutsByIdQueryOptions",
  "getDemoWorkoutsFocusValuesQueryOptions",
  "getDemoNewWorkoutContextQueryOptions",
  "getDemoContributionDataQueryOptions",
]);

function bindingNode(
  source: SourceCode,
  identifier: ESTree.IdentifierReference,
) {
  let scope: Scope | null = source.getScope(identifier);
  while (scope) {
    const variable = scope.set.get(identifier.name);
    if (variable) return variable.defs[0]?.node;
    scope = scope.upper;
  }
  return undefined;
}

function factoryName(source: SourceCode, call: ESTree.CallExpression) {
  const { callee } = call;
  if (callee.type === "Identifier") {
    const binding = bindingNode(source, callee);
    return binding?.type === "ImportSpecifier"
      ? keyName(binding.imported, false)
      : callee.name;
  }
  if (
    callee.type === "MemberExpression" &&
    callee.object.type === "Identifier" &&
    bindingNode(source, callee.object)?.type === "ImportNamespaceSpecifier"
  ) {
    return keyName(callee.property, callee.computed);
  }
  return undefined;
}

function isMutableKeyArray(node: ESTree.Expression): boolean {
  if (node.type !== "ArrayExpression") return false;
  const first = node.elements[0];
  return (
    first?.type === "Literal" &&
    (first.value === "training-assessment" ||
      first.value === "muscle-contributions" ||
      first.value === "exercise-recommendation")
  );
}

const noStaticTrainingCache = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Keep mutable training queries responsive to invalidation (A005/A006).",
    },
    messages: {
      mutable:
        "Mutable training data must not use staleTime: 'static': it disables invalidation refetches. Omit staleTime or use a number/Infinity; retain the training-data invalidation contract.",
    },
  },
  createOnce(context) {
    return {
      ObjectExpression(node) {
        const staticTime = node.properties.find(
          (property) =>
            property.type === "Property" &&
            keyName(property.key, property.computed) === "staleTime" &&
            property.value.type === "Literal" &&
            property.value.value === "static",
        );
        if (!staticTime) return;
        const mutable = node.properties.some((property) => {
          if (property.type === "SpreadElement") {
            const value = property.argument;
            const name =
              value.type === "CallExpression" &&
              factoryName(context.sourceCode, value);
            return !!name && mutableFactories.has(name);
          }
          if (
            property.type !== "Property" ||
            keyName(property.key, property.computed) !== "queryKey"
          )
            return false;
          const value = property.value;
          if (value.type !== "CallExpression") return isMutableKeyArray(value);
          const name = factoryName(context.sourceCode, value);
          return (
            !!name &&
            mutableFactories.has(name.replace(/QueryKey$/, "QueryOptions"))
          );
        });
        if (mutable) context.report({ node: staticTime, messageId: "mutable" });
      },
    };
  },
});

/** FitTrack-specific, syntactic training cache regression guard. */
export default eslintCompatPlugin({
  meta: { name: "training-cache" },
  rules: { "no-static-training-data": noStaticTrainingCache },
});
