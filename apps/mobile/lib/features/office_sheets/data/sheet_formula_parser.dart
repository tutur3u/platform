import 'package:flutter/foundation.dart';
import 'package:mobile/features/office_sheets/data/sheet_address.dart';
import 'package:mobile/features/office_sheets/data/sheet_formula_policy.dart';

/// Functions the mobile evaluator implements. Anything else is left to the
/// web, which shows the computed value there.
const Set<String> mobileFormulaFunctions = {
  'SUM',
  'AVERAGE',
  'MIN',
  'MAX',
  'COUNT',
};

/// Parsed formula. Only the conservative subset the mobile evaluator can
/// match exactly parses; [parseSheetFormula] returns null for the rest.
sealed class FormulaNode {
  const FormulaNode();
}

final class NumberNode extends FormulaNode {
  const NumberNode(this.value);
  final double value;
}

final class TextNode extends FormulaNode {
  const TextNode(this.value);
  final String value;
}

final class RefNode extends FormulaNode {
  const RefNode(this.cell);
  final SheetCell cell;
}

/// A rectangular range, normalized so [start] is the top-left corner. Only
/// valid as a direct function argument.
final class RangeNode extends FormulaNode {
  const RangeNode(this.start, this.end);
  final SheetCell start;
  final SheetCell end;

  bool contains(SheetCell cell) =>
      cell.column >= start.column &&
      cell.column <= end.column &&
      cell.row >= start.row &&
      cell.row <= end.row;
}

final class UnaryNode extends FormulaNode {
  const UnaryNode(this.negate, this.operand);
  final bool negate;
  final FormulaNode operand;
}

final class BinaryNode extends FormulaNode {
  const BinaryNode(this.operator, this.left, this.right);

  /// One of `+ - * / ^`.
  final String operator;
  final FormulaNode left;
  final FormulaNode right;
}

final class CallNode extends FormulaNode {
  const CallNode(this.name, this.arguments);
  final String name;
  final List<FormulaNode> arguments;
}

enum _Kind { number, text, ref, range, function, op, open, close, comma }

@immutable
class _Token {
  const _Token(this.kind, this.text, [this.cells = const []]);
  final _Kind kind;
  final String text;
  final List<SheetCell> cells;
}

const String _cellPattern = r'\$?[A-Za-z]{1,3}\$?[1-9][0-9]*';
final RegExp _whitespace = RegExp(r'[ \t]+');
final RegExp _number = RegExp(
  r'(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?',
);
final RegExp _numberTail = RegExp(r'[A-Za-z0-9_.$:!%(]');
final RegExp _text = RegExp(r'"(?:[^"\r\n]|"")*"');
final RegExp _function = RegExp(r'([A-Za-z][A-Za-z0-9.]*)\(');
final RegExp _reference = RegExp(
  '($_cellPattern)(?::($_cellPattern))?(?![A-Za-z0-9_.!(:\$])',
);

/// Splits a formula body into tokens; null for any syntax outside the
/// subset, including sheet names, `%`, `&`, comparisons and booleans.
List<_Token>? _tokenize(String body) {
  final tokens = <_Token>[];
  var offset = 0;
  while (offset < body.length) {
    Match? match;
    if ((match = _whitespace.matchAsPrefix(body, offset)) != null) {
      offset = match!.end;
      continue;
    }
    final char = body[offset];
    if ((match = _text.matchAsPrefix(body, offset)) != null) {
      final raw = match!.group(0)!;
      tokens.add(
        _Token(
          _Kind.text,
          raw.substring(1, raw.length - 1).replaceAll('""', '"'),
        ),
      );
    } else if ((match = _function.matchAsPrefix(body, offset)) != null) {
      tokens
        ..add(_Token(_Kind.function, match!.group(1)!.toUpperCase()))
        ..add(const _Token(_Kind.open, '('));
    } else if ((match = _reference.matchAsPrefix(body, offset)) != null) {
      final first = _cell(match!.group(1)!);
      final second = match.group(2);
      if (first == null) return null;
      if (second == null) {
        tokens.add(_Token(_Kind.ref, match.group(0)!, [first]));
      } else {
        final last = _cell(second);
        if (last == null) return null;
        tokens.add(_Token(_Kind.range, match.group(0)!, [first, last]));
      }
    } else if ((match = _number.matchAsPrefix(body, offset)) != null) {
      final next = match!.end < body.length ? body[match.end] : '';
      if (_numberTail.hasMatch(next)) return null;
      tokens.add(_Token(_Kind.number, match.group(0)!));
    } else if ('+-*/^'.contains(char)) {
      tokens.add(_Token(_Kind.op, char));
      offset += 1;
      continue;
    } else if (char == '(' || char == ')' || char == ',') {
      tokens.add(
        _Token(
          char == '('
              ? _Kind.open
              : char == ')'
              ? _Kind.close
              : _Kind.comma,
          char,
        ),
      );
      offset += 1;
      continue;
    } else {
      return null;
    }
    offset = match.end;
  }
  return tokens;
}

/// A reference inside the bounds the web engine evaluates; anything past
/// them is refused rather than guessed.
SheetCell? _cell(String text) {
  final cell = parseSheetAddress(text)?.cell;
  if (cell == null ||
      cell.row >= SheetFormulaLimits.rows ||
      cell.column >= SheetFormulaLimits.columns) {
    return null;
  }
  return cell;
}

/// Parses `=...` into the mobile subset, or null when any part of it is
/// outside that subset. Precedence follows Excel: unary sign, then `^`,
/// then `* /`, then `+ -`. Ambiguous forms (`-2^2`, `2^3^2`, a top-level
/// range, a range used as a number) are refused.
FormulaNode? parseSheetFormula(String source) {
  if (!source.startsWith('=') ||
      source.length > SheetFormulaLimits.formulaLength) {
    return null;
  }
  final tokens = _tokenize(source.substring(1));
  if (tokens == null || tokens.isEmpty) return null;
  final parser = _Parser(tokens);
  final node = parser.expression();
  if (node == null || !parser.done || node is RangeNode) return null;
  return node;
}

class _Parser {
  _Parser(this.tokens);

  final List<_Token> tokens;
  int index = 0;

  bool get done => index == tokens.length;
  _Token? get peek => done ? null : tokens[index];

  bool _takeOp(String op) {
    final token = peek;
    if (token?.kind != _Kind.op || token!.text != op) return false;
    index += 1;
    return true;
  }

  FormulaNode? expression() {
    var left = term();
    while (left != null) {
      final op = peek;
      if (op?.kind != _Kind.op || (op!.text != '+' && op.text != '-')) break;
      if (left is RangeNode) return null;
      index += 1;
      final right = _scalar(term());
      if (right == null) return null;
      left = BinaryNode(op.text, left, right);
    }
    return left;
  }

  FormulaNode? term() {
    var left = power();
    while (left != null) {
      final op = peek;
      if (op?.kind != _Kind.op || (op!.text != '*' && op.text != '/')) break;
      index += 1;
      final right = _scalar(power());
      if (_scalar(left) == null || right == null) return null;
      left = BinaryNode(op.text, left, right);
    }
    return left;
  }

  FormulaNode? power() {
    final base = unary();
    if (base == null || !_takeOp('^')) return base;
    final exponent = _scalar(unary());
    if (_scalar(base) == null || exponent == null || base is UnaryNode) {
      return null;
    }
    // `2^3^2` groups differently across engines; refuse it.
    if (peek?.kind == _Kind.op && peek!.text == '^') return null;
    return BinaryNode('^', base, exponent);
  }

  FormulaNode? unary() {
    final token = peek;
    if (token?.kind == _Kind.op && (token!.text == '-' || token.text == '+')) {
      index += 1;
      final operand = _scalar(unary());
      if (operand == null) return null;
      return UnaryNode(token.text == '-', operand);
    }
    return primary();
  }

  FormulaNode? primary() {
    final token = peek;
    if (token == null) return null;
    index += 1;
    switch (token.kind) {
      case _Kind.number:
        final value = double.tryParse(token.text);
        return value == null || !value.isFinite ? null : NumberNode(value);
      case _Kind.text:
        return TextNode(token.text);
      case _Kind.ref:
        return RefNode(token.cells.first);
      case _Kind.range:
        final [a, b] = token.cells;
        return RangeNode(
          SheetCell(_min(a.column, b.column), _min(a.row, b.row)),
          SheetCell(_max(a.column, b.column), _max(a.row, b.row)),
        );
      case _Kind.open:
        final inner = _scalar(expression());
        if (inner == null || peek?.kind != _Kind.close) return null;
        index += 1;
        return inner;
      case _Kind.function:
        return _call(token.text);
      case _Kind.op:
      case _Kind.close:
      case _Kind.comma:
        return null;
    }
  }

  FormulaNode? _call(String name) {
    if (!mobileFormulaFunctions.contains(name)) return null;
    // The tokenizer emitted the opening parenthesis right after the name.
    index += 1;
    final arguments = <FormulaNode>[];
    while (true) {
      final argument = expression();
      if (argument == null) return null;
      arguments.add(argument);
      final next = peek;
      index += 1;
      if (next?.kind == _Kind.close) break;
      if (next?.kind != _Kind.comma) return null;
    }
    return CallNode(name, List.unmodifiable(arguments));
  }

  /// A range used where a single value is expected is refused.
  FormulaNode? _scalar(FormulaNode? node) => node is RangeNode ? null : node;
}

int _min(int a, int b) => a < b ? a : b;
int _max(int a, int b) => a > b ? a : b;
