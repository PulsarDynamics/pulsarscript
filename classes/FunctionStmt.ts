import type { Stmt } from "../interfaces/Stmt";
import type { StmtVisitor } from "../interfaces/StmtVisitor";
import type { Token } from "../interfaces/Token";
import type { Decorator } from "./Decorator";

export class FunctionStmt implements Stmt {
    name: Token;
    params: Token[];
    body: Stmt[];
    restParam: Token | null;
    decorators: Decorator[];
    originalName?: string;
    line?: number;
    endLine?: number;
    startOffset?: number;
    endOffset?: number;
  
    constructor(
      name: Token,
      params: Token[],
      body: Stmt[],
      endLine?: number,
      endOffset?: number,
      restParam: Token | null = null,
      decorators: Decorator[] = []
    ) {
      this.name = name;
      this.params = params;
      this.body = body;
      this.restParam = restParam;
      this.decorators = decorators;
      if (endLine !== undefined) this.endLine = endLine;
      if (endOffset !== undefined) this.endOffset = endOffset;
    }
  
    accept<R>(visitor: StmtVisitor<R>): R {
      return visitor.visitFunctionStmt(this);
    }
  }