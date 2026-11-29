import type { Expr } from "../interfaces/Expr";
import type { Token } from "../interfaces/Token";
import { Call } from "./Call";
import { Variable } from "./Variable";

export class Decorator {
  at: Token;
  expression: Expr;
  line?: number;
  startOffset?: number;
  endOffset?: number;

  constructor(at: Token, expression: Expr) {
    this.at = at;
    this.expression = expression;
    this.line = at.line;
    this.startOffset = at.startOffset;
  }
}

export type BuiltinDecoratorMatch =
  | { kind: "handler"; nameExpr: Expr | null; args: Expr[]; token: Token }
  | { kind: "on"; eventExpr: Expr | null; args: Expr[]; token: Token }
  | { kind: "deprecated"; messageExpr: Expr | null; args: Expr[]; token: Token }
  | { kind: "custom"; expr: Expr };

/**
 * Classifies a decorator as a core built-in (`@handler`, `@on`, `@deprecated`) unless shadowed
 * by a user variable, function, or import of the same name, or as a custom decorator expression.
 */
export function classifyBuiltinDecorator(
  dec: Decorator,
  isShadowed: (name: string) => boolean
): BuiltinDecoratorMatch {
  const expr = dec.expression;
  let ident: Token | null = null;
  let args: Expr[] = [];

  if (expr instanceof Variable) {
    ident = expr.name;
  } else if (expr instanceof Call && expr.callee instanceof Variable) {
    ident = expr.callee.name;
    args = expr.arguments;
  }

  if (ident && !isShadowed(ident.lexeme)) {
    if (ident.lexeme === "handler") {
      return { kind: "handler", nameExpr: args[0] ?? null, args, token: ident };
    }
    if (ident.lexeme === "on") {
      return { kind: "on", eventExpr: args[0] ?? null, args, token: ident };
    }
    if (ident.lexeme === "deprecated") {
      return { kind: "deprecated", messageExpr: args[0] ?? null, args, token: ident };
    }
  }

  return { kind: "custom", expr };
}
