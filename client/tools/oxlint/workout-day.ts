import { defineRule, eslintCompatPlugin } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

function memberName(node: ESTree.Node | null | undefined): string | undefined {
  if (node?.type === "ChainExpression") return memberName(node.expression);
  if (node?.type !== "MemberExpression" || node.computed) return undefined;
  return node.property.type === "Identifier" ? node.property.name : undefined;
}

/** `intent.kind === "calendar"`, alone or as part of a larger condition. */
function testsCalendarKind(node: ESTree.Node): boolean {
  if (node.type === "LogicalExpression")
    return testsCalendarKind(node.left) || testsCalendarKind(node.right);
  if (node.type !== "BinaryExpression" || !/^[!=]==?$/.test(node.operator))
    return false;
  const sides = [node.left, node.right];
  return (
    sides.some((side) => memberName(side) === "kind") &&
    sides.some((side) => side.type === "Literal" && side.value === "calendar")
  );
}

function returnsDate(node: ESTree.Node | null | undefined): boolean {
  if (node?.type === "BlockStatement") return node.body.some(returnsDate);
  return node?.type === "ReturnStatement"
    ? memberName(node.argument) === "date"
    : false;
}

/** A workout's saved timestamp: `x.workout_date`, or `date` on a workout. */
function isWorkoutTimestamp(node: ESTree.Node | undefined): boolean {
  if (node?.type === "ChainExpression")
    return isWorkoutTimestamp(node.expression);
  const name = memberName(node);
  if (name === "workout_date" || name === "workoutDate") return true;
  if (name !== "date" || node?.type !== "MemberExpression") return false;
  const owner =
    node.object.type === "Identifier"
      ? node.object.name
      : memberName(node.object);
  return !!owner && /workout$/i.test(owner);
}

/** `new Date(timestamp)` or `parseISO(timestamp)`. */
function parsesWorkoutTimestamp(node: ESTree.Node | undefined): boolean {
  return (
    (node?.type === "NewExpression" || node?.type === "CallExpression") &&
    node.callee.type === "Identifier" &&
    (node.callee.name === "Date" || node.callee.name === "parseISO") &&
    isWorkoutTimestamp(node.arguments[0])
  );
}

const useWorkoutDay = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Work out which day a workout belongs to in one place.",
    },
    messages: {
      day: "Don't work out a workout's day here. Call workoutDay(date, dateIntent) from @/features/workouts/utils/workout-day, or formatWorkoutDay to display it.",
    },
  },
  createOnce(context) {
    return {
      ConditionalExpression(node) {
        if (
          testsCalendarKind(node.test) &&
          [node.consequent, node.alternate].some(
            (branch) => memberName(branch) === "date",
          )
        )
          context.report({ node, messageId: "day" });
      },
      IfStatement(node) {
        if (testsCalendarKind(node.test) && returnsDate(node.consequent))
          context.report({ node, messageId: "day" });
      },
      CallExpression(node) {
        const { callee } = node;
        const cutsTimestamp =
          callee.type === "MemberExpression" &&
          ["split", "slice", "substring"].includes(memberName(callee) ?? "") &&
          isWorkoutTimestamp(callee.object);
        const layout = node.arguments[1];
        const formatsDay =
          callee.type === "Identifier" &&
          callee.name === "format" &&
          layout?.type === "Literal" &&
          layout.value === "yyyy-MM-dd" &&
          parsesWorkoutTimestamp(node.arguments[0]);
        if (cutsTimestamp || formatsDay)
          context.report({ node, messageId: "day" });
      },
    };
  },
});

/** FitTrack-specific, syntactic guard for the shared workout-day rule. */
export default eslintCompatPlugin({
  meta: { name: "workout-day" },
  rules: { "use-workout-day": useWorkoutDay },
});
