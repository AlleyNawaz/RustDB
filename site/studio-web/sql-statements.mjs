// Lexer-aligned SQL statement boundary detector, UTF-8 <-> UTF-16 document mapper,
// and 7-mode execution target resolver for RustDB Web Studio.
//
// Keeps lexical rules 100% aligned with `crates/engine/src/lexer.rs::split_sql_statement_spans`.
// Zero dependencies; works identically in browser UI, Web Worker, and Node unit tests.

const TEXT_ENCODER = new TextEncoder();

export const EXECUTION_MODES = Object.freeze({
  AUTO: "auto",
  CURRENT_STATEMENT: "current_statement",
  SELECTION: "selection",
  CURRENT_LINE: "current_line",
  SCRIPT: "script",
  FROM_CURSOR: "from_cursor",
  UNTIL_CURSOR: "until_cursor",
  RUN_AND_ADVANCE: "run_and_advance",
});

export const SCRIPT_ERROR_POLICIES = Object.freeze({
  STOP_ON_ERROR: "stop_on_error",
  CONTINUE_ON_ERROR: "continue_on_error",
  TRANSACTIONAL: "transactional",
});

/**
 * Convert a JS UTF-16 code-unit index in `source` into its exact UTF-8 byte offset.
 */
export function utf16OffsetToUtf8Byte(source, utf16Offset) {
  const clamped = Math.max(0, Math.min(Number(utf16Offset) || 0, source.length));
  if (clamped === 0) return 0;
  return TEXT_ENCODER.encode(source.slice(0, clamped)).length;
}

/**
 * Convert a UTF-8 byte offset in `source` into its exact JS UTF-16 code-unit index,
 * plus 1-based line and column (handling CRLF, LF, CR, and multibyte UTF-8).
 */
export function utf8ByteToLocation(source, targetByte) {
  const target = Math.max(0, Number(targetByte) || 0);
  let bytePos = 0;
  let i = 0;
  let line = 1;
  let column = 1;

  while (i < source.length && bytePos < target) {
    const cp = source.codePointAt(i);
    const ch = String.fromCodePoint(cp);
    const chBytes = cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
    if (bytePos + chBytes > target) break;
    bytePos += chBytes;
    if (ch === "\r") {
      if (source[i + 1] === "\n" && bytePos + 1 <= target) {
        bytePos += 1;
        i += 2;
      } else {
        i += 1;
      }
      line += 1;
      column = 1;
    } else if (ch === "\n") {
      i += 1;
      line += 1;
      column = 1;
    } else {
      i += ch.length;
      column += 1;
    }
  }

  return { offset: i, line, column, byteOffset: bytePos };
}

/**
 * Convert a statement-relative UTF-8 byte span `{ start, end }` returned by the Rust parser/lexer
 * into exact full-document JS UTF-16 selection offsets and 1-based line/column coordinates.
 */
export function mapStatementSpanToDocLocation(fullDoc, stmtStartByte, localSpan) {
  if (typeof fullDoc !== "string") return null;
  const base = Math.max(0, Number(stmtStartByte) || 0);
  const relStart = localSpan && Number.isFinite(localSpan.start) ? Math.max(0, localSpan.start) : 0;
  const relEnd =
    localSpan && Number.isFinite(localSpan.end) ? Math.max(relStart, localSpan.end) : relStart + 1;

  const startLoc = utf8ByteToLocation(fullDoc, base + relStart);
  const endLoc = utf8ByteToLocation(fullDoc, base + relEnd);

  return {
    start: startLoc.offset,
    end: Math.max(endLoc.offset, startLoc.offset),
    line: startLoc.line,
    column: startLoc.column,
    endLine: endLoc.line,
    endColumn: endLoc.column,
    startByte: base + relStart,
    endByte: base + relEnd,
  };
}

/**
 * Convert a JS UTF-16 cursor offset into 1-based line and column.
 */
export function offsetToLineCol(source, offset) {
  const clamped = Math.max(0, Math.min(Number(offset) || 0, source.length));
  let line = 1;
  let column = 1;
  for (let i = 0; i < clamped; i++) {
    if (source[i] === "\r") {
      if (source[i + 1] === "\n") i++;
      line += 1;
      column = 1;
    } else if (source[i] === "\n") {
      line += 1;
      column = 1;
    } else {
      column += 1;
    }
  }
  return { line, column };
}

/**
 * Return exact UTF-16 range and text of the physical line containing `cursorOffset`.
 */
export function getPhysicalLineRange(source, cursorOffset) {
  const pos = Math.max(0, Math.min(Number(cursorOffset) || 0, source.length));
  let start = pos;
  while (start > 0 && source[start - 1] !== "\n" && source[start - 1] !== "\r") {
    start--;
  }
  let end = pos;
  while (end < source.length && source[end] !== "\n" && source[end] !== "\r") {
    end++;
  }
  const { line } = offsetToLineCol(source, start);
  return {
    lineNumber: line,
    startOffset: start,
    endOffset: end,
    startByte: utf16OffsetToUtf8Byte(source, start),
    endByte: utf16OffsetToUtf8Byte(source, end),
    text: source.slice(start, end),
  };
}

export function classifySqlCommand(sql) {
  const words = [];
  let i = 0;
  const s = String(sql || "");
  while (i < s.length && words.length < 3) {
    const ch = s[i];
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      i++;
      continue;
    }
    if (ch === "-" && s[i + 1] === "-") {
      i += 2;
      while (i < s.length && s[i] !== "\n") i++;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let end = i + 1;
      while (end < s.length && /[A-Za-z0-9_]/.test(s[end])) end++;
      words.push(s.slice(i, end).toUpperCase());
      i = end;
    } else {
      break;
    }
  }
  const [first = "SQL", second = "", third = ""] = words;
  let command = first;
  if (first === "CREATE" && second === "TABLE") command = "CREATE TABLE";
  else if (first === "CREATE" && second === "INDEX") command = "CREATE INDEX";
  else if (first === "CREATE" && second === "UNIQUE" && third === "INDEX") command = "CREATE UNIQUE INDEX";
  else if (first === "DROP" && second === "TABLE") command = "DROP TABLE";
  else if (first === "DROP" && second === "INDEX") command = "DROP INDEX";
  else if (first === "ALTER" && second === "TABLE") command = "ALTER TABLE";
  else if (first === "KV" && second) command = `KV ${second}`;
  else if (first === "ROLLBACK" && second === "TO") command = "ROLLBACK TO";
  else if (first === "RELEASE" && second === "SAVEPOINT") command = "RELEASE SAVEPOINT";

  const isTxControl = ["BEGIN", "COMMIT", "ROLLBACK", "SAVEPOINT", "RELEASE"].includes(first);
  return { command, isTxControl };
}

/**
 * Hydrate authoritative Rust `split_sql_statement_spans` output with JS UTF-16 offsets.
 */
export function hydrateRustStatementSpans(source, rustSpans) {
  if (!Array.isArray(rustSpans)) return [];
  return rustSpans.map((st, idx) => {
    const startLoc = utf8ByteToLocation(source, st.start_byte);
    const endLoc = utf8ByteToLocation(source, st.end_byte);
    const tokEndLoc = utf8ByteToLocation(source, st.token_end_byte ?? st.end_byte);
    return {
      index: st.index ?? idx,
      sql: st.sql,
      startByte: st.start_byte,
      endByte: st.end_byte,
      tokenEndByte: st.token_end_byte ?? st.end_byte,
      startOffset: startLoc.offset,
      endOffset: endLoc.offset,
      tokenEndOffset: tokEndLoc.offset,
      startLine: st.start_line ?? startLoc.line,
      startCol: st.start_col ?? startLoc.column,
      endLine: st.end_line ?? endLoc.line,
      endCol: st.end_col ?? endLoc.column,
      hasSemicolon: Boolean(st.has_semicolon),
      command: st.command || classifySqlCommand(st.sql).command,
      isTxControl: Boolean(st.is_tx_control),
      parensBalanced: st.parens_balanced !== false,
    };
  });
}

/**
 * Fast synchronous statement detector mirroring `crates/engine/src/lexer.rs::split_sql_statement_spans`
 * for instant gutter buttons, active statement highlighting, and cursor tracking.
 * Returns `{ statements, error }` (never throws during live editing).
 */
export function detectSqlStatements(source) {
  const script = String(source || "");
  const statements = [];
  let line = 1;
  let col = 1;
  let bytePos = 0;

  let stmtStart = null; // { offset, byte, line, col }
  let lastTokenEnd = { offset: 0, byte: 0, line: 1, col: 1 };
  let parenDepth = 0;
  let parenUnderflow = false;

  let inSingle = false;
  let singleStart = null;
  let inDouble = false;
  let inBlockComment = false;

  let i = 0;
  while (i < script.length) {
    const cp = script.codePointAt(i);
    const ch = String.fromCodePoint(cp);
    const chUtf16 = ch.length;
    const chBytes = cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
    const chOffset = i;
    const chByte = bytePos;
    const chLine = line;
    const chCol = col;

    if (cp === 0) {
      return {
        statements,
        error: {
          code: "lex_error",
          message: "NUL byte is not permitted in SQL script",
          span: { start: chByte, end: chByte + 1 },
        },
      };
    }

    const stepChar = () => {
      i += chUtf16;
      bytePos += chBytes;
      if (ch === "\r") {
        if (script[i] === "\n") {
          i += 1;
          bytePos += 1;
        }
        line += 1;
        col = 1;
      } else if (ch === "\n") {
        line += 1;
        col = 1;
      } else {
        col += 1;
      }
    };

    if (inSingle) {
      if (ch === "'") {
        if (script[i + 1] === "'") {
          i += 2;
          bytePos += 2;
          col += 2;
          lastTokenEnd = { offset: i, byte: bytePos, line, col };
          continue;
        }
        inSingle = false;
        stepChar();
        lastTokenEnd = { offset: i, byte: bytePos, line, col };
        continue;
      }
      stepChar();
      lastTokenEnd = { offset: i, byte: bytePos, line, col };
      continue;
    }

    if (inDouble) {
      if (ch === '"') {
        if (script[i + 1] === '"') {
          i += 2;
          bytePos += 2;
          col += 2;
          lastTokenEnd = { offset: i, byte: bytePos, line, col };
          continue;
        }
        inDouble = false;
        stepChar();
        lastTokenEnd = { offset: i, byte: bytePos, line, col };
        continue;
      }
      stepChar();
      lastTokenEnd = { offset: i, byte: bytePos, line, col };
      continue;
    }

    if (inBlockComment) {
      if (ch === "*" && script[i + 1] === "/") {
        i += 2;
        bytePos += 2;
        col += 2;
        inBlockComment = false;
        lastTokenEnd = { offset: i, byte: bytePos, line, col };
        continue;
      }
      stepChar();
      lastTokenEnd = { offset: i, byte: bytePos, line, col };
      continue;
    }

    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n" || ch === "\f" || ch === "\v") {
      stepChar();
      continue;
    }

    if (ch === "-" && script[i + 1] === "-") {
      i += 2;
      bytePos += 2;
      col += 2;
      while (i < script.length) {
        const ccp = script.codePointAt(i);
        const c = String.fromCodePoint(ccp);
        const cBytes = ccp < 0x80 ? 1 : ccp < 0x800 ? 2 : ccp < 0x10000 ? 3 : 4;
        if (ccp === 0) {
          return {
            statements,
            error: {
              code: "lex_error",
              message: "NUL byte is not permitted in SQL script",
              span: { start: bytePos, end: bytePos + 1 },
            },
          };
        }
        i += c.length;
        bytePos += cBytes;
        if (c === "\r") {
          if (script[i] === "\n") {
            i += 1;
            bytePos += 1;
          }
          line += 1;
          col = 1;
          break;
        }
        if (c === "\n") {
          line += 1;
          col = 1;
          break;
        }
        col += 1;
      }
      continue;
    }

    if (ch === ";") {
      stepChar();
      if (stmtStart) {
        const sql = script.slice(stmtStart.offset, i);
        const { command, isTxControl } = classifySqlCommand(sql);
        statements.push({
          index: statements.length,
          sql,
          startByte: stmtStart.byte,
          endByte: bytePos,
          tokenEndByte: lastTokenEnd.byte,
          startOffset: stmtStart.offset,
          endOffset: i,
          tokenEndOffset: lastTokenEnd.offset,
          startLine: stmtStart.line,
          startCol: stmtStart.col,
          endLine: chLine,
          endCol: chCol + 1,
          hasSemicolon: true,
          command,
          isTxControl,
          parensBalanced: !parenUnderflow && parenDepth === 0,
        });
      }
      stmtStart = null;
      parenDepth = 0;
      parenUnderflow = false;
      continue;
    }

    if (!stmtStart) {
      stmtStart = { offset: chOffset, byte: chByte, line: chLine, col: chCol };
    }

    if (ch === "'") {
      inSingle = true;
      singleStart = { offset: chOffset, byte: chByte };
      stepChar();
      lastTokenEnd = { offset: i, byte: bytePos, line, col };
      continue;
    }

    if (ch === '"') {
      inDouble = true;
      stepChar();
      lastTokenEnd = { offset: i, byte: bytePos, line, col };
      continue;
    }

    if (ch === "/" && script[i + 1] === "*") {
      inBlockComment = true;
      i += 2;
      bytePos += 2;
      col += 2;
      lastTokenEnd = { offset: i, byte: bytePos, line, col };
      continue;
    }

    if (ch === "(") {
      parenDepth += 1;
    } else if (ch === ")") {
      parenDepth -= 1;
      if (parenDepth < 0) parenUnderflow = true;
    }

    stepChar();
    lastTokenEnd = { offset: i, byte: bytePos, line, col };
  }

  if (inSingle) {
    return {
      statements,
      error: {
        code: "lex_error",
        message: "Unterminated single-quoted string literal in SQL script",
        span: { start: singleStart.byte, end: bytePos },
      },
    };
  }

  if (stmtStart) {
    const sql = script.slice(stmtStart.offset, lastTokenEnd.offset);
    const { command, isTxControl } = classifySqlCommand(sql);
    statements.push({
      index: statements.length,
      sql,
      startByte: stmtStart.byte,
      endByte: lastTokenEnd.byte,
      tokenEndByte: lastTokenEnd.byte,
      startOffset: stmtStart.offset,
      endOffset: lastTokenEnd.offset,
      tokenEndOffset: lastTokenEnd.offset,
      startLine: stmtStart.line,
      startCol: stmtStart.col,
      endLine: lastTokenEnd.line,
      endCol: lastTokenEnd.col,
      hasSemicolon: false,
      command,
      isTxControl,
      parensBalanced: !parenUnderflow && parenDepth === 0,
    });
  }

  return { statements, error: null };
}

/**
 * Find the statement directly containing `cursorOffset`, or the nearest statement if cursor is
 * on an empty/comment-only line. Never returns a statement from a different line as "direct"
 * when the cursor sits on a blank or comment-only line.
 */
export function findStatementAtCursor(source, cursorOffset, statements) {
  const pos = Math.max(0, Math.min(Number(cursorOffset) || 0, source.length));
  if (!statements.length) return { statement: null, nearest: null, onBlankOrCommentLine: true };

  // 1. Direct containment inside a statement span [startOffset, endOffset]
  for (const st of statements) {
    if (pos >= st.startOffset && pos <= st.endOffset) {
      return { statement: st, nearest: st, onBlankOrCommentLine: false };
    }
  }

  // 2. Same physical line check (e.g., leading indentation before a statement or trailing spaces after ';')
  const lineInfo = getPhysicalLineRange(source, pos);
  const trimmedLine = lineInfo.text.trim();
  const isBlankOrComment = !trimmedLine || trimmedLine.startsWith("--");

  if (!isBlankOrComment) {
    // Check statements sharing this physical line, picking the closest one on that line
    const onLine = statements.filter(
      (st) => st.startLine <= lineInfo.lineNumber && st.endLine >= lineInfo.lineNumber
    );
    if (onLine.length === 1) {
      return { statement: onLine[0], nearest: onLine[0], onBlankOrCommentLine: false };
    }
    if (onLine.length > 1) {
      // Pick the first statement starting at or after cursor on this line, else the last before cursor
      const after = onLine.find((st) => st.startOffset >= pos);
      const chosen = after || onLine[onLine.length - 1];
      return { statement: chosen, nearest: chosen, onBlankOrCommentLine: false };
    }
  }

  // 3. Cursor is on a blank line or comment-only line: compute nearest statement WITHOUT selecting it for auto-execution
  let nearest = statements[0];
  let bestDist = Infinity;
  for (const st of statements) {
    const dist =
      pos < st.startOffset ? st.startOffset - pos : pos > st.endOffset ? pos - st.endOffset : 0;
    if (dist < bestDist) {
      bestDist = dist;
      nearest = st;
    }
  }
  return { statement: null, nearest, onBlankOrCommentLine: true };
}

/**
 * Resolve exact SQL statement(s) to execute for any of the 7 execution modes plus primary Run priority.
 */
export function resolveExecutionTarget(
  source,
  { mode = EXECUTION_MODES.AUTO, selectionStart = 0, selectionEnd = 0, statements = null } = {}
) {
  const doc = String(source || "");
  const selStart = Math.max(0, Math.min(Number(selectionStart) || 0, doc.length));
  const selEnd = Math.max(selStart, Math.min(Number(selectionEnd) || 0, doc.length));
  const hasSelection = selEnd > selStart;

  const detected = statements ? { statements, error: null } : detectSqlStatements(doc);
  if (detected.error && mode !== EXECUTION_MODES.SELECTION && mode !== EXECUTION_MODES.CURRENT_LINE) {
    return {
      ok: false,
      reason: "lex_error",
      resolvedMode: mode,
      error: detected.error,
      statements: [],
      highlightRange: null,
    };
  }
  const allStatements = detected.statements || [];

  // Primary Run button priority (Section 5): selection > current statement > blank-line guidance > empty
  let effectiveMode = mode;
  if (mode === EXECUTION_MODES.AUTO) {
    effectiveMode = hasSelection ? EXECUTION_MODES.SELECTION : EXECUTION_MODES.CURRENT_STATEMENT;
  }

  // Mode 2: Run Selected SQL
  if (effectiveMode === EXECUTION_MODES.SELECTION) {
    if (!hasSelection) {
      return {
        ok: false,
        reason: "no_selection",
        resolvedMode: EXECUTION_MODES.SELECTION,
        message: "Select SQL text in the editor first to run selected SQL.",
        statements: [],
        highlightRange: null,
      };
    }
    const rawSlice = doc.slice(selStart, selEnd);
    const selBaseByte = utf16OffsetToUtf8Byte(doc, selStart);
    const selDetected = detectSqlStatements(rawSlice);
    if (selDetected.error) {
      return {
        ok: false,
        reason: "incomplete_selection",
        resolvedMode: EXECUTION_MODES.SELECTION,
        message: selDetected.error.message,
        error: {
          ...selDetected.error,
          span: selDetected.error.span
            ? {
                start: selBaseByte + selDetected.error.span.start,
                end: selBaseByte + selDetected.error.span.end,
              }
            : null,
        },
        statements: [],
        highlightRange: { startOffset: selStart, endOffset: selEnd },
      };
    }
    if (selDetected.statements.length === 0) {
      return {
        ok: false,
        reason: "empty_selection",
        resolvedMode: EXECUTION_MODES.SELECTION,
        message: "The current selection contains only whitespace or comments. Select a SQL statement to run.",
        statements: [],
        highlightRange: { startOffset: selStart, endOffset: selEnd },
      };
    }
    // Remap selected statement coordinates back into the full original document!
    const mapped = selDetected.statements.map((st, idx) => {
      const docStartOffset = selStart + st.startOffset;
      const docEndOffset = selStart + st.endOffset;
      const docTokEndOffset = selStart + st.tokenEndOffset;
      const startPos = offsetToLineCol(doc, docStartOffset);
      const endPos = offsetToLineCol(doc, docEndOffset);
      return {
        ...st,
        index: idx,
        startByte: selBaseByte + st.startByte,
        endByte: selBaseByte + st.endByte,
        tokenEndByte: selBaseByte + st.tokenEndByte,
        startOffset: docStartOffset,
        endOffset: docEndOffset,
        tokenEndOffset: docTokEndOffset,
        startLine: startPos.line,
        startCol: startPos.column,
        endLine: endPos.line,
        endCol: endPos.column,
      };
    });
    return {
      ok: true,
      resolvedMode: EXECUTION_MODES.SELECTION,
      statements: mapped,
      highlightRange: {
        startOffset: mapped[0].startOffset,
        endOffset: mapped[mapped.length - 1].endOffset,
        startLine: mapped[0].startLine,
        endLine: mapped[mapped.length - 1].endLine,
      },
      isSelection: true,
    };
  }

  // Mode 3: Run Current Line
  if (effectiveMode === EXECUTION_MODES.CURRENT_LINE) {
    const lineInfo = getPhysicalLineRange(doc, selStart);
    const trimmed = lineInfo.text.trim();
    if (!trimmed || trimmed.startsWith("--")) {
      const { nearest } = findStatementAtCursor(doc, selStart, allStatements);
      return {
        ok: false,
        reason: "empty_line",
        resolvedMode: EXECUTION_MODES.CURRENT_LINE,
        lineNumber: lineInfo.lineNumber,
        nearestStatement: nearest,
        message: nearest
          ? `Line ${lineInfo.lineNumber} has no executable SQL. Nearest statement is ${nearest.command} on line ${nearest.startLine}.`
          : `Line ${lineInfo.lineNumber} has no executable SQL.`,
        statements: [],
        highlightRange: nearest
          ? {
              startOffset: nearest.startOffset,
              endOffset: nearest.endOffset,
              startLine: nearest.startLine,
              endLine: nearest.endLine,
            }
          : null,
      };
    }

    // Check whether this physical line belongs to a multi-line statement
    const enclosing = allStatements.find(
      (st) =>
        st.startLine <= lineInfo.lineNumber &&
        st.endLine >= lineInfo.lineNumber &&
        st.endLine > st.startLine
    );
    if (enclosing) {
      return {
        ok: false,
        reason: "incomplete_line",
        resolvedMode: EXECUTION_MODES.CURRENT_LINE,
        lineNumber: lineInfo.lineNumber,
        lineText: trimmed,
        enclosingStatement: enclosing,
        message: `Line ${lineInfo.lineNumber} is part of a multi-line ${enclosing.command} statement (lines ${enclosing.startLine}-${enclosing.endLine}). Run the complete statement instead?`,
        statements: [],
        highlightRange: {
          startOffset: enclosing.startOffset,
          endOffset: enclosing.endOffset,
          startLine: enclosing.startLine,
          endLine: enclosing.endLine,
        },
      };
    }

    const lineDetected = detectSqlStatements(lineInfo.text);
    if (lineDetected.error) {
      return {
        ok: false,
        reason: "incomplete_line",
        resolvedMode: EXECUTION_MODES.CURRENT_LINE,
        lineNumber: lineInfo.lineNumber,
        lineText: trimmed,
        enclosingStatement: null,
        message: lineDetected.error.message,
        error: {
          ...lineDetected.error,
          span: lineDetected.error.span
            ? {
                start: lineInfo.startByte + lineDetected.error.span.start,
                end: lineInfo.startByte + lineDetected.error.span.end,
              }
            : null,
        },
        statements: [],
        highlightRange: {
          startOffset: lineInfo.startOffset,
          endOffset: lineInfo.endOffset,
          startLine: lineInfo.lineNumber,
          endLine: lineInfo.lineNumber,
        },
      };
    }

    const mappedLine = lineDetected.statements.map((st, idx) => ({
      ...st,
      index: idx,
      startByte: lineInfo.startByte + st.startByte,
      endByte: lineInfo.startByte + st.endByte,
      tokenEndByte: lineInfo.startByte + st.tokenEndByte,
      startOffset: lineInfo.startOffset + st.startOffset,
      endOffset: lineInfo.startOffset + st.endOffset,
      tokenEndOffset: lineInfo.startOffset + st.tokenEndOffset,
      startLine: lineInfo.lineNumber,
      endLine: lineInfo.lineNumber,
    }));

    return {
      ok: true,
      resolvedMode: EXECUTION_MODES.CURRENT_LINE,
      statements: mappedLine,
      highlightRange: {
        startOffset: mappedLine[0].startOffset,
        endOffset: mappedLine[mappedLine.length - 1].endOffset,
        startLine: lineInfo.lineNumber,
        endLine: lineInfo.lineNumber,
      },
    };
  }

  // Empty editor check for remaining document modes
  if (allStatements.length === 0) {
    return {
      ok: false,
      reason: "empty_editor",
      resolvedMode: effectiveMode,
      message: "Editor contains no executable SQL statements. Write a query or choose a verified example.",
      statements: [],
      highlightRange: null,
    };
  }

  // Mode 4: Run Entire Script
  if (effectiveMode === EXECUTION_MODES.SCRIPT) {
    return {
      ok: true,
      resolvedMode: EXECUTION_MODES.SCRIPT,
      statements: allStatements,
      highlightRange: {
        startOffset: allStatements[0].startOffset,
        endOffset: allStatements[allStatements.length - 1].endOffset,
        startLine: allStatements[0].startLine,
        endLine: allStatements[allStatements.length - 1].endLine,
      },
    };
  }

  // Mode 1 & Mode 7: Run Current Statement / Run and Advance
  if (
    effectiveMode === EXECUTION_MODES.CURRENT_STATEMENT ||
    effectiveMode === EXECUTION_MODES.RUN_AND_ADVANCE
  ) {
    const found = findStatementAtCursor(doc, selStart, allStatements);
    if (!found.statement) {
      const near = found.nearest;
      return {
        ok: false,
        reason: "cursor_on_blank_line",
        resolvedMode: effectiveMode,
        nearestStatement: near,
        message: near
          ? `Cursor is on a blank or comment line. Nearest statement is ${near.command} on line ${near.startLine}. Place your cursor inside a statement or click Jump to Nearest Statement.`
          : "No executable SQL statement found at cursor.",
        statements: [],
        highlightRange: near
          ? {
              startOffset: near.startOffset,
              endOffset: near.endOffset,
              startLine: near.startLine,
              endLine: near.endLine,
            }
          : null,
      };
    }
    const st = found.statement;
    const nextStmt = allStatements[st.index + 1] || null;
    return {
      ok: true,
      resolvedMode: effectiveMode,
      statements: [st],
      highlightRange: {
        startOffset: st.startOffset,
        endOffset: st.endOffset,
        startLine: st.startLine,
        endLine: st.endLine,
      },
      nextCursorOffset:
        effectiveMode === EXECUTION_MODES.RUN_AND_ADVANCE
          ? nextStmt
            ? nextStmt.startOffset
            : null
          : null,
      nextStatement: nextStmt,
    };
  }

  // Mode 5: Run From Cursor
  if (effectiveMode === EXECUTION_MODES.FROM_CURSOR) {
    const found = findStatementAtCursor(doc, selStart, allStatements);
    let startIdx = -1;
    if (found.statement) {
      startIdx = found.statement.index;
    } else {
      startIdx = allStatements.findIndex((st) => st.startOffset >= selStart);
    }
    if (startIdx < 0) {
      return {
        ok: false,
        reason: "no_statements_from_cursor",
        resolvedMode: EXECUTION_MODES.FROM_CURSOR,
        message: "No executable SQL statements exist at or after the cursor.",
        statements: [],
        highlightRange: null,
      };
    }
    const slice = allStatements.slice(startIdx);
    return {
      ok: true,
      resolvedMode: EXECUTION_MODES.FROM_CURSOR,
      statements: slice,
      highlightRange: {
        startOffset: slice[0].startOffset,
        endOffset: slice[slice.length - 1].endOffset,
        startLine: slice[0].startLine,
        endLine: slice[slice.length - 1].endLine,
      },
    };
  }

  // Mode 6: Run Until Cursor
  if (effectiveMode === EXECUTION_MODES.UNTIL_CURSOR) {
    const found = findStatementAtCursor(doc, selStart, allStatements);
    let endIdx = -1;
    if (found.statement) {
      endIdx = found.statement.index;
    } else {
      for (let idx = allStatements.length - 1; idx >= 0; idx--) {
        if (allStatements[idx].startOffset <= selStart) {
          endIdx = idx;
          break;
        }
      }
    }
    if (endIdx < 0) {
      return {
        ok: false,
        reason: "no_statements_until_cursor",
        resolvedMode: EXECUTION_MODES.UNTIL_CURSOR,
        message: "No executable SQL statements exist before or at the cursor.",
        statements: [],
        highlightRange: null,
      };
    }
    const slice = allStatements.slice(0, endIdx + 1);
    return {
      ok: true,
      resolvedMode: EXECUTION_MODES.UNTIL_CURSOR,
      statements: slice,
      highlightRange: {
        startOffset: slice[0].startOffset,
        endOffset: slice[slice.length - 1].endOffset,
        startLine: slice[0].startLine,
        endLine: slice[slice.length - 1].endLine,
      },
    };
  }

  return {
    ok: false,
    reason: "unsupported_mode",
    resolvedMode: effectiveMode,
    message: `Unsupported execution mode "${effectiveMode}".`,
    statements: [],
    highlightRange: null,
  };
}
